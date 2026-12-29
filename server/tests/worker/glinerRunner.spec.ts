import { existsSync, readdirSync, statSync } from 'node:fs';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildGlinerPrompt,
  buildSpanGrid,
  createGlinerRunner,
  decodeGlinerLogits,
  DEFAULT_GLINER_MAX_WIDTH,
  DEFAULT_GLINER_MODEL_ID,
  MAX_GLINER_MODEL_BYTES,
  downloadGlinerModelFiles,
  encodeGlinerInputs,
  sigmoid,
  tokenizeWordsUnicode,
  type GlinerOrtLike,
  type GlinerOrtSessionLike,
  type GlinerOrtTensorLike,
  type GlinerTokenizerLike,
} from '../../src/worker/glinerRunner.js';

const mockTransformersEnv: { cacheDir?: string; allowRemoteModels?: boolean } = {};
const mockAutoTokenizerFromPretrained = vi.fn(async (_modelId: string) => ({
  sep_token_id: 2,
  encode: (word: string) => [1, word.length + 10, 2],
}));

vi.mock('@huggingface/transformers', () => ({
  env: mockTransformersEnv,
  AutoTokenizer: {
    from_pretrained: (...args: [string]) => mockAutoTokenizerFromPretrained(...args),
  },
}));

const mockOrtSessionRun = vi.fn(async () => ({
  logits: { data: new Float32Array(0) },
}));
const mockOrtCreate = vi.fn(async (_modelPath: string) => ({
  run: mockOrtSessionRun,
}));

class MockOrtTensor implements GlinerOrtTensorLike {
  readonly type: 'int64' | 'bool';
  readonly data: ArrayLike<number | bigint>;
  readonly dims: readonly number[];

  constructor(
    type: 'int64' | 'bool',
    data: BigInt64Array | Uint8Array | boolean[],
    dims: readonly number[],
  ) {
    this.type = type;
    this.data = Array.isArray(data) ? Uint8Array.from(data.map((v) => (v ? 1 : 0))) : data;
    this.dims = dims;
  }
}

vi.mock('onnxruntime-node', () => ({
  Tensor: MockOrtTensor,
  InferenceSession: {
    create: (...args: [string]) => mockOrtCreate(...args),
  },
}));

