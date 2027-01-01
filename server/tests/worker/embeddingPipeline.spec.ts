import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDefaultEmbeddingPipeline,
  createTextEmbedder,
  DEFAULT_EMBED_DTYPE,
  DEFAULT_EMBED_MODEL_ID,
  EMBED_MAX_REDIRECTS,
  EMBED_MODEL_CANDIDATES,
  EMBED_REQUIRED_FILES,
  formatE5Input,
  isAllowedEmbedDownloadUrl,
  isEmbedderOfflineReady,
  MAX_EMBED_MODEL_BYTES,
  normalizeEmbeddingOutputs,
  resolveEmbedDtype,
  resolveSafeEmbedPath,
  SAFE_EMBED_MODEL_ID_REGEX,
  validateEmbedModelId,
} from '../../src/worker/embeddingPipeline.js';

const mockExtractor = vi.fn(
  async (texts: string[], _opts?: { pooling: 'mean'; normalize: true }) => ({
    tolist: () => texts.map((_, idx) => [idx + 0.1, 0.2, 0.3]),
  }),
);
const mockPipeline = vi.fn(async (_task: string, _modelId: string, _opts?: Record<string, unknown>) => mockExtractor);
const mockEnv: { cacheDir: string | null; allowRemoteModels: boolean } = {
  cacheDir: null,
  allowRemoteModels: true,
};

vi.mock('@huggingface/transformers', () => ({
  env: mockEnv,
  pipeline: (task: string, modelId: string, opts?: Record<string, unknown>) =>
    mockPipeline(task, modelId, opts),
}));

describe('formatE5Input', () => {
  it('prepends E5 query and passage prefixes accurately', () => {
    expect(formatE5Input('find invoice', 'query')).toBe('query: find invoice');
    expect(formatE5Input('AES-256-GCM encryption', 'passage')).toBe(
      'passage: AES-256-GCM encryption',
    );
  });
});

describe('normalizeEmbeddingOutputs', () => {
  it('normalizes Tensor-like .tolist(), nested number[][], and flat number[] outputs', () => {
    expect(
      normalizeEmbeddingOutputs(
        {
          tolist: () => [
            [0.1, 0.2],
            [0.3, 0.4],
          ],
        },
        2,
      ),
    ).toEqual({
      embeddings: [
        [0.1, 0.2],
        [0.3, 0.4],
      ],
      dimension: 2,
    });

    expect(
      normalizeEmbeddingOutputs(
        [
          [1, 2, 3],
          [4, 5, 6],
        ],
        2,
      ),
    ).toEqual({
      embeddings: [
        [1, 2, 3],
        [4, 5, 6],
      ],
      dimension: 3,
    });

    expect(normalizeEmbeddingOutputs([0.5, -0.5, 0.25], 1)).toEqual({
      embeddings: [[0.5, -0.5, 0.25]],
      dimension: 3,
    });
  });

  it('rejects empty, malformed, mismatched, zero-dimension, and non-finite outputs', () => {
    expect(() => normalizeEmbeddingOutputs([], 1)).toThrow(/empty or invalid/i);
    expect(() => normalizeEmbeddingOutputs('invalid', 1)).toThrow(/empty or invalid/i);
    expect(() => normalizeEmbeddingOutputs([[0.1, 0.2]], 0)).toThrow(/positive integer/i);
    expect(() => normalizeEmbeddingOutputs([0.1, 0.2], 2)).toThrow(/row count mismatch/i);
    expect(() => normalizeEmbeddingOutputs([[0.1, 0.2]], 2)).toThrow(/row count mismatch/i);
    expect(() => normalizeEmbeddingOutputs([[0.1, Number.NaN]], 1)).toThrow(/non-finite/i);
    expect(() => normalizeEmbeddingOutputs([0.1, Number.POSITIVE_INFINITY], 1)).toThrow(
      /non-finite/i,
    );
    expect(() => normalizeEmbeddingOutputs([[]], 1)).toThrow(/dimension must be positive/i);
    expect(() =>
      normalizeEmbeddingOutputs(
        [
          [0.1, 0.2],
          [0.3, 0.4, 0.5],
        ],
        2,
      ),
    ).toThrow(/dimension mismatch/i);
    expect(() => normalizeEmbeddingOutputs([0.1, [0.2]], 1)).toThrow(/malformed/i);
  });
});

