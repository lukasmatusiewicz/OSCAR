import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDefaultEmbeddingPipeline,
  createTextEmbedder,
  DEFAULT_EMBED_MODEL_ID,
  formatE5Input,
  normalizeEmbeddingOutputs,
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
