import { randomBytes } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { mkdir, open, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import { DEFAULT_NER_CONFIDENCE_THRESHOLD, NER_ENTITY_LABELS } from '@oscar/shared';

export const DEFAULT_GLINER_MODEL_ID = 'onnx-community/gliner_multi-v2.1';
export const DEFAULT_GLINER_MAX_WIDTH = 12;
export const MAX_GLINER_MODEL_BYTES = 1_280 * 1_024 * 1_024;

// Use FP16 primary weights (553 MB) rather than INT8 dynamic quantized weights (model_quantized.onnx, 333 MB):
// INT8 quantization collapses the logit distribution on mdeberta-v3 + GLiNER span-prediction head.
// Fallback to FP32 onnx/model.onnx (1104 MB) fits within MAX_GLINER_MODEL_BYTES (1.25 GiB).
const MODEL_CANDIDATES = ['onnx/model_fp16.onnx', 'onnx/model.onnx'] as const;
const UNICODE_WORD_PATTERN = /[\p{L}\p{N}]+(?:[-_][\p{L}\p{N}]+)*|\S/gu;
const SAFE_MODEL_ID_REGEX = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const HUGGINGFACE_ORIGIN = 'https://huggingface.co';
const MAX_REDIRECTS = 5;
const ALLOWED_REDIRECT_HOST_PATTERNS: readonly RegExp[] = [
  /^huggingface\.co$/i,
  /^cdn-lfs(?:-[a-z0-9-]+)?\.huggingface\.co$/i,
  /^(?:[a-z0-9-]+\.)*hf\.co$/i,
];

function isAllowedDownloadUrl(url: URL): boolean {
  if (url.protocol !== 'https:') {
    return false;
  }
  return ALLOWED_REDIRECT_HOST_PATTERNS.some((pattern) => pattern.test(url.hostname));
}

async function cancelBodySafely(response: Response): Promise<void> {
  if (response.body) {
    await response.body.cancel().catch(() => undefined);
  }
}

async function fetchWithValidatedRedirects(
  initialUrl: URL,
  fetchImpl: typeof fetch,
): Promise<Response> {
  let currentUrl = initialUrl;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!isAllowedDownloadUrl(currentUrl)) {
      throw new Error(
        `Refusing to download GLiNER model from unexpected origin: ${currentUrl.origin}`,
      );
    }

    const response = await fetchImpl(currentUrl.toString(), { redirect: 'manual' });
    if (response.status >= 300 && response.status < 400) {
      await cancelBodySafely(response);
      if (hop >= MAX_REDIRECTS) {
        throw new Error(
          `GLiNER model download rejected: exceeded maximum redirect limit (${MAX_REDIRECTS}).`,
        );
      }
      const location = response.headers.get('location');
      if (!location || location.trim() === '') {
        throw new Error(
          'GLiNER model download rejected: redirect response missing Location header.',
        );
      }
      const nextUrl = new URL(location, currentUrl);
      if (!isAllowedDownloadUrl(nextUrl)) {
        throw new Error(
          `GLiNER model download rejected: disallowed redirect target "${nextUrl.origin}".`,
        );
      }
      currentUrl = nextUrl;
      continue;
    }

    return response;
  }

  throw new Error(
    `GLiNER model download rejected: exceeded maximum redirect limit (${MAX_REDIRECTS}).`,
  );
}

export interface GlinerTokenizerLike {
  encode(text: string): number[];
  readonly sep_token_id: number;
}

export interface GlinerOrtTensorLike {
  readonly data: ArrayLike<number | bigint>;
  readonly dims?: readonly number[];
}

export interface GlinerOrtSessionLike {
  run(feeds: Record<string, GlinerOrtTensorLike>): Promise<Record<string, GlinerOrtTensorLike>>;
}

