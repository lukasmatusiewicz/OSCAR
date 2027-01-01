import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChunkSearchResult, DocumentChunk } from '@oscar/shared';
import { EMBED_MAX_TEXTS_PER_BATCH, EMBED_MAX_TEXT_LENGTH } from '@oscar/shared';
import * as emb from '../server/src/worker/embeddingPipeline.js';
import { createNerWorkerApp } from '../server/src/worker/nerApp.js';
import { logger } from '../server/src/utils/logger.js';
import * as hybrid from '../client/src/services/HybridSearch.js';
import { inProcessApp } from '../server/tests/helpers/inProcessApp.js';

/**
 * Black-box adversarial holdout for POST /api/embed, embeddingPipeline helpers and HybridSearch.
 * Embedding pipelines are mocked (zero model downloads, zero network). All data is synthetic.
 */

type PipelineOut = unknown;

function buildWorker(pipelineImpl: (texts: string[]) => PipelineOut) {
  const received: string[][] = [];
  const pipeline = vi.fn(async (texts: string[]) => {
    received.push(texts);
    return pipelineImpl(texts);
  });
  const verifyIdToken = vi.fn(async (token: string, _revoked?: boolean) => {
    if (token === 'good-token') return { uid: 'uid-allowed' };
    if (token === 'other-user') return { uid: 'uid-other' };
    throw new Error('auth/id-token-revoked');
  });
  const app = createNerWorkerApp({
    corsOrigin: 'http://localhost:5173',
    allowedUid: 'uid-allowed',
    verifyIdToken,
    rateLimit: { limit: 10_000, windowMs: 60_000 },
    analyzer: {
      analyze: async () => ({ entities: [], modelId: 'stub', durationMs: 0 }),
    } as never,
    embedder: emb.createTextEmbedder({ pipeline: pipeline as never, modelId: 'Test/stub-model' }),
  });
  return { http: inProcessApp(app), received, pipeline, verifyIdToken };
}

const unitRows = (texts: string[], dim = 4) =>
  texts.map((_t, i) => Array.from({ length: dim }, (_v, d) => (d === i % dim ? 1 : 0)));

const authed = { authorization: 'Bearer good-token' };

async function postEmbed(
  h: ReturnType<typeof buildWorker>,
  body: unknown,
  headers: Record<string, string> = authed,
) {
  let req = h.http.post<Record<string, unknown>>('/api/embed');
  for (const [k, v] of Object.entries(headers)) req = req.set(k, v);
  return req.send(body);
}