describe('createDefaultEmbeddingPipeline & createTextEmbedder', () => {
  const originalEmbedModelId = process.env.EMBED_MODEL_ID;
  const originalNerCacheDir = process.env.NER_CACHE_DIR;
  const originalNerAllowRemote = process.env.NER_ALLOW_REMOTE_MODELS;

  beforeEach(() => {
    delete process.env.EMBED_MODEL_ID;
    delete process.env.NER_CACHE_DIR;
    delete process.env.NER_ALLOW_REMOTE_MODELS;
    mockEnv.cacheDir = null;
    mockEnv.allowRemoteModels = true;
    mockPipeline.mockClear();
    mockExtractor.mockClear();
  });

  afterEach(() => {
    if (originalEmbedModelId === undefined) delete process.env.EMBED_MODEL_ID;
    else process.env.EMBED_MODEL_ID = originalEmbedModelId;
    if (originalNerCacheDir === undefined) delete process.env.NER_CACHE_DIR;
    else process.env.NER_CACHE_DIR = originalNerCacheDir;
    if (originalNerAllowRemote === undefined) delete process.env.NER_ALLOW_REMOTE_MODELS;
    else process.env.NER_ALLOW_REMOTE_MODELS = originalNerAllowRemote;
  });

  it('lazy-loads feature-extraction pipeline once, reuses NER_CACHE_DIR & NER_ALLOW_REMOTE_MODELS, and calls with mean pooling + normalize', async () => {
    process.env.NER_CACHE_DIR = '/var/cache/oscar-models';
    delete process.env.NER_ALLOW_REMOTE_MODELS;

    const embedder = createTextEmbedder();
    expect(embedder.modelId).toBe(DEFAULT_EMBED_MODEL_ID);
    expect(mockPipeline).not.toHaveBeenCalled();

    const first = await embedder.embed(['hello'], 'query');
    const second = await embedder.embed(['doc one', 'doc two'], 'passage');

    expect(mockPipeline).toHaveBeenCalledTimes(1);
    expect(mockPipeline).toHaveBeenCalledWith('feature-extraction', DEFAULT_EMBED_MODEL_ID, {
      cache_dir: '/var/cache/oscar-models',
      dtype: DEFAULT_EMBED_DTYPE,
      local_files_only: true,
    });
    expect(mockEnv.cacheDir).toBe('/var/cache/oscar-models');
    expect(mockEnv.allowRemoteModels).toBe(false);

    expect(mockExtractor).toHaveBeenNthCalledWith(1, ['query: hello'], {
      pooling: 'mean',
      normalize: true,
    });
    expect(mockExtractor).toHaveBeenNthCalledWith(2, ['passage: doc one', 'passage: doc two'], {
      pooling: 'mean',
      normalize: true,
    });

    expect(first.dimension).toBe(3);
    expect(first.embeddings).toHaveLength(1);
    expect(second.embeddings).toHaveLength(2);
    expect(typeof first.durationMs).toBe('number');
  });

  it('respects EMBED_MODEL_ID and NER_ALLOW_REMOTE_MODELS=true', async () => {
    process.env.EMBED_MODEL_ID = 'custom/e5-model';
    process.env.NER_ALLOW_REMOTE_MODELS = 'true';

    const pipelineFn = createDefaultEmbeddingPipeline({});
    await pipelineFn(['query: test'], { pooling: 'mean', normalize: true });

    expect(mockPipeline).toHaveBeenCalledWith('feature-extraction', 'custom/e5-model', {
      dtype: DEFAULT_EMBED_DTYPE,
      local_files_only: false,
    });
    expect(mockEnv.allowRemoteModels).toBe(true);
  });

  it('clears cached initialization promise when pipeline load fails so next call can retry', async () => {
    mockPipeline.mockRejectedValueOnce(new Error('cold start load failure'));

    const pipelineFn = createDefaultEmbeddingPipeline({ modelId: 'retry/model' });
    await expect(
      pipelineFn(['query: first'], { pooling: 'mean', normalize: true }),
    ).rejects.toThrow('cold start load failure');

    const result = await pipelineFn(['query: second'], { pooling: 'mean', normalize: true });
    expect(result).toBeDefined();
    expect(mockPipeline).toHaveBeenCalledTimes(2);
  });

  it('supports injectable pipeline and pipelineFactory for DI testing', async () => {
    const pipelineSpy = vi.fn(async (texts: string[]) => texts.map(() => [0.2, 0.8]));
    const embedder = createTextEmbedder({
      modelId: 'di/model',
      pipeline: pipelineSpy,
    });

    const response = await embedder.embed(['alpha', 'beta'], 'passage');
    expect(pipelineSpy).toHaveBeenCalledWith(['passage: alpha', 'passage: beta'], {
      pooling: 'mean',
      normalize: true,
    });
    expect(response).toEqual({
      embeddings: [
        [0.2, 0.8],
        [0.2, 0.8],
      ],
      modelId: 'di/model',
      dimension: 2,
      durationMs: expect.any(Number),
    });

    const factory = vi.fn(() => async () => [0.6, 0.8]);
    const factoryEmbedder = createTextEmbedder({
      modelId: 'factory/model',
      cacheDir: '/tmp/embed-cache',
      allowRemoteModels: false,
      pipelineFactory: factory,
    });
    expect(factory).toHaveBeenCalledWith({
      modelId: 'factory/model',
      cacheDir: '/tmp/embed-cache',
      allowRemoteModels: false,
    });
    const factoryRes = await factoryEmbedder.embed(['single'], 'query');
    expect(factoryRes.embeddings).toEqual([[0.6, 0.8]]);
    expect(factoryRes.dimension).toBe(2);
  });
});