describe('glinerRunner pure helpers', () => {
  it('exports default model id, max width, and max model bytes constants', () => {
    expect(DEFAULT_GLINER_MODEL_ID).toBe('onnx-community/gliner_multi-v2.1');
    expect(DEFAULT_GLINER_MAX_WIDTH).toBe(12);
    expect(MAX_GLINER_MODEL_BYTES).toBe(1_280 * 1_024 * 1_024);
  });

  it('tokenizes Unicode words across PL/DE/FR/EN diacritics while preserving offsets', () => {
    const text = 'Łódź: Wąsowicz, Müller-Straße & Großstraße café.';
    const { tokens, starts, ends } = tokenizeWordsUnicode(text);

    expect(tokens).toEqual([
      'Łódź',
      ':',
      'Wąsowicz',
      ',',
      'Müller-Straße',
      '&',
      'Großstraße',
      'café',
      '.',
    ]);

    for (let i = 0; i < tokens.length; i++) {
      expect(text.slice(starts[i], ends[i])).toBe(tokens[i]);
    }
  });

  it('builds the <<ENT>> / <<SEP>> prompt sequence', () => {
    const words = ['Jan', 'Kowalski'];
    const labels = ['person', 'city'];
    const result = buildGlinerPrompt(words, labels);

    expect(result).toEqual({
      inputWords: ['<<ENT>>', 'person', '<<ENT>>', 'city', '<<SEP>>', 'Jan', 'Kowalski'],
      promptLength: 5,
      textLength: 2,
    });
  });

  it('encodes prompt and multi-subword text tokens with proper words_mask', () => {
    const vocab: Record<string, number[]> = {
      '<<ENT>>': [1, 100, 2],
      person: [1, 101, 2],
      '<<SEP>>': [1, 102, 2],
      Müller: [1, 201, 202, 2],
      Bonn: [1, 203, 2],
    };
    const tokenizer: GlinerTokenizerLike = {
      sep_token_id: 2,
      encode: (word) => vocab[word] ?? [1, 999, 2],
    };

    const { inputIds, attentionMask, wordsMask } = encodeGlinerInputs(
      ['<<ENT>>', 'person', '<<SEP>>', 'Müller', 'Bonn'],
      3,
      tokenizer,
    );

    expect(inputIds).toEqual([1, 100, 101, 102, 201, 202, 203, 2]);
    expect(attentionMask).toEqual([1, 1, 1, 1, 1, 1, 1, 1]);
    // BOS=0, prompt(3)=0,0,0, Müller(2 subwords)=1,0, Bonn(1 subword)=2, SEP=0
    expect(wordsMask).toEqual([0, 0, 0, 0, 1, 0, 2, 0]);
  });

  it('builds flattened span grid and validity mask', () => {
    const { spanIdx, spanMask } = buildSpanGrid(3, 2);

    expect(spanIdx).toEqual([
      [0, 0],
      [0, 1],
      [1, 1],
      [1, 2],
      [2, 2],
      [2, 2],
    ]);
    expect(spanMask).toEqual([true, true, true, true, true, false]);
  });

  it('computes logistic sigmoid', () => {
    expect(sigmoid(0)).toBeCloseTo(0.5, 6);
    expect(sigmoid(10)).toBeGreaterThan(0.999);
    expect(sigmoid(-10)).toBeLessThan(0.001);
  });

  it('decodes logits with threshold filtering and greedy flat overlap suppression', () => {
    const text = 'Anna Weber Bonn';
    const { starts, ends } = tokenizeWordsUnicode(text);
    const labels = ['person', 'city'];
    const maxWidth = 2;
    // Shape: [1, 3, 2, 2] => 12 floats
    const logits = new Float32Array(12).fill(-10);

    // (i=0, j=1, k=0) -> "Anna Weber" as person, high logit
    logits[(0 * maxWidth + 1) * labels.length + 0] = 3.0;
    // (i=0, j=0, k=0) -> "Anna" as person, lower logit (overlaps "Anna Weber")
    logits[(0 * maxWidth + 0) * labels.length + 0] = 1.5;
    // (i=2, j=0, k=1) -> "Bonn" as city, high logit
    logits[(2 * maxWidth + 0) * labels.length + 1] = 2.0;
    // (i=1, j=0, k=1) -> below threshold
    logits[(1 * maxWidth + 0) * labels.length + 1] = -2.0;

    const flatResults = decodeGlinerLogits(logits, {
      text,
      starts,
      ends,
      labels,
      maxWidth,
      threshold: 0.5,
      flatNer: true,
    });
    expect(flatResults).toHaveLength(2);
    expect(flatResults[0]).toMatchObject({
      spanText: 'Anna Weber',
      start: 0,
      end: 10,
      label: 'person',
    });
    expect(flatResults[1]).toMatchObject({
      spanText: 'Bonn',
      start: 11,
      end: 15,
      label: 'city',
    });

    const nestedResults = decodeGlinerLogits(logits, {
      text,
      starts,
      ends,
      labels,
      maxWidth,
      threshold: 0.5,
      flatNer: false,
    });
    expect(nestedResults).toHaveLength(3);
    expect(nestedResults.map((s) => s.spanText)).toEqual(['Anna', 'Anna Weber', 'Bonn']);
  });

  it('skips empty inputs, truncated logits, non-finite values, and invalid offsets', () => {
    expect(
      decodeGlinerLogits([5], {
        text: '',
        starts: [],
        ends: [],
        labels: ['person'],
        maxWidth: 2,
        threshold: 0.5,
      }),
    ).toEqual([]);

    expect(
      decodeGlinerLogits([Number.NaN, Number.POSITIVE_INFINITY, 5], {
        text: 'Hi',
        starts: [0, 5],
        ends: [2, 3],
        labels: ['person', 'city'],
        maxWidth: 1,
        threshold: 0.5,
      }),
    ).toEqual([]);

    // Non-numeric slot in untyped array
    expect(
      decodeGlinerLogits(['bad' as unknown as number], {
        text: 'Hi',
        starts: [0],
        ends: [2],
        labels: ['person'],
        maxWidth: 1,
        threshold: 0.5,
      }),
    ).toEqual([]);
  });
});