describe('Adversarial Holdout — POST /api/embed', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    logger.resetLevel();
  });

  describe('1. Auth & revocation', () => {
    it('rejects missing, malformed and revoked credentials with 401 before embedding', async () => {
      const h = buildWorker((t) => unitRows(t));
      const body = { texts: ['hello'], mode: 'query' };
      expect((await postEmbed(h, body, {})).status).toBe(401);
      expect((await postEmbed(h, body, { authorization: 'Basic abc' })).status).toBe(401);
      expect((await postEmbed(h, body, { authorization: 'Bearer ' })).status).toBe(401);
      expect((await postEmbed(h, body, { authorization: 'Bearer revoked-token' })).status).toBe(401);
      expect(h.pipeline).not.toHaveBeenCalled();
    });

    it('verifies tokens with checkRevoked=true', async () => {
      const h = buildWorker((t) => unitRows(t));
      await postEmbed(h, { texts: ['hello'], mode: 'query' });
      expect(h.verifyIdToken).toHaveBeenCalledWith('good-token', true);
    });

    it('rejects an authenticated but non-allowlisted UID with 403', async () => {
      const h = buildWorker((t) => unitRows(t));
      const res = await postEmbed(h, { texts: ['hello'], mode: 'query' }, { authorization: 'Bearer other-user' });
      expect(res.status).toBe(403);
      expect(h.pipeline).not.toHaveBeenCalled();
    });

    it('does not parse or validate the body for unauthenticated callers', async () => {
      const h = buildWorker((t) => unitRows(t));
      const res = await postEmbed(h, { texts: [], mode: 'nope' }, {});
      expect(res.status).toBe(401);
    });
  });

  describe('2. Request validation', () => {
    it.each([
      ['33 texts', { texts: Array.from({ length: EMBED_MAX_TEXTS_PER_BATCH + 1 }, () => 'a'), mode: 'passage' }],
      ['empty array', { texts: [], mode: 'passage' }],
      ['2,001-char text', { texts: ['x'.repeat(EMBED_MAX_TEXT_LENGTH + 1)], mode: 'passage' }],
      ['empty string', { texts: [''], mode: 'passage' }],
      ['non-string entry', { texts: [42], mode: 'passage' }],
      ['texts not an array', { texts: 'hello', mode: 'passage' }],
      ['invalid mode', { texts: ['a'], mode: 'document' }],
      ['missing mode', { texts: ['a'] }],
      ['uppercase mode', { texts: ['a'], mode: 'QUERY' }],
      ['missing texts', { mode: 'query' }],
    ])('rejects %s with 400 and never calls the pipeline', async (_label, body) => {
      const h = buildWorker((t) => unitRows(t));
      const res = await postEmbed(h, body);
      expect(res.status).toBe(400);
      expect(h.pipeline).not.toHaveBeenCalled();
    });

    it('accepts exact boundaries: 32 texts of 2,000 characters', async () => {
      const h = buildWorker((t) => unitRows(t));
      const texts = Array.from({ length: EMBED_MAX_TEXTS_PER_BATCH }, () => 'y'.repeat(EMBED_MAX_TEXT_LENGTH));
      const res = await postEmbed(h, { texts, mode: 'passage' });
      expect(res.status).toBe(200);
      expect((res.body.embeddings as number[][]).length).toBe(EMBED_MAX_TEXTS_PER_BATCH);
      expect(res.body.dimension).toBe(4);
      expect(res.body.modelId).toBe('Test/stub-model');
    });

    it('rejects a body larger than the route JSON limit', async () => {
      const h = buildWorker((t) => unitRows(t));
      const res = await postEmbed(h, { texts: ['a'.repeat(300 * 1024)], mode: 'query' });
      expect([400, 413]).toContain(res.status);
      expect(h.pipeline).not.toHaveBeenCalled();
    });
  });

  describe('3. E5 prefix enforcement', () => {
    it.each([
      ['query', 'query: '],
      ['passage', 'passage: '],
    ])('prefixes every text with "%s" E5 prefix', async (mode, prefix) => {
      const h = buildWorker((t) => unitRows(t));
      const texts = ['first text', 'zweiter Text mit Ümläuten', 'trzeci tekst'];
      const res = await postEmbed(h, { texts, mode });
      expect(res.status).toBe(200);
      expect(h.received).toHaveLength(1);
      expect(h.received[0]).toEqual(texts.map((t) => `${prefix}${t}`));
    });

    it('does not let caller text pre-empt the mode prefix', async () => {
      const h = buildWorker((t) => unitRows(t));
      await postEmbed(h, { texts: ['passage: sneaky'], mode: 'query' });
      expect(h.received[0][0].startsWith('query: ')).toBe(true);
    });
  });

  describe('4. Malformed pipeline output is rejected with 5xx', () => {
    const cases: Array<[string, (t: string[]) => PipelineOut]> = [
      ['NaN value', (t) => t.map(() => [0.1, Number.NaN, 0.3, 0.4])],
      ['Infinity value', (t) => t.map(() => [0.1, Number.POSITIVE_INFINITY, 0.3, 0.4])],
      ['-Infinity value', (t) => t.map(() => [0.1, Number.NEGATIVE_INFINITY, 0.3, 0.4])],
      ['missing row', (t) => unitRows(t).slice(0, Math.max(0, t.length - 1))],
      ['extra row', (t) => unitRows([...t, 'extra'])],
      ['ragged dimensions', (t) => t.map((_x, i) => (i === 0 ? [1, 0, 0, 0] : [1, 0, 0]))],
      ['empty output', () => []],
      ['non-numeric entries', (t) => t.map(() => ['a', 'b', 'c', 'd'])],
      ['zero-length rows', (t) => t.map(() => [])],
      ['null output', () => null],
    ];

    it.each(cases)('rejects %s', async (_label, impl) => {
      const h = buildWorker(impl);
      const res = await postEmbed(h, { texts: ['one', 'two'], mode: 'passage' });
      expect(res.status).toBeGreaterThanOrEqual(500);
      expect(res.status).toBeLessThan(600);
      expect(res.body).not.toHaveProperty('embeddings');
    });

    it('accepts Tensor-like output exposing tolist()', async () => {
      const h = buildWorker((t) => ({ tolist: () => unitRows(t) }));
      const res = await postEmbed(h, { texts: ['one', 'two'], mode: 'passage' });
      expect(res.status).toBe(200);
      expect(res.body.dimension).toBe(4);
    });
  });

  describe('5. Zero raw text / vector logging', () => {
    it('never logs request text or vector values on success or on error', async () => {
      logger.setLevel('debug');
      const sink: string[] = [];
      vi.spyOn(process.stdout, 'write').mockImplementation(((c: unknown) => {
        sink.push(String(c));
        return true;
      }) as typeof process.stdout.write);
      vi.spyOn(process.stderr, 'write').mockImplementation(((c: unknown) => {
        sink.push(String(c));
        return true;
      }) as typeof process.stderr.write);

      const ok = buildWorker((t) => t.map(() => [0.123456789, 0.987654321, 0.55512345, 0.4441234]));
      await postEmbed(ok, { texts: ['Alice Newman marker-ZX81 confidential'], mode: 'passage' });
      const bad = buildWorker((t) => t.map(() => [0.123456789, Number.NaN, 0.55512345, 0.4441234]));
      await postEmbed(bad, { texts: ['Alice Newman marker-ZX81 confidential'], mode: 'passage' });
      await postEmbed(ok, { texts: ['Alice Newman marker-ZX81 confidential'], mode: 'bogus' });
      await postEmbed(ok, { texts: ['Alice Newman marker-ZX81 confidential'], mode: 'query' }, {
        authorization: 'Bearer revoked-token',
      });

      const joined = sink.join('');
      expect(joined.length).toBeGreaterThan(0);
      expect(joined).not.toContain('Alice Newman');
      expect(joined).not.toContain('marker-ZX81');
      expect(joined).not.toContain('0.123456789');
      expect(joined).not.toContain('0.987654321');
      expect(joined).not.toContain('revoked-token');
    });
  });
});

