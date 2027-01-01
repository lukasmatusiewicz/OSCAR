import { describe, it, expect } from 'vitest';
import type { ChunkSearchResult, DocumentChunk } from '@oscar/shared';
import {
  MIN_SEMANTIC_SIMILARITY,
  RRF_DEFAULT_K,
  cosineSimilarity,
  rankChunksBySemanticSimilarity,
  reciprocalRankFusion,
  searchChunksHybrid,
} from '../../src/services/HybridSearch';

const DOC_A = 'doc_aaaaaaaaaaaaaaaa';
const DOC_B = 'doc_bbbbbbbbbbbbbbbb';

function makeChunk(id: string, docId: string, text: string, paragraphIndex = 0): DocumentChunk {
  return {
    id,
    docId,
    documentTitle: docId === DOC_A ? 'Doc A' : 'Doc B',
    paragraphIndex,
    text,
  };
}

describe('HybridSearch', () => {
  describe('cosineSimilarity', () => {
    it('returns 1 for identical vectors, 0 for orthogonal, -1 for opposite', () => {
      expect(cosineSimilarity([1, 2, 3], [1, 2, 3])).toBeCloseTo(1, 6);
      expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0, 6);
      expect(cosineSimilarity([1, 2], [-1, -2])).toBeCloseTo(-1, 6);
    });

    it('returns 0 for empty, length mismatch, zero-norm, or non-finite inputs', () => {
      expect(cosineSimilarity([], [])).toBe(0);
      expect(cosineSimilarity([1, 2], [1, 2, 3])).toBe(0);
      expect(cosineSimilarity([0, 0], [1, 2])).toBe(0);
      expect(cosineSimilarity([1, 2], [0, 0])).toBe(0);
      expect(cosineSimilarity([Number.NaN, 1], [1, 1])).toBe(0);
      expect(cosineSimilarity([Number.POSITIVE_INFINITY, 1], [1, 1])).toBe(0);
    });
  });

  describe('rankChunksBySemanticSimilarity', () => {
    it('filters by docId, drops negative scores, limits results, and tie-breaks by chunk.id', () => {
      const chunks = [
        makeChunk(`${DOC_A}:p2`, DOC_A, 'Second chunk with exact tie score'),
        makeChunk(`${DOC_A}:p1`, DOC_A, 'First chunk with exact tie score'),
        makeChunk(`${DOC_B}:p0`, DOC_B, 'Other doc highest vector'),
        makeChunk(`${DOC_A}:p3`, DOC_A, 'Opposite vector chunk'),
      ];
      const embeddings = [
        [1, 0], // tie with p1
        [1, 0], // tie with p2
        [1, 0], // doc B
        [-1, 0], // negative -> dropped
      ];

      const scoped = rankChunksBySemanticSimilarity(chunks, embeddings, [1, 0], {
        docId: DOC_A,
        limit: 2,
      });

      expect(scoped).toHaveLength(2);
      expect(scoped[0].chunk.id).toBe(`${DOC_A}:p1`);
      expect(scoped[1].chunk.id).toBe(`${DOC_A}:p2`);
      expect(scoped[0].score).toBeCloseTo(1, 6);

      const all = rankChunksBySemanticSimilarity(chunks, embeddings, [1, 0], { limit: 10 });
      expect(all.find((r) => r.chunk.id === `${DOC_A}:p3`)).toBeUndefined();
      expect(all).toHaveLength(3);
    });

    it('drops zero and negative cosine scores instead of emitting zero-score entries', () => {
      const chunks = [
        makeChunk(`${DOC_A}:zero`, DOC_A, 'Orthogonal vector chunk'),
        makeChunk(`${DOC_A}:neg`, DOC_A, 'Opposite vector chunk'),
        makeChunk(`${DOC_A}:pos`, DOC_A, 'Matching vector chunk'),
      ];
      const embeddings = [
        [0, 1],
        [-1, 0],
        [0.9, 0.1],
      ];

      const results = rankChunksBySemanticSimilarity(chunks, embeddings, [1, 0], { limit: 10 });
      expect(results.map((r) => r.chunk.id)).toEqual([`${DOC_A}:pos`]);
      expect(results[0].score).toBeGreaterThanOrEqual(MIN_SEMANTIC_SIMILARITY);
    });

    it('returns empty array when any chunk embedding dimension mismatches queryEmbedding', () => {
      const chunks = [
        makeChunk(`${DOC_A}:ok`, DOC_A, 'Valid 2D vector'),
        makeChunk(`${DOC_A}:bad`, DOC_A, 'Mismatched 3D vector'),
      ];
      const embeddings = [
        [1, 0],
        [1, 0, 0],
      ];

      expect(rankChunksBySemanticSimilarity(chunks, embeddings, [1, 0])).toEqual([]);
      expect(rankChunksBySemanticSimilarity(chunks, embeddings, [1, 0], { docId: DOC_A })).toEqual(
        [],
      );
    });

    it('drops low-similarity chunks below MIN_SEMANTIC_SIMILARITY and preserves/ranks matches at or above the floor', () => {
      const belowCosine = MIN_SEMANTIC_SIMILARITY - 0.05;
      const belowSin = Math.sqrt(1 - belowCosine * belowCosine);
      const exactSin = Math.sqrt(1 - MIN_SEMANTIC_SIMILARITY * MIN_SEMANTIC_SIMILARITY);
      const highCosine = 0.85;
      const highSin = Math.sqrt(1 - highCosine * highCosine);

      const chunks = [
        makeChunk(`${DOC_A}:below`, DOC_A, 'Below floor similarity'),
        makeChunk(`${DOC_A}:exact`, DOC_A, 'At floor similarity'),
        makeChunk(`${DOC_A}:high`, DOC_A, 'High similarity'),
      ];
      const embeddings = [
        [belowCosine, belowSin],
        [MIN_SEMANTIC_SIMILARITY, exactSin],
        [highCosine, highSin],
      ];

      const results = rankChunksBySemanticSimilarity(chunks, embeddings, [1, 0], { limit: 10 });
      expect(results.map((r) => r.chunk.id)).toEqual([`${DOC_A}:high`, `${DOC_A}:exact`]);
      expect(results[0].score).toBeCloseTo(highCosine, 6);
      expect(results[1].score).toBeCloseTo(MIN_SEMANTIC_SIMILARITY, 6);
    });

    it('returns empty array when all chunks fall below MIN_SEMANTIC_SIMILARITY', () => {
      const belowCosine = MIN_SEMANTIC_SIMILARITY - 0.05;
      const belowSin = Math.sqrt(1 - belowCosine * belowCosine);
      const chunks = [
        makeChunk(`${DOC_A}:c1`, DOC_A, 'Orthogonal chunk'),
        makeChunk(`${DOC_A}:c2`, DOC_A, 'Weak similarity chunk'),
        makeChunk(`${DOC_A}:c3`, DOC_A, 'Negative similarity chunk'),
      ];
      const embeddings = [
        [0, 1],
        [belowCosine, belowSin],
        [-0.5, 0.5],
      ];

      expect(rankChunksBySemanticSimilarity(chunks, embeddings, [1, 0])).toEqual([]);
    });

    it('returns empty array on mismatched lengths, empty query, or limit <= 0', () => {
      const chunks = [makeChunk(`${DOC_A}:p0`, DOC_A, 'Hello world')];
      expect(rankChunksBySemanticSimilarity(chunks, [], [1, 0])).toEqual([]);
      expect(rankChunksBySemanticSimilarity(chunks, [[1, 0]], [])).toEqual([]);
      expect(rankChunksBySemanticSimilarity(chunks, [[1, 0]], [1, 0], { limit: 0 })).toEqual([]);
    });
  });

  describe('reciprocalRankFusion', () => {
    it('boosts overlapping items, handles single-list items, preserves BM25 snippet, and supports custom k', () => {
      const c1 = makeChunk(`${DOC_A}:c1`, DOC_A, 'Shared chunk text');
      const c2 = makeChunk(`${DOC_A}:c2`, DOC_A, 'BM25 only chunk');
      const c3 = makeChunk(`${DOC_A}:c3`, DOC_A, 'Semantic only chunk');

      const bm25: ChunkSearchResult[] = [
        { chunk: c1, score: 5.0, snippet: 'BM25 snippet for c1', matchedTerms: ['shared'] },
        { chunk: c2, score: 3.0, snippet: 'BM25 snippet for c2', matchedTerms: ['bm25'] },
      ];
      const semantic: ChunkSearchResult[] = [
        { chunk: c3, score: 0.95, snippet: 'Semantic snippet for c3', matchedTerms: [] },
        { chunk: c1, score: 0.85, snippet: 'Semantic snippet for c1', matchedTerms: [] },
      ];

      const fused = reciprocalRankFusion(bm25, semantic, { k: RRF_DEFAULT_K, limit: 10 });
      expect(fused.map((r) => r.chunk.id)).toEqual([c1.id, c3.id, c2.id]);
      expect(fused[0].score).toBeCloseTo(1 / 61 + 1 / 62, 8);
      expect(fused[0].snippet).toBe('BM25 snippet for c1');
      expect(fused[0].matchedTerms).toEqual(['shared']);
      expect(fused[1].snippet).toBe('Semantic snippet for c3');

      const customK = reciprocalRankFusion(bm25, semantic, { k: 10, limit: 2 });
      expect(customK).toHaveLength(2);
      expect(customK[0].score).toBeCloseTo(1 / 11 + 1 / 12, 8);
    });

    it('returns empty array for empty inputs or limit <= 0 and tie-breaks deterministically', () => {
      expect(reciprocalRankFusion([], [])).toEqual([]);
      const cA = makeChunk(`${DOC_A}:a`, DOC_A, 'Alpha');
      const cB = makeChunk(`${DOC_A}:b`, DOC_A, 'Beta');
      const rA: ChunkSearchResult = { chunk: cA, score: 1, snippet: 'Alpha', matchedTerms: [] };
      const rB: ChunkSearchResult = { chunk: cB, score: 1, snippet: 'Beta', matchedTerms: [] };

      expect(reciprocalRankFusion([rB], [rA]).map((r) => r.chunk.id)).toEqual([cA.id, cB.id]);
      expect(reciprocalRankFusion([rA], [rB], { limit: 0 })).toEqual([]);
    });
  });

  describe('searchChunksHybrid', () => {
    it('combines BM25 keyword matches with semantic similarity via RRF end-to-end', () => {
      const chunks = [
        makeChunk(`${DOC_A}:p0`, DOC_A, 'Unrelated weather forecast for tomorrow.'),
        makeChunk(`${DOC_A}:p1`, DOC_A, 'Annual car insurance renewal policy details.'),
        makeChunk(`${DOC_A}:p2`, DOC_A, 'Vehicle coverage extension and premium schedule.'),
      ];
      // Query asks about "insurance" -> BM25 hits p1; semantic vector closely matches p1 and p2
      const embeddings = [
        [0, 1],
        [0.95, 0.05],
        [0.99, 0.01],
      ];

      const results = searchChunksHybrid(chunks, embeddings, 'insurance', [1, 0], { limit: 2 });
      expect(results).toHaveLength(2);
      // p1 appears in both BM25 (rank 1) and semantic (rank 2), so RRF boosts it above p2 (semantic rank 1 only)
      expect(results[0].chunk.id).toBe(`${DOC_A}:p1`);
      expect(results[1].chunk.id).toBe(`${DOC_A}:p2`);
    });

    it('returns empty array when limit <= 0 and forwards docId and maxSnippetLength', () => {
      const chunks = [
        makeChunk(`${DOC_A}:p0`, DOC_A, 'Vehicle insurance coverage details with extended text.'),
        makeChunk(`${DOC_B}:p0`, DOC_B, 'Vehicle insurance coverage in another document.'),
      ];
      const embeddings = [
        [1, 0],
        [1, 0],
      ];

      expect(searchChunksHybrid(chunks, embeddings, 'vehicle', [1, 0], { limit: 0 })).toEqual([]);

      const scoped = searchChunksHybrid(chunks, embeddings, 'vehicle', [1, 0], {
        docId: DOC_A,
        maxSnippetLength: 25,
        limit: 5,
      });
      expect(scoped).toHaveLength(1);
      expect(scoped[0].chunk.docId).toBe(DOC_A);
    });
  });
});