export interface GlinerOrtLike {
  readonly Tensor: new (
    type: 'int64' | 'bool',
    data: BigInt64Array | Uint8Array | boolean[],
    dims: readonly number[],
  ) => GlinerOrtTensorLike;
  readonly InferenceSession: {
    create(modelPath: string): Promise<GlinerOrtSessionLike>;
  };
}

export interface GlinerSpanResult {
  spanText: string;
  start: number;
  end: number;
  label: string;
  score: number;
}

export interface GlinerRunnerOptions {
  modelId?: string;
  cacheDir?: string;
  allowRemoteModels?: boolean;
  maxWidth?: number;
  threshold?: number;
  labels?: readonly string[];
  flatNer?: boolean;
  modelPath?: string;
  tokenizer?: GlinerTokenizerLike;
  ort?: GlinerOrtLike;
  session?: GlinerOrtSessionLike;
}

export interface GlinerRunner {
  readonly modelId: string;
  run(
    text: string,
    options?: { threshold?: number; labels?: readonly string[] },
  ): Promise<GlinerSpanResult[]>;
}

/**
 * Splits text into Unicode-aware word/punctuation tokens preserving character offsets.
 * Unlike ASCII `\w+` splitters, diacritics across PL/DE/FR/EN (e.g. `ł`, `ą`, `ę`, `ü`, `ß`, `é`)
 * remain intact within a single token.
 */
export function tokenizeWordsUnicode(text: string): {
  tokens: string[];
  starts: number[];
  ends: number[];
} {
  const tokens: string[] = [];
  const starts: number[] = [];
  const ends: number[] = [];

  for (const match of text.matchAll(UNICODE_WORD_PATTERN)) {
    const token = match[0];
    const start = match.index;
    tokens.push(token);
    starts.push(start);
    ends.push(start + token.length);
  }

  return { tokens, starts, ends };
}

/**
 * Builds the GLiNER prompt token sequence:
 * `["<<ENT>>", label1, "<<ENT>>", label2, ..., "<<SEP>>", ...words]`.
 */
export function buildGlinerPrompt(
  words: string[],
  labels: readonly string[],
): {
  inputWords: string[];
  promptLength: number;
  textLength: number;
} {
  const promptTokens: string[] = [];
  for (const label of labels) {
    promptTokens.push('<<ENT>>', label);
  }
  promptTokens.push('<<SEP>>');

  return {
    inputWords: [...promptTokens, ...words],
    promptLength: promptTokens.length,
    textLength: words.length,
  };
}

/**
 * Encodes prompt + text word tokens into subword `input_ids`, `attention_mask`,
 * and `words_mask` matching the `onnx-community/gliner_multi-v2.1` contract.
 */
export function encodeGlinerInputs(
  inputWords: string[],
  promptLength: number,
  tokenizer: GlinerTokenizerLike,
): {
  inputIds: number[];
  attentionMask: number[];
  wordsMask: number[];
} {
  const inputIds: number[] = [1];
  const attentionMask: number[] = [1];
  const wordsMask: number[] = [0];

  let wordCounter = 1;

  for (let wordIdx = 0; wordIdx < inputWords.length; wordIdx++) {
    const word = inputWords[wordIdx];
    const encoded = tokenizer.encode(word);
    const subwords = encoded.slice(1, -1);

    for (let subIdx = 0; subIdx < subwords.length; subIdx++) {
      inputIds.push(subwords[subIdx]);
      attentionMask.push(1);
      if (wordIdx < promptLength) {
        wordsMask.push(0);
      } else {
        wordsMask.push(subIdx === 0 ? wordCounter++ : 0);
      }
    }
  }

  inputIds.push(tokenizer.sep_token_id);
  attentionMask.push(1);
  wordsMask.push(0);

  return { inputIds, attentionMask, wordsMask };
}

/**
 * Builds the flattened span index grid `[startWordIdx, endWordIdx]` and validity mask
 * for `textLength` words up to `maxWidth`.
 */