describe('Adversarial Holdout — embeddingPipeline helpers', () => {
  describe('validateEmbedModelId', () => {
    it.each(['Xenova/multilingual-e5-small', 'onnx-community/gliner_multi-v2.1', 'a/b', 'A_b.c-1/d.e_f-2'])(
      'accepts %s',
      (id) => {
        const r = emb.validateEmbedModelId(id);
        expect(`${r.owner}/${r.repo}`).toBe(id);
      },
    );

    it.each([
      '',
      'single',
      '../x',
      'x/..',
      '../..',
      './x',
      'x/.',
      '/etc/passwd',
      'a/b/c',
      'a\\b',
      'a/b c',
      'a/b?x=1',
      'a/b#frag',
      'a//b',
      '%2e%2e/x',
      'a/%2e%2e',
      'own er/repo',
      'https://evil.example/x',
      'a/b\u0000',
      'ａ/ｂ',
    ])('rejects %j', (id) => {
      expect(() => emb.validateEmbedModelId(id)).toThrow();
    });
  });

  describe('isAllowedEmbedDownloadUrl', () => {
    it.each([
      'https://huggingface.co/Xenova/multilingual-e5-small/resolve/main/config.json',
      'https://cdn-lfs.huggingface.co/repos/ab/cd/file',
      'https://cdn-lfs-us-1.huggingface.co/repos/ab/cd/file',
      'https://cdn-lfs.hf.co/repos/ab/cd/file',
      'https://HUGGINGFACE.CO/x/y',
    ])('allows %s', (u) => {
      expect(emb.isAllowedEmbedDownloadUrl(new URL(u))).toBe(true);
    });

    it.each([
      'http://huggingface.co/x/y',
      'https://huggingface.co.evil.example/x',
      'https://evilhuggingface.co/x',
      'https://huggingface.co@evil.example/x',
      'https://evil.example/huggingface.co',
      'https://hf.co.evil.example/x',
      'https://nothf.co/x',
      'https://huggingface.com/x',
      'https://127.0.0.1/x',
      'https://[::1]/x',
      'ftp://huggingface.co/x',
      'file:///etc/passwd',
      'data:text/plain,hello',
    ])('rejects %s', (u) => {
      expect(emb.isAllowedEmbedDownloadUrl(new URL(u))).toBe(false);
    });
  });

  describe('resolveSafeEmbedPath', () => {
    const cache = path.join(os.tmpdir(), 'oscar-eval-embed-cache');
    const model = 'Xenova/multilingual-e5-small';

    it('resolves legitimate relative paths inside cacheDir/owner/repo', () => {
      const p = emb.resolveSafeEmbedPath(cache, model, 'onnx/model_quantized.onnx');
      expect(p.startsWith(path.resolve(cache) + path.sep)).toBe(true);
      expect(p).toContain('Xenova');
      expect(p).toContain('multilingual-e5-small');
    });

    it.each(['../../../outside.txt', '../../../../etc/passwd', 'onnx/../../../../../escape'])(
      'rejects traversal out of cacheDir via %s',
      (rel) => {
        expect(() => emb.resolveSafeEmbedPath(cache, model, rel)).toThrow();
      },
    );

    it('rejects absolute relative-path overrides', () => {
      const abs = path.resolve(os.tmpdir(), 'elsewhere', 'x.bin');
      expect(() => emb.resolveSafeEmbedPath(cache, model, abs)).toThrow();
    });

    it('rejects escaping the model directory into a sibling model directory', () => {
      expect(() => emb.resolveSafeEmbedPath(cache, model, '../other-repo/model.onnx')).toThrow();
      expect(() => emb.resolveSafeEmbedPath(cache, model, '../../other-owner/x/model.onnx')).toThrow();
    });

    it('rejects invalid model ids before touching paths', () => {
      expect(() => emb.resolveSafeEmbedPath(cache, '../evil', 'config.json')).toThrow();
    });
  });
});

