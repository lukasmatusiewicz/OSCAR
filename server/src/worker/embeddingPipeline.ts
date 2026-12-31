import type { EmbedMode, EmbedResponse } from '@oscar/shared';

export const DEFAULT_EMBED_MODEL_ID = 'Xenova/multilingual-e5-small';

export type EmbeddingPipelineFn = (
  texts: string[],
  options?: { pooling: 'mean'; normalize: true },
) => Promise<unknown>;

export interface TextEmbedder {
  readonly modelId: string;
  embed(texts: string[], mode: EmbedMode): Promise<EmbedResponse>;
}

export interface TextEmbedderOptions {
  modelId?: string;
  cacheDir?: string;
  allowRemoteModels?: boolean;
  pipeline?: EmbeddingPipelineFn;
  pipelineFactory?: (options: {
    modelId: string;
    cacheDir?: string;
    allowRemoteModels: boolean;
  }) => EmbeddingPipelineFn;
}

/**
 * Formats input text using the E5 asymmetric retrieval prefix convention.
 */
export function formatE5Input(text: string, mode: EmbedMode): string {
  return mode === 'query' ? `query: ${text}` : `passage: ${text}`;
}

function resolveAllowRemoteModels(optionValue?: boolean): boolean {
  if (typeof optionValue === 'boolean') {
    return optionValue;
  }
  return process.env.NER_ALLOW_REMOTE_MODELS?.trim().toLowerCase() === 'true';
}

function isTensorLike(value: unknown): value is { tolist: () => unknown } {
  return (
    typeof value === 'object' &&
    value !== null &&
    'tolist' in value &&
    typeof (value as { tolist?: unknown }).tolist === 'function'
  );
}

function isFiniteNumberArray(value: unknown): value is number[] {
  return Array.isArray(value) && value.every((n) => typeof n === 'number' && Number.isFinite(n));
}

/**
 * Normalizes feature-extraction pipeline output (`Tensor.tolist()`, nested `number[][]`,
 * or flat `number[]` for single-item inputs) into a uniform matrix with validated positive
 * finite dimension.
 */
export function normalizeEmbeddingOutputs(
  raw: unknown,
  expectedCount: number,
): { embeddings: number[][]; dimension: number } {
  if (!Number.isInteger(expectedCount) || expectedCount < 1) {
    throw new Error('Expected embedding count must be a positive integer');
  }

  const unpacked = isTensorLike(raw) ? raw.tolist() : raw;
  if (!Array.isArray(unpacked) || unpacked.length === 0) {
    throw new Error('Embedding pipeline returned an empty or invalid output');
  }

  let rows: number[][];

  if (unpacked.every((entry) => typeof entry === 'number')) {
    if (expectedCount !== 1) {
      throw new Error(`Embedding output row count mismatch: expected ${expectedCount}, received 1`);
    }
    if (!isFiniteNumberArray(unpacked)) {
      throw new Error('Embedding output contains non-finite values');
    }
    rows = [unpacked];
  } else if (unpacked.every((entry) => Array.isArray(entry))) {
    if (unpacked.length !== expectedCount) {
      throw new Error(
        `Embedding output row count mismatch: expected ${expectedCount}, received ${unpacked.length}`,
      );
    }
    rows = [];
    for (let i = 0; i < unpacked.length; i++) {
      const row = unpacked[i];
      if (!isFiniteNumberArray(row)) {
        throw new Error(`Embedding row ${i} contains invalid or non-finite values`);
      }
      rows.push(row);
    }
  } else {
    throw new Error('Embedding pipeline returned a malformed output shape');
  }

  const dimension = rows[0].length;
  if (dimension <= 0) {
    throw new Error('Embedding dimension must be positive');
  }

  for (let i = 1; i < rows.length; i++) {
    if (rows[i].length !== dimension) {
      throw new Error(
        `Embedding dimension mismatch at row ${i}: expected ${dimension}, received ${rows[i].length}`,
      );
    }
  }

  return { embeddings: rows, dimension };
}

/**
 * Creates a lazy-loaded `@huggingface/transformers` feature-extraction pipeline
 * using mean pooling and L2 normalization.
 *
 * Reuses `NER_CACHE_DIR` and `NER_ALLOW_REMOTE_MODELS` directly so the worker
 * requires no new mandatory Cloud Run environment variables.
 * Failed initialization promises are cleared so subsequent calls can retry.
 */
export function createDefaultEmbeddingPipeline(options: {
  modelId?: string;
  cacheDir?: string;
  allowRemoteModels?: boolean;
}): EmbeddingPipelineFn {
  const modelId =
    options.modelId?.trim() || process.env.EMBED_MODEL_ID?.trim() || DEFAULT_EMBED_MODEL_ID;
  const cacheDir = options.cacheDir?.trim() || process.env.NER_CACHE_DIR?.trim() || undefined;
  const allowRemoteModels = resolveAllowRemoteModels(options.allowRemoteModels);

  let extractorPromise: Promise<
    (texts: string[], opts: { pooling: 'mean'; normalize: true }) => Promise<unknown>
  > | null = null;

  const getExtractor = async () => {
    if (!extractorPromise) {
      extractorPromise = (async () => {
        const transformers = await import('@huggingface/transformers');
        if (cacheDir) {
          transformers.env.cacheDir = cacheDir;
        }
        transformers.env.allowRemoteModels = allowRemoteModels;

        const extractor = await transformers.pipeline('feature-extraction', modelId, {
          ...(cacheDir ? { cache_dir: cacheDir } : {}),
          local_files_only: !allowRemoteModels,
        });

        return (texts: string[], opts: { pooling: 'mean'; normalize: true }) =>
          extractor(texts, opts);
      })().catch((err: unknown) => {
        extractorPromise = null;
        throw err;
      });
    }
    return extractorPromise;
  };

  return async (
    texts: string[],
    callOptions: { pooling: 'mean'; normalize: true } = { pooling: 'mean', normalize: true },
  ): Promise<unknown> => {
    const extractor = await getExtractor();
    return extractor(texts, callOptions);
  };
}

/**
 * Creates a stateless, zero-persistence text embedder wrapping either an injected
 * pipeline function/factory or the default lazy `@huggingface/transformers` pipeline.
 */
export function createTextEmbedder(options: TextEmbedderOptions = {}): TextEmbedder {
  const modelId =
    options.modelId?.trim() || process.env.EMBED_MODEL_ID?.trim() || DEFAULT_EMBED_MODEL_ID;
  const cacheDir = options.cacheDir?.trim() || process.env.NER_CACHE_DIR?.trim() || undefined;
  const allowRemoteModels = resolveAllowRemoteModels(options.allowRemoteModels);

  const pipelineFn: EmbeddingPipelineFn =
    options.pipeline ??
    (options.pipelineFactory
      ? options.pipelineFactory({ modelId, cacheDir, allowRemoteModels })
      : createDefaultEmbeddingPipeline({ modelId, cacheDir, allowRemoteModels }));

  return {
    modelId,
    async embed(texts: string[], mode: EmbedMode): Promise<EmbedResponse> {
      const startTime = performance.now();
      const prefixed = texts.map((text) => formatE5Input(text, mode));
      const rawOutput = await pipelineFn(prefixed, { pooling: 'mean', normalize: true });
      const { embeddings, dimension } = normalizeEmbeddingOutputs(rawOutput, texts.length);
      const durationMs = Math.max(0, Math.round((performance.now() - startTime) * 100) / 100);

      return {
        embeddings,
        modelId,
        dimension,
        durationMs,
      };
    },
  };
}