export function buildSpanGrid(
  textLength: number,
  maxWidth: number,
): {
  spanIdx: [number, number][];
  spanMask: boolean[];
} {
  const spanIdx: [number, number][] = [];
  const spanMask: boolean[] = [];

  for (let i = 0; i < textLength; i++) {
    for (let j = 0; j < maxWidth; j++) {
      const endIdx = Math.min(i + j, textLength - 1);
      spanIdx.push([i, endIdx]);
      spanMask.push(i + j < textLength);
    }
  }

  return { spanIdx, spanMask };
}

/**
 * Numerically stable logistic sigmoid mapping raw ONNX logits to `[0, 1]`.
 */
export function sigmoid(x: number): number {
  return 1 / (1 + Math.exp(-x));
}

function spansOverlap(a: GlinerSpanResult, b: GlinerSpanResult): boolean {
  return a.start < b.end && b.start < a.end;
}

/**
 * Decodes flat GLiNER span logits of shape `[1, textLength, maxWidth, labels.length]`
 * into validated character-offset entity spans with optional greedy flat overlap suppression.
 */
export function decodeGlinerLogits(
  logits: ArrayLike<number>,
  params: {
    text: string;
    starts: number[];
    ends: number[];
    labels: readonly string[];
    maxWidth: number;
    threshold: number;
    flatNer?: boolean;
  },
): GlinerSpanResult[] {
  const { text, starts, ends, labels, maxWidth, threshold, flatNer = true } = params;
  const textLength = starts.length;
  const numEntities = labels.length;

  if (textLength === 0 || numEntities === 0 || maxWidth <= 0) {
    return [];
  }

  const candidates: GlinerSpanResult[] = [];

  for (let i = 0; i < textLength; i++) {
    for (let j = 0; j < maxWidth; j++) {
      const startToken = i;
      const endToken = i + j;
      if (startToken >= starts.length || endToken >= ends.length || endToken < startToken) {
        continue;
      }

      for (let k = 0; k < numEntities; k++) {
        const flatIdx = (i * maxWidth + j) * numEntities + k;
        if (flatIdx >= logits.length) {
          continue;
        }

        const rawLogit = logits[flatIdx];
        if (typeof rawLogit !== 'number' || !Number.isFinite(rawLogit)) {
          continue;
        }

        const prob = sigmoid(rawLogit);
        if (prob < threshold) {
          continue;
        }

        const start = starts[startToken];
        const end = ends[endToken];
        if (start < 0 || end <= start || end > text.length) {
          continue;
        }

        candidates.push({
          spanText: text.slice(start, end),
          start,
          end,
          label: labels[k],
          score: prob,
        });
      }
    }
  }

  if (flatNer) {
    candidates.sort((a, b) => b.score - a.score);
    const accepted: GlinerSpanResult[] = [];
    for (const candidate of candidates) {
      if (!accepted.some((existing) => spansOverlap(existing, candidate))) {
        accepted.push(candidate);
      }
    }
    accepted.sort((a, b) => a.start - b.start || a.end - b.end);
    return accepted;
  }

  candidates.sort((a, b) => a.start - b.start || a.end - b.end || b.score - a.score);
  return candidates;
}

function validateSafeModelId(modelId: string): { owner: string; repo: string } {
  const trimmed = modelId.trim();
  if (!SAFE_MODEL_ID_REGEX.test(trimmed)) {
    throw new Error(
      `Invalid GLiNER modelId "${modelId}": expected strict "owner/repo" format using [A-Za-z0-9_.-].`,
    );
  }
  const [owner, repo] = trimmed.split('/');
  if (!owner || !repo || owner === '.' || owner === '..' || repo === '.' || repo === '..') {
    throw new Error(`Invalid GLiNER modelId "${modelId}": path traversal segments are forbidden.`);
  }
  return { owner, repo };
}