const mkChunk = (id: string, text: string, docId = 'doc-1'): DocumentChunk =>
  ({ id, docId, documentTitle: 'Synthetic Doc', paragraphIndex: 0, text }) as DocumentChunk;

const mkResult = (id: string, extra: Partial<ChunkSearchResult> = {}, docId = 'doc-1'): ChunkSearchResult => ({
  chunk: mkChunk(id, `text ${id}`, docId),
  score: 1,
  snippet: `snippet ${id}`,
  matchedTerms: [],
  ...extra,
});

describe('Adversarial Holdout — HybridSearch', () => {
  describe('cosineSimilarity', () => {
    it('is 1 for parallel, 0 for orthogonal and -1 for opposite vectors, scale-invariant', () => {
      expect(hybrid.cosineSimilarity([1, 2, 3], [2, 4, 6])).toBeCloseTo(1, 10);
      expect(hybrid.cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0, 10);
      expect(hybrid.cosineSimilarity([1, 0], [-1, 0])).toBeCloseTo(-1, 10);
      expect(hybrid.cosineSimilarity([3, 4], [300, 400])).toBeCloseTo(1, 10);
    });

    it.each([
      ['zero vector', [0, 0, 0], [1, 2, 3]],
      ['both zero', [0, 0], [0, 0]],
      ['NaN in a', [1, Number.NaN, 0], [1, 1, 1]],
      ['NaN in b', [1, 1, 1], [1, Number.NaN, 0]],
      ['Infinity', [1, Number.POSITIVE_INFINITY], [1, 1]],
      ['mismatched dimensions', [1, 2, 3], [1, 2]],
      ['empty a', [], [1]],
      ['empty both', [], []],
    ])('returns a finite 0 for %s', (_l, a, b) => {
      const v = hybrid.cosineSimilarity(a, b);
      expect(Number.isFinite(v)).toBe(true);
      expect(v).toBe(0);
    });
  });

  describe('rankChunksBySemanticSimilarity', () => {
    const q = [1, 0];
    const floor = hybrid.MIN_SEMANTIC_SIMILARITY;
    const atCos = (c: number) => [c, Math.sqrt(1 - c * c)];

    it('exposes a conservative positive similarity floor', () => {
      expect(typeof floor).toBe('number');
      expect(floor).toBeGreaterThan(0);
      expect(floor).toBeLessThan(0.6);
    });

    it('returns [] on any dimension mismatch between query and embeddings', () => {
      const chunks = [mkChunk('a', 'x'), mkChunk('b', 'y')];
      expect(hybrid.rankChunksBySemanticSimilarity(chunks, [[1, 0], [1, 0, 0]], q)).toEqual([]);
      expect(hybrid.rankChunksBySemanticSimilarity(chunks, [[1, 0, 0], [1, 0, 0]], q)).toEqual([]);
    });

    it('returns [] on invalid inputs', () => {
      const chunks = [mkChunk('a', 'x')];
      expect(hybrid.rankChunksBySemanticSimilarity([], [], q)).toEqual([]);
      expect(hybrid.rankChunksBySemanticSimilarity(chunks, [], q)).toEqual([]);
      expect(hybrid.rankChunksBySemanticSimilarity(chunks, [[1, 0]], [])).toEqual([]);
      expect(hybrid.rankChunksBySemanticSimilarity(chunks, [[1, 0]], q, { limit: 0 })).toEqual([]);
    });

    it('drops score <= 0, NaN, zero-norm and below-floor chunks and keeps the rest sorted', () => {
      const chunks = ['hi', 'zero', 'neg', 'orth', 'nan', 'below', 'above', 'mid'].map((id) => mkChunk(id, id));
      const embeddings = [
        [1, 0],
        [0, 0],
        [-1, 0],
        [0, 1],
        [Number.NaN, 0],
        atCos(Math.max(0.001, floor - 0.02)),
        atCos(Math.min(0.999, floor + 0.05)),
        atCos(0.6),
      ];
      const res = hybrid.rankChunksBySemanticSimilarity(chunks, embeddings, q);
      expect(res.map((r) => r.chunk.id)).toEqual(['hi', 'mid', 'above']);
      expect(res.every((r) => Number.isFinite(r.score) && r.score >= floor)).toBe(true);
      for (let i = 1; i < res.length; i++) {
        expect(res[i - 1].score).toBeGreaterThanOrEqual(res[i].score);
      }
    });

    it('breaks score ties deterministically by chunk id regardless of input order', () => {
      const a = mkChunk('aaa', 'x');
      const b = mkChunk('bbb', 'y');
      const c = mkChunk('ccc', 'z');
      const fwd = hybrid.rankChunksBySemanticSimilarity([c, a, b], [[1, 0], [1, 0], [1, 0]], q);
      const rev = hybrid.rankChunksBySemanticSimilarity([b, c, a], [[1, 0], [1, 0], [1, 0]], q);
      expect(fwd.map((r) => r.chunk.id)).toEqual(['aaa', 'bbb', 'ccc']);
      expect(rev.map((r) => r.chunk.id)).toEqual(['aaa', 'bbb', 'ccc']);
    });

    it('honors docId filter and limit', () => {
      const chunks = [mkChunk('a', 'x', 'd1'), mkChunk('b', 'y', 'd2'), mkChunk('c', 'z', 'd1')];
      const emb3 = [[1, 0], [1, 0], [1, 0]];
      const onlyD1 = hybrid.rankChunksBySemanticSimilarity(chunks, emb3, q, { docId: 'd1' });
      expect(onlyD1.map((r) => r.chunk.id)).toEqual(['a', 'c']);
      expect(hybrid.rankChunksBySemanticSimilarity(chunks, emb3, q, { limit: 1 })).toHaveLength(1);
    });
  });

  describe('reciprocalRankFusion', () => {
    it('returns [] for empty inputs and non-positive limits', () => {
      expect(hybrid.reciprocalRankFusion([], [])).toEqual([]);
      expect(hybrid.reciprocalRankFusion([mkResult('a')], [mkResult('b')], { limit: 0 })).toEqual([]);
    });

    it('preserves the order of a single non-empty list', () => {
      const list = [mkResult('z'), mkResult('m'), mkResult('a')];
      expect(hybrid.reciprocalRankFusion(list, []).map((r) => r.chunk.id)).toEqual(['z', 'm', 'a']);
      expect(hybrid.reciprocalRankFusion([], list).map((r) => r.chunk.id)).toEqual(['z', 'm', 'a']);
    });

    it('breaks exact ties by chunk id for disjoint lists, independent of list order', () => {
      const bm25 = [mkResult('b'), mkResult('c')];
      const sem = [mkResult('a'), mkResult('d')];
      const one = hybrid.reciprocalRankFusion(bm25, sem).map((r) => r.chunk.id);
      const two = hybrid.reciprocalRankFusion(sem, bm25).map((r) => r.chunk.id);
      expect(one).toEqual(['a', 'b', 'c', 'd']);
      expect(two).toEqual(['a', 'b', 'c', 'd']);
    });

    it('ranks items present in both lists above single-list items and sums contributions', () => {
      const res = hybrid.reciprocalRankFusion([mkResult('x'), mkResult('y')], [mkResult('x'), mkResult('z')], { k: 60 });
      expect(res[0].chunk.id).toBe('x');
      expect(res[0].score).toBeCloseTo(2 / 61, 10);
      expect(res.map((r) => r.chunk.id).sort()).toEqual(['x', 'y', 'z']);
    });

    it('honors custom k and the result limit; scores are finite', () => {
      const res = hybrid.reciprocalRankFusion([mkResult('a'), mkResult('b'), mkResult('c')], [], { k: 1, limit: 2 });
      expect(res).toHaveLength(2);
      expect(res[0].score).toBeCloseTo(1 / 2, 10);
      expect(res.every((r) => Number.isFinite(r.score))).toBe(true);
    });

    it('emits each chunk id at most once when a list repeats an id', () => {
      const res = hybrid.reciprocalRankFusion(
        [mkResult('a'), mkResult('a'), mkResult('b')],
        [mkResult('a')],
      );
      const ids = res.map((r) => r.chunk.id);
      expect(new Set(ids).size).toBe(ids.length);
      expect(ids).toEqual(expect.arrayContaining(['a', 'b']));
    });

    it('preserves BM25 snippet and matched terms for overlapping items', () => {
      const bm25 = [mkResult('a', { snippet: 'bm25 snippet', matchedTerms: ['term'] })];
      const sem = [mkResult('a', { snippet: 'semantic snippet', matchedTerms: [] })];
      const [only] = hybrid.reciprocalRankFusion(bm25, sem);
      expect(only.snippet).toBe('bm25 snippet');
      expect(only.matchedTerms).toEqual(['term']);
    });
  });

  describe('searchChunksHybrid', () => {
    const chunks = [
      mkChunk('c1', 'The quarterly invoice payment is due next week.'),
      mkChunk('c2', 'Warehouse opening hours are posted near the east dock.'),
      mkChunk('c3', 'Employee onboarding checklist and badge pickup.'),
    ];

    it('never injects semantically unrelated chunks when every cosine is below the floor', () => {
      const embeddings = [[0, 1], [0, 1], [0, 1]];
      const res = hybrid.searchChunksHybrid(chunks, embeddings, 'zzzzqqqq', [1, 0]);
      expect(res).toEqual([]);
    });

    it('falls back to BM25-only ordering when query and document dimensions mismatch', () => {
      const embeddings = [[1, 0, 0], [1, 0, 0], [1, 0, 0]];
      const res = hybrid.searchChunksHybrid(chunks, embeddings, 'invoice payment', [1, 0]);
      expect(res.map((r) => r.chunk.id)).toEqual(['c1']);
    });

    it('fuses lexical and semantic matches and respects limit', () => {
      const embeddings = [[0, 1], [1, 0], [0, 1]];
      const res = hybrid.searchChunksHybrid(chunks, embeddings, 'invoice', [1, 0], { limit: 2 });
      const ids = res.map((r) => r.chunk.id);
      expect(ids).toHaveLength(2);
      expect(ids).toEqual(expect.arrayContaining(['c1', 'c2']));
    });

    it('is deterministic across repeated calls', () => {
      const embeddings = [[0.9, 0.1], [0.8, 0.2], [0.1, 0.9]];
      const a = hybrid.searchChunksHybrid(chunks, embeddings, 'dock', [1, 0]);
      const b = hybrid.searchChunksHybrid(chunks, embeddings, 'dock', [1, 0]);
      expect(a).toEqual(b);
    });

    it('returns [] when limit is non-positive', () => {
      expect(hybrid.searchChunksHybrid(chunks, [[1, 0], [1, 0], [1, 0]], 'invoice', [1, 0], { limit: 0 })).toEqual([]);
    });
  });
});