describe('downloadGlinerModelFiles & createGlinerRunner', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    mockAutoTokenizerFromPretrained.mockClear();
    mockOrtCreate.mockClear();
    mockOrtSessionRun.mockClear();
    delete mockTransformersEnv.cacheDir;
    delete mockTransformersEnv.allowRemoteModels;
    for (const dir of tempDirs.splice(0)) {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('handles cache hits, disabled remote downloads, fallback on 404, and HTTP errors', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'oscar-gliner-'));
    tempDirs.push(dir);
    const modelId = 'onnx-community/test-gliner';

    // Remote disabled + cache miss
    await expect(
      downloadGlinerModelFiles({ modelId, cacheDir: dir, allowRemoteModels: false }),
    ).rejects.toThrow(/remote downloads are disabled/);

    // HTTP 500 error
    await expect(
      downloadGlinerModelFiles({
        modelId,
        cacheDir: dir,
        allowRemoteModels: true,
        fetchImpl: async () => new Response('err', { status: 500 }),
      }),
    ).rejects.toThrow(/HTTP 500/);

    // All candidates 404
    await expect(
      downloadGlinerModelFiles({
        modelId,
        cacheDir: dir,
        allowRemoteModels: true,
        fetchImpl: async () => new Response('not found', { status: 404 }),
      }),
    ).rejects.toThrow(/Unable to locate ONNX weights/);

    // First candidate 404, second candidate (model.onnx) 200
    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('missing', { status: 404 }))
      .mockResolvedValueOnce(new Response(new Uint8Array([1, 2, 3]), { status: 200 }));

    const downloadedPath = await downloadGlinerModelFiles({
      modelId,
      cacheDir: dir,
      allowRemoteModels: true,
      fetchImpl: mockFetch,
    });
    expect(downloadedPath).toBeTruthy();
    expect(existsSync(downloadedPath)).toBe(true);
    expect(downloadedPath.endsWith(path.join('onnx', 'model.onnx'))).toBe(true);
    expect(mockFetch.mock.calls[0]?.[0]).toContain('/onnx/model_fp16.onnx');
    expect(mockFetch.mock.calls[1]?.[0]).toContain('/onnx/model.onnx');
    expect(mockFetch.mock.calls.some(([url]) => String(url).includes('model_quantized.onnx'))).toBe(
      false,
    );

    // Subsequent call returns cached path without calling fetch
    const noFetch = vi.fn<typeof fetch>();
    const cachedPath = await downloadGlinerModelFiles({
      modelId,
      cacheDir: dir,
      allowRemoteModels: false,
      fetchImpl: noFetch,
    });
    expect(cachedPath).toBe(downloadedPath);
    expect(noFetch).not.toHaveBeenCalled();

    // Atomic write leaves no .tmp files and uses 0o600 on POSIX
    const entries = readdirSync(path.dirname(downloadedPath));
    expect(entries.some((entry) => entry.endsWith('.tmp'))).toBe(false);
    if (process.platform !== 'win32') {
      expect(statSync(downloadedPath).mode & 0o777).toBe(0o600);
    }
  });

  it('rejects invalid modelId values before calling fetchImpl', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'oscar-gliner-invalid-'));
    tempDirs.push(dir);
    const fetchSpy = vi.fn<typeof fetch>();

    for (const invalidModelId of [
      '../evil/model',
      'no-slash',
      'a/b/c',
      'bad id/name',
      './model',
      'owner/..',
      'owner/.',
    ]) {
      await expect(
        downloadGlinerModelFiles({
          modelId: invalidModelId,
          cacheDir: dir,
          allowRemoteModels: true,
          fetchImpl: fetchSpy,
        }),
      ).rejects.toThrow(/Invalid GLiNER modelId/);
    }

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('rejects oversized Content-Length and oversized body without writing files or .tmp artifacts', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'oscar-gliner-size-'));
    tempDirs.push(dir);
    const modelId = 'onnx-community/size-test';

    // Oversized declared Content-Length
    await expect(
      downloadGlinerModelFiles({
        modelId,
        cacheDir: dir,
        allowRemoteModels: true,
        maxBytes: 10,
        fetchImpl: async () =>
          new Response(new Uint8Array(4), {
            status: 200,
            headers: { 'content-length': '1024' },
          }),
      }),
    ).rejects.toThrow(/Content-Length 1024 exceeds limit of 10/);

    // Oversized actual body without Content-Length header
    await expect(
      downloadGlinerModelFiles({
        modelId,
        cacheDir: dir,
        allowRemoteModels: true,
        maxBytes: 10,
        fetchImpl: async () => new Response(new Uint8Array(25), { status: 200 }),
      }),
    ).rejects.toThrow(/payload size 25 exceeds limit of 10/);

    expect(readdirSync(dir)).toEqual([]);
  });

  it('aborts oversized chunked stream mid-stream without Content-Length or reading remaining chunks', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'oscar-gliner-stream-'));
    tempDirs.push(dir);
    const modelId = 'onnx-community/stream-test';

    let pulls = 0;
    let canceled = false;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls++;
        if (pulls <= 10) {
          controller.enqueue(new Uint8Array(6).fill(pulls));
        } else {
          controller.close();
        }
      },
      cancel() {
        canceled = true;
      },
    });

    await expect(
      downloadGlinerModelFiles({
        modelId,
        cacheDir: dir,
        allowRemoteModels: true,
        maxBytes: 10,
        fetchImpl: async () =>
          new Response(stream, {
            status: 200,
          }),
      }),
    ).rejects.toThrow(/payload size 12 exceeds limit of 10/);

    expect(canceled).toBe(true);
    // Must abort on the second 6-byte chunk instead of draining all 10 chunks
    expect(pulls).toBeLessThan(10);
    // No final model file or .tmp artifact left behind
    const walkFiles = (root: string): string[] => {
      const out: string[] = [];
      for (const entry of readdirSync(root, { withFileTypes: true })) {
        const full = path.join(root, entry.name);
        if (entry.isDirectory()) out.push(...walkFiles(full));
        else out.push(full);
      }
      return out;
    };
    expect(walkFiles(dir)).toEqual([]);
  });

  it('uses manual redirect validation: allows HF CDN redirects, rejects evil/http redirects, and caps redirect loops', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'oscar-gliner-redir-'));
    tempDirs.push(dir);
    const modelId = 'onnx-community/redir-test';

    // Disallowed external HTTPS redirect
    const evilFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { location: 'https://evil.example/model.onnx' },
      }),
    );
    await expect(
      downloadGlinerModelFiles({
        modelId,
        cacheDir: dir,
        allowRemoteModels: true,
        fetchImpl: evilFetch,
      }),
    ).rejects.toThrow(/disallowed redirect target "https:\/\/evil\.example"/);
    expect(evilFetch).toHaveBeenCalledTimes(1);
    expect(evilFetch.mock.calls[0]?.[1]).toEqual({ redirect: 'manual' });

    // HTTP downgrade redirect to HF host must be rejected
    const httpFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { location: 'http://huggingface.co/model.onnx' },
      }),
    );
    await expect(
      downloadGlinerModelFiles({
        modelId,
        cacheDir: dir,
        allowRemoteModels: true,
        fetchImpl: httpFetch,
      }),
    ).rejects.toThrow(/disallowed redirect target "http:\/\/huggingface\.co"/);

    // Redirect loop cap (exceeds MAX_REDIRECTS = 5)
    const loopFetch = vi.fn<typeof fetch>(
      async () =>
        new Response(null, {
          status: 302,
          headers: { location: 'https://huggingface.co/loop/model.onnx' },
        }),
    );
    await expect(
      downloadGlinerModelFiles({
        modelId,
        cacheDir: dir,
        allowRemoteModels: true,
        fetchImpl: loopFetch,
      }),
    ).rejects.toThrow(/exceeded maximum redirect limit/);
    expect(loopFetch).toHaveBeenCalledTimes(6);

    // Valid redirect chain: huggingface.co -> cdn-lfs-us-1.huggingface.co -> 200
    const validFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { location: 'https://cdn-lfs-us-1.huggingface.co/repos/model_fp16.onnx' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(null, {
          status: 307,
          headers: { location: 'https://cas-bridge.xethub.hf.co/blob/model_fp16.onnx' },
        }),
      )
      .mockResolvedValueOnce(new Response(new Uint8Array([9, 8, 7]), { status: 200 }));

    const saved = await downloadGlinerModelFiles({
      modelId,
      cacheDir: dir,
      allowRemoteModels: true,
      fetchImpl: validFetch,
    });
    expect(existsSync(saved)).toBe(true);
    expect(validFetch).toHaveBeenCalledTimes(3);
  });

  it('covers redirect missing Location, missing body, empty body, and empty chunk edge cases', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'oscar-gliner-edge-'));
    tempDirs.push(dir);
    const modelId = 'onnx-community/edge-test';

    // Redirect without Location header
    await expect(
      downloadGlinerModelFiles({
        modelId,
        cacheDir: dir,
        allowRemoteModels: true,
        fetchImpl: async () => new Response(null, { status: 302 }),
      }),
    ).rejects.toThrow(/missing Location header/);

    // 200 OK with null body
    await expect(
      downloadGlinerModelFiles({
        modelId,
        cacheDir: dir,
        allowRemoteModels: true,
        fetchImpl: async () => new Response(null, { status: 200 }),
      }),
    ).rejects.toThrow(/response body is missing/);

    // 200 OK with 0-byte body stream
    const emptyStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.close();
      },
    });
    const emptyPath = await downloadGlinerModelFiles({
      modelId: 'onnx-community/empty-stream',
      cacheDir: dir,
      allowRemoteModels: true,
      fetchImpl: async () => new Response(emptyStream, { status: 200 }),
    });
    expect(existsSync(emptyPath)).toBe(true);
    expect(statSync(emptyPath).size).toBe(0);

    // Chunked stream with empty chunk before real bytes
    let chunkIdx = 0;
    const paddedStream = new ReadableStream<Uint8Array>({
      pull(controller) {
        chunkIdx++;
        if (chunkIdx === 1) {
          controller.enqueue(new Uint8Array(0));
        } else if (chunkIdx === 2) {
          controller.enqueue(new Uint8Array([42, 43]));
        } else {
          controller.close();
        }
      },
    });
    const paddedPath = await downloadGlinerModelFiles({
      modelId: 'onnx-community/padded-stream',
      cacheDir: dir,
      allowRemoteModels: true,
      fetchImpl: async () => new Response(paddedStream, { status: 200 }),
    });
    expect(existsSync(paddedPath)).toBe(true);
    expect(statSync(paddedPath).size).toBe(2);

    // Non-OK non-redirect response cancels unread body
    let bodyCanceled = false;
    const errStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2, 3]));
      },
      cancel() {
        bodyCanceled = true;
      },
    });
    await expect(
      downloadGlinerModelFiles({
        modelId: 'onnx-community/err-cancel',
        cacheDir: dir,
        allowRemoteModels: true,
        fetchImpl: async () => new Response(errStream, { status: 503 }),
      }),
    ).rejects.toThrow(/HTTP 503/);
    expect(bodyCanceled).toBe(true);
  });

  it('runs inference with the exact 6-tensor ONNX contract using injected dependencies', async () => {
    const tokenizer: GlinerTokenizerLike = {
      sep_token_id: 2,
      encode: (word) => [1, word.length, 2],
    };

    const runSpy = vi.fn(async (feeds: Record<string, GlinerOrtTensorLike>) => {
      expect(Object.keys(feeds).sort()).toEqual([
        'attention_mask',
        'input_ids',
        'span_idx',
        'span_mask',
        'text_lengths',
        'words_mask',
      ]);

      const tensor = (name: string) => feeds[name] as MockOrtTensor;
      expect(tensor('input_ids').type).toBe('int64');
      expect(tensor('input_ids').data).toBeInstanceOf(BigInt64Array);
      expect(tensor('attention_mask').type).toBe('int64');
      expect(tensor('words_mask').type).toBe('int64');
      expect(tensor('text_lengths').dims).toEqual([1, 1]);
      expect(tensor('text_lengths').data).toEqual(BigInt64Array.from([3n]));
      expect(tensor('span_idx').dims).toEqual([1, 3 * 2, 2]);
      expect(tensor('span_mask').type).toBe('bool');
      expect(tensor('span_mask').dims).toEqual([1, 3 * 2]);

      const logits = new Float32Array(3 * 2 * 2).fill(-10);
      // (i=0, j=1, k=0) => "Jan Nowak" as "person"
      logits[(0 * 2 + 1) * 2 + 0] = 4.0;
      return { logits: { data: logits } };
    });

    const session: GlinerOrtSessionLike = { run: runSpy };
    const ort: GlinerOrtLike = {
      Tensor: MockOrtTensor,
      InferenceSession: { create: async () => session },
    };

    const runner = createGlinerRunner({
      modelId: 'mock/gliner',
      labels: ['person', 'city'],
      maxWidth: 2,
      threshold: 0.4,
      tokenizer,
      ort,
      session,
    });

    expect(runner.modelId).toBe('mock/gliner');

    // Empty text short-circuits without invoking session.run
    expect(await runner.run('   ')).toEqual([]);
    expect(runSpy).not.toHaveBeenCalled();

    // Normal inference
    const spans = await runner.run('Jan Nowak Łódź');
    expect(runSpy).toHaveBeenCalledTimes(1);
    expect(spans).toHaveLength(1);
    expect(spans[0]).toMatchObject({
      spanText: 'Jan Nowak',
      start: 0,
      end: 9,
      label: 'person',
    });
    expect(spans[0].score).toBeGreaterThan(0.95);
  });

  it('throws when ONNX session returns no logits tensor', async () => {
    const runner = createGlinerRunner({
      labels: ['person'],
      maxWidth: 2,
      tokenizer: { sep_token_id: 2, encode: () => [1, 5, 2] },
      ort: {
        Tensor: MockOrtTensor,
        InferenceSession: { create: async () => ({ run: async () => ({}) }) },
      },
      session: { run: async () => ({}) },
    });

    await expect(runner.run('Test')).rejects.toThrow(/no logits tensor/);
  });

  it('lazy-loads AutoTokenizer and cached ONNX weights via dynamic imports', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'oscar-gliner-lazy-'));
    tempDirs.push(dir);

    const modelId = 'onnx-community/lazy-gliner';
    const onnxDir = path.join(dir, 'onnx-community', 'lazy-gliner', 'onnx');
    await mkdir(onnxDir, { recursive: true });
    const fp16Path = path.join(onnxDir, 'model_fp16.onnx');
    await writeFile(fp16Path, Buffer.from([0x08, 0x01]));

    const runner = createGlinerRunner({
      modelId,
      cacheDir: dir,
      allowRemoteModels: false,
      labels: ['person'],
      maxWidth: 2,
    });

    await runner.run('Anna');
    await runner.run('Jan');

    expect(mockAutoTokenizerFromPretrained).toHaveBeenCalledTimes(1);
    expect(mockAutoTokenizerFromPretrained).toHaveBeenCalledWith(modelId);
    expect(mockTransformersEnv.cacheDir).toBe(dir);
    expect(mockTransformersEnv.allowRemoteModels).toBe(false);
    expect(mockOrtCreate).toHaveBeenCalledTimes(1);
    expect(mockOrtCreate).toHaveBeenCalledWith(fp16Path);
    expect(mockOrtSessionRun).toHaveBeenCalledTimes(2);
  });
});