function assertPathWithinCacheDir(resolvedCacheDir: string, resolvedTargetPath: string): void {
  if (!resolvedTargetPath.startsWith(resolvedCacheDir + path.sep)) {
    throw new Error('Resolved GLiNER model path escapes the configured cache directory.');
  }
}

function resolveCachedModelPath(modelId: string, cacheDir: string): string | null {
  const { owner, repo } = validateSafeModelId(modelId);
  const resolvedCacheDir = path.resolve(cacheDir);
  const modelDir = path.join(resolvedCacheDir, owner, repo);

  for (const relPath of MODEL_CANDIDATES) {
    const resolvedTargetPath = path.resolve(modelDir, relPath);
    assertPathWithinCacheDir(resolvedCacheDir, resolvedTargetPath);
    try {
      const stat = lstatSync(resolvedTargetPath);
      if (stat.isFile() && !stat.isSymbolicLink()) {
        return resolvedTargetPath;
      }
    } catch {
      // Cache miss or unreadable entry; continue checking candidates.
    }
  }
  return null;
}

/**
 * Downloads the FP16 GLiNER ONNX model (`onnx/model_fp16.onnx`, falling back to
 * `onnx/model.onnx`) into `<cacheDir>/<owner>/<repo>/onnx/...` when `allowRemoteModels` is `true`.
 *
 * FP16 is preferred over INT8 `onnx/model_quantized.onnx` because INT8 dynamic quantization
 * collapses logits on the `mdeberta-v3` span-prediction head for multilingual inputs.
 *
 * Security controls:
 * - Strictly validates `modelId` against `^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$` before cache or network access.
 * - Restricts initial downloads to `https://huggingface.co` and validates redirects (`redirect: 'manual'`,
 *   max 5 hops) to HTTPS-only allowlisted Hugging Face hosts (`huggingface.co`, `cdn-lfs*.huggingface.co`, `*.hf.co`).
 * - Bounds declared `Content-Length` and streams `response.body` with a running byte counter that aborts/cancels
 *   immediately if downloaded bytes exceed `maxBytes` (default 1.25 GiB) without buffering the full body in RAM.
 * - Writes via exclusive (`wx`, mode `0o600`) random temp file inside a `0o700` directory and atomically renames.
 *
 * Returns the local filesystem path to the cached model file.
 */