describe('H3 embedding model safety & offline readiness helpers', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it('exports model limits, regex, and required files constants', () => {
    expect(MAX_EMBED_MODEL_BYTES).toBe(512 * 1024 * 1024);
    expect(EMBED_MAX_REDIRECTS).toBe(5);
    expect(SAFE_EMBED_MODEL_ID_REGEX.test(DEFAULT_EMBED_MODEL_ID)).toBe(true);
    expect(EMBED_REQUIRED_FILES).toContain('config.json');
    expect(EMBED_REQUIRED_FILES).toContain('tokenizer.json');
    expect(EMBED_MODEL_CANDIDATES).toContain('onnx/model_quantized.onnx');
  });

  it('validates model IDs and rejects traversal or malformed IDs fail-fast', () => {
    expect(validateEmbedModelId('Xenova/multilingual-e5-small')).toEqual({
      owner: 'Xenova',
      repo: 'multilingual-e5-small',
    });
    expect(() => validateEmbedModelId('../evil')).toThrow(/Invalid embedding modelId/i);
    expect(() => validateEmbedModelId('owner/..')).toThrow(/path traversal/i);
    expect(() => validateEmbedModelId('./repo')).toThrow(/path traversal/i);
    expect(() => validateEmbedModelId('no-slash')).toThrow(/Invalid embedding modelId/i);
    expect(() => createDefaultEmbeddingPipeline({ modelId: '../traversal' })).toThrow(
      /Invalid embedding modelId/i,
    );
    expect(() => createTextEmbedder({ modelId: 'owner/..' })).toThrow(/path traversal/i);
  });

  it('enforces HTTPS-only Hugging Face allowlist for download URLs', () => {
    expect(isAllowedEmbedDownloadUrl(new URL('https://huggingface.co/Xenova/m/resolve/main/a'))).toBe(true);
    expect(isAllowedEmbedDownloadUrl(new URL('https://cdn-lfs-us-1.huggingface.co/x'))).toBe(true);
    expect(isAllowedEmbedDownloadUrl(new URL('https://cas-bridge.xethub.hf.co/y'))).toBe(true);
    expect(isAllowedEmbedDownloadUrl(new URL('http://huggingface.co/insecure'))).toBe(false);
    expect(isAllowedEmbedDownloadUrl(new URL('https://evil.example.com/model.onnx'))).toBe(false);
  });

  it('prevents cache path escape in resolveSafeEmbedPath', () => {
    const cacheDir = mkdtempSync(path.join(tmpdir(), 'oscar-embed-test-'));
    tempDirs.push(cacheDir);

    const safePath = resolveSafeEmbedPath(
      cacheDir,
      'Xenova/multilingual-e5-small',
      'onnx/model_quantized.onnx',
    );
    expect(safePath.startsWith(path.resolve(cacheDir) + path.sep)).toBe(true);
    expect(() =>
      resolveSafeEmbedPath(cacheDir, 'Xenova/multilingual-e5-small', '../../../etc/passwd'),
    ).toThrow(/escapes the configured cache directory/i);
  });

  it('prevents sibling model directory traversal in resolveSafeEmbedPath', () => {
    const cacheDir = mkdtempSync(path.join(tmpdir(), 'oscar-embed-model-dir-'));
    tempDirs.push(cacheDir);

    const modelDir = path.resolve(cacheDir, 'Xenova', 'multilingual-e5-small');
    const safePath = resolveSafeEmbedPath(
      cacheDir,
      'Xenova/multilingual-e5-small',
      'onnx/model_quantized.onnx',
    );
    expect(safePath.startsWith(modelDir + path.sep)).toBe(true);
    expect(() =>
      resolveSafeEmbedPath(cacheDir, 'Xenova/multilingual-e5-small', '../other-repo/model.onnx'),
    ).toThrow(/escapes the configured model directory/i);
  });

  it('reports offline readiness accurately and rejects missing files or symlinks', () => {
    expect(isEmbedderOfflineReady({ cacheDir: '', modelId: DEFAULT_EMBED_MODEL_ID })).toBe(false);
    expect(
      isEmbedderOfflineReady({ cacheDir: '/tmp/nonexistent-oscar-dir', modelId: '../bad' }),
    ).toBe(false);

    const cacheDir = mkdtempSync(path.join(tmpdir(), 'oscar-embed-ready-'));
    tempDirs.push(cacheDir);
    const modelDir = path.join(cacheDir, 'Xenova', 'multilingual-e5-small');
    const onnxDir = path.join(modelDir, 'onnx');
    mkdirSync(onnxDir, { recursive: true });

    writeFileSync(path.join(modelDir, 'config.json'), '{}');
    expect(isEmbedderOfflineReady({ cacheDir, modelId: DEFAULT_EMBED_MODEL_ID })).toBe(false);

    writeFileSync(path.join(modelDir, 'tokenizer.json'), '{}');
    expect(isEmbedderOfflineReady({ cacheDir, modelId: DEFAULT_EMBED_MODEL_ID })).toBe(false);

    const realTarget = path.join(cacheDir, 'real.onnx');
    writeFileSync(realTarget, 'weights');
    const onnxPath = path.join(onnxDir, 'model_quantized.onnx');

    try {
      symlinkSync(realTarget, onnxPath);
      expect(isEmbedderOfflineReady({ cacheDir, modelId: DEFAULT_EMBED_MODEL_ID })).toBe(false);
      rmSync(onnxPath);
    } catch {
      // Symlink creation may require elevated privileges on some Windows hosts.
    }

    writeFileSync(onnxPath, 'weights');
    expect(isEmbedderOfflineReady({ cacheDir, modelId: DEFAULT_EMBED_MODEL_ID })).toBe(true);
  });

  it('resolves dtype to q8 by default/when quantized model exists and fp32 when only model.onnx is cached', async () => {
    expect(DEFAULT_EMBED_DTYPE).toBe('q8');
    expect(resolveEmbedDtype()).toBe('q8');
    expect(resolveEmbedDtype('/tmp/nonexistent-oscar-dir', '../bad')).toBe('q8');

    const cacheDir = mkdtempSync(path.join(tmpdir(), 'oscar-embed-dtype-'));
    tempDirs.push(cacheDir);
    const onnxDir = path.join(cacheDir, 'Xenova', 'multilingual-e5-small', 'onnx');
    mkdirSync(onnxDir, { recursive: true });

    // Empty cache falls back to q8
    expect(resolveEmbedDtype(cacheDir, DEFAULT_EMBED_MODEL_ID)).toBe('q8');

    // Only unquantized model.onnx present -> fp32
    const fp32Path = path.join(onnxDir, 'model.onnx');
    writeFileSync(fp32Path, 'fp32-weights');
    expect(resolveEmbedDtype(cacheDir, DEFAULT_EMBED_MODEL_ID)).toBe('fp32');

    mockPipeline.mockClear();
    const pipelineFn = createDefaultEmbeddingPipeline({
      cacheDir,
      modelId: DEFAULT_EMBED_MODEL_ID,
      allowRemoteModels: false,
    });
    await pipelineFn(['query: test'], { pooling: 'mean', normalize: true });
    expect(mockPipeline).toHaveBeenCalledWith('feature-extraction', DEFAULT_EMBED_MODEL_ID, {
      cache_dir: cacheDir,
      dtype: 'fp32',
      local_files_only: true,
    });

    // When both exist, quantized takes precedence -> q8
    const q8Path = path.join(onnxDir, 'model_quantized.onnx');
    writeFileSync(q8Path, 'q8-weights');
    expect(resolveEmbedDtype(cacheDir, DEFAULT_EMBED_MODEL_ID)).toBe('q8');
  });
});