export async function downloadGlinerModelFiles(options: {
  modelId: string;
  cacheDir: string;
  allowRemoteModels: boolean;
  maxBytes?: number;
  fetchImpl?: typeof fetch;
}): Promise<string> {
  const {
    modelId,
    cacheDir,
    allowRemoteModels,
    maxBytes = MAX_GLINER_MODEL_BYTES,
    fetchImpl = fetch,
  } = options;

  const { owner, repo } = validateSafeModelId(modelId);

  const existing = resolveCachedModelPath(modelId, cacheDir);
  if (existing) {
    return existing;
  }

  if (!allowRemoteModels) {
    throw new Error(
      `GLiNER model "${modelId}" not found in cache directory "${cacheDir}" and remote downloads are disabled (set NER_ALLOW_REMOTE_MODELS=true to enable).`,
    );
  }

  const resolvedCacheDir = path.resolve(cacheDir);
  const modelDir = path.join(resolvedCacheDir, owner, repo);
  const encodedModelPath = `${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;

  let lastStatus = 0;
  for (const relPath of MODEL_CANDIDATES) {
    const parsedUrl = new URL(`${HUGGINGFACE_ORIGIN}/${encodedModelPath}/resolve/main/${relPath}`);
    if (parsedUrl.origin !== HUGGINGFACE_ORIGIN) {
      throw new Error(
        `Refusing to download GLiNER model from unexpected origin: ${parsedUrl.origin}`,
      );
    }

    const response = await fetchWithValidatedRedirects(parsedUrl, fetchImpl);
    if (response.ok) {
      const contentLengthHeader = response.headers.get('content-length');
      if (contentLengthHeader !== null && contentLengthHeader.trim() !== '') {
        const declaredBytes = Number(contentLengthHeader);
        if (Number.isFinite(declaredBytes) && declaredBytes > maxBytes) {
          await cancelBodySafely(response);
          throw new Error(
            `GLiNER model download rejected: Content-Length ${declaredBytes} exceeds limit of ${maxBytes} bytes.`,
          );
        }
      }

      if (!response.body) {
        throw new Error('GLiNER model download rejected: response body is missing.');
      }

      const resolvedTargetPath = path.resolve(modelDir, relPath);
      assertPathWithinCacheDir(resolvedCacheDir, resolvedTargetPath);

      const targetDir = path.dirname(resolvedTargetPath);
      const tempPath = path.join(
        targetDir,
        `.${path.basename(resolvedTargetPath)}.${randomBytes(12).toString('hex')}.tmp`,
      );
      let tempCreated = false;
      let handle: Awaited<ReturnType<typeof open>> | null = null;
      const reader = response.body.getReader();
      try {
        let totalBytes = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) {
            break;
          }
          if (!value || value.byteLength === 0) {
            continue;
          }
          totalBytes += value.byteLength;
          if (totalBytes > maxBytes) {
            await reader.cancel().catch(() => undefined);
            throw new Error(
              `GLiNER model download rejected: payload size ${totalBytes} exceeds limit of ${maxBytes} bytes.`,
            );
          }
          if (!handle) {
            await mkdir(targetDir, { recursive: true, mode: 0o700 });
            handle = await open(tempPath, 'wx', 0o600);
            tempCreated = true;
          }
          await handle.write(value);
        }
        if (!handle) {
          await mkdir(targetDir, { recursive: true, mode: 0o700 });
          handle = await open(tempPath, 'wx', 0o600);
          tempCreated = true;
        }
        await handle.close();
        handle = null;
        await rename(tempPath, resolvedTargetPath);
      } catch (err) {
        await reader.cancel().catch(() => undefined);
        if (handle) {
          await handle.close().catch(() => undefined);
          handle = null;
        }
        if (tempCreated) {
          await unlink(tempPath).catch(() => undefined);
        }
        throw err;
      } finally {
        reader.releaseLock();
      }

      return resolvedTargetPath;
    }
    await cancelBodySafely(response);
    lastStatus = response.status;
    if (response.status !== 404) {
      throw new Error(
        `Failed to download GLiNER model from ${parsedUrl.toString()}: HTTP ${response.status}`,
      );
    }
  }

  throw new Error(
    `Unable to locate ONNX weights for "${modelId}" (last HTTP status: ${lastStatus}).`,
  );
}

/**
 * Creates a pure `onnxruntime-node` + `AutoTokenizer` GLiNER zero-shot span NER runner.
 *
 * Supports dependency injection for `tokenizer`, `ort`, `session`, and `modelPath` so
 * unit tests run deterministically without network access or model weights.
 *
 * Operational notes:
 * - FP16 weights (`onnx/model_fp16.onnx`, ~553 MB) are used instead of INT8 `onnx/model_quantized.onnx`
 *   to avoid logit collapse on the `mdeberta-v3` span-prediction head; fallback FP32 `onnx/model.onnx`
 *   is ~1104 MB. Weights incur significant cold-start latency when not pre-baked into the image.
 * - Both the tokenizer files and the ONNX weights must be present in `cacheDir` on Cloud Run
 *   unless `NER_ALLOW_REMOTE_MODELS=true` is explicitly enabled.
 */
export function createGlinerRunner(options: GlinerRunnerOptions = {}): GlinerRunner {
  const modelId = options.modelId?.trim() || DEFAULT_GLINER_MODEL_ID;
  const cacheDir = options.cacheDir?.trim() || path.join(process.cwd(), '.cache', 'transformers');
  const allowRemoteModels = options.allowRemoteModels ?? false;
  const maxWidth = options.maxWidth ?? DEFAULT_GLINER_MAX_WIDTH;
  const defaultThreshold = options.threshold ?? DEFAULT_NER_CONFIDENCE_THRESHOLD;
  const defaultLabels = options.labels ?? NER_ENTITY_LABELS;
  const flatNer = options.flatNer ?? true;

  let runtimePromise: Promise<{
    tokenizer: GlinerTokenizerLike;
    ort: GlinerOrtLike;
    session: GlinerOrtSessionLike;
  }> | null = null;

  const getRuntime = async () => {
    if (!runtimePromise) {
      runtimePromise = (async () => {
        let tokenizer = options.tokenizer;
        if (!tokenizer) {
          const transformers = await import('@huggingface/transformers');
          transformers.env.cacheDir = cacheDir;
          transformers.env.allowRemoteModels = allowRemoteModels;
          tokenizer = (await transformers.AutoTokenizer.from_pretrained(
            modelId,
          )) as unknown as GlinerTokenizerLike;
        }

        const ort = options.ort ?? ((await import('onnxruntime-node')) as unknown as GlinerOrtLike);

        let session = options.session;
        if (!session) {
          const resolvedModelPath =
            options.modelPath ??
            resolveCachedModelPath(modelId, cacheDir) ??
            (await downloadGlinerModelFiles({ modelId, cacheDir, allowRemoteModels }));
          session = await ort.InferenceSession.create(resolvedModelPath);
        }

        return { tokenizer, ort, session };
      })();
    }
    return runtimePromise;
  };

  return {
    modelId,
    async run(
      text: string,
      runOptions?: { threshold?: number; labels?: readonly string[] },
    ): Promise<GlinerSpanResult[]> {
      const labels = runOptions?.labels ?? defaultLabels;
      const threshold = runOptions?.threshold ?? defaultThreshold;

      const { tokens, starts, ends } = tokenizeWordsUnicode(text);
      if (tokens.length === 0 || labels.length === 0) {
        return [];
      }

      const { tokenizer, ort, session } = await getRuntime();
      const { inputWords, promptLength, textLength } = buildGlinerPrompt(tokens, labels);
      const { inputIds, attentionMask, wordsMask } = encodeGlinerInputs(
        inputWords,
        promptLength,
        tokenizer,
      );
      const { spanIdx, spanMask } = buildSpanGrid(textLength, maxWidth);

      const numTokens = inputIds.length;
      const numSpans = spanIdx.length;

      const feeds: Record<string, GlinerOrtTensorLike> = {
        input_ids: new ort.Tensor('int64', BigInt64Array.from(inputIds.map(BigInt)), [
          1,
          numTokens,
        ]),
        attention_mask: new ort.Tensor('int64', BigInt64Array.from(attentionMask.map(BigInt)), [
          1,
          numTokens,
        ]),
        words_mask: new ort.Tensor('int64', BigInt64Array.from(wordsMask.map(BigInt)), [
          1,
          numTokens,
        ]),
        text_lengths: new ort.Tensor('int64', BigInt64Array.from([BigInt(textLength)]), [1, 1]),
        span_idx: new ort.Tensor('int64', BigInt64Array.from(spanIdx.flat().map(BigInt)), [
          1,
          numSpans,
          2,
        ]),
        span_mask: new ort.Tensor(
          'bool',
          Uint8Array.from(spanMask.map((valid) => (valid ? 1 : 0))),
          [1, numSpans],
        ),
      };

      const outputs = await session.run(feeds);
      const logitsTensor = outputs.logits;
      if (!logitsTensor || !logitsTensor.data) {
        throw new Error('GLiNER ONNX session returned no logits tensor.');
      }

      return decodeGlinerLogits(logitsTensor.data as ArrayLike<number>, {
        text,
        starts,
        ends,
        labels,
        maxWidth,
        threshold,
        flatNer,
      });
    },
  };
}
