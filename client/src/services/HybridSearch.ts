import type { ChunkSearchResult, DocumentChunk } from '@oscar/shared';
import { buildSnippet, searchChunksBm25, type Bm25SearchOptions } from './LocalBm25Search';

export const RRF_DEFAULT_K = 60;
/**
 * Conservative minimum cosine similarity floor for semantic chunk retrieval.
 * E5 embedding spaces (e.g., `Xenova/multilingual-e5-small`) are anisotropic,
 * so even unrelated passages can exhibit non-zero cosines while legitimate
 * cross-lingual matches still sit comfortably above this floor. Keeping the
 * threshold conservative at 0.2 filters out orthogonal/negative/weak noise so
 * unrelated chunks do not flood RRF or suppress zero-match fallback, without
 * dropping genuine multilingual matches.
 */
export const MIN_SEMANTIC_SIMILARITY = 0.2;
const DEFAULT_LIMIT = 25;
const DEFAULT_MAX_SNIPPET_LENGTH = 220;

export interface SemanticSearchOptions {
  /** Optional document ID filter to restrict search to a single document. */
  docId?: string;
  /** Maximum number of results to return (defaults to 25). */
  limit?: number;
  /** Maximum snippet character length (clamped to <= 600 schema bound, defaults to 220). */
  maxSnippetLength?: number;
}

export interface RrfOptions {
  /** Reciprocal Rank Fusion smoothing constant (defaults to 60). */
  k?: number;
  /** Maximum number of fused results to return (defaults to 25). */
  limit?: number;
}

export interface HybridSearchOptions extends Bm25SearchOptions {
  /** Reciprocal Rank Fusion smoothing constant (defaults to 60). */
  k?: number;
}

/**
 * Computes cosine similarity between two numeric vectors.
 * Returns 0 on empty arrays, length mismatch, zero-norm vectors, or non-finite values.
 */
export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  if (a.length === 0 || b.length === 0 || a.length !== b.length) {
    return 0;
  }

  let dot = 0;
  let normA = 0;
  let normB = 0;

  for (let i = 0; i < a.length; i++) {
    const valA = a[i];
    const valB = b[i];
    if (!Number.isFinite(valA) || !Number.isFinite(valB)) {
      return 0;
    }
    dot += valA * valB;
    normA += valA * valA;
    normB += valB * valB;
  }

  if (normA <= 0 || normB <= 0 || !Number.isFinite(normA) || !Number.isFinite(normB)) {
    return 0;
  }

  const denominator = Math.sqrt(normA) * Math.sqrt(normB);
  if (denominator <= 0 || !Number.isFinite(denominator)) {
    return 0;
  }

  const similarity = dot / denominator;
  return Number.isFinite(similarity) ? similarity : 0;
}

/**
 * Ranks decrypted in-memory `DocumentChunk[]` by cosine similarity against a query vector.
 * Returns `[]` on invalid inputs or embedding dimension mismatches, and drops chunks
 * with non-finite, non-positive (`<= 0`), or below-floor (`< MIN_SEMANTIC_SIMILARITY`) scores.
 */
export function rankChunksBySemanticSimilarity(
  chunks: readonly DocumentChunk[],
  embeddings: readonly (readonly number[])[],
  queryEmbedding: readonly number[],
  options: SemanticSearchOptions = {},
): ChunkSearchResult[] {
  const limit = options.limit ?? DEFAULT_LIMIT;
  if (
    limit <= 0 ||
    chunks.length === 0 ||
    embeddings.length !== chunks.length ||
    queryEmbedding.length === 0
  ) {
    return [];
  }

  for (let i = 0; i < embeddings.length; i++) {
    if (embeddings[i].length !== queryEmbedding.length) {
      return [];
    }
  }

  const maxSnippetLength = options.maxSnippetLength ?? DEFAULT_MAX_SNIPPET_LENGTH;
  const results: ChunkSearchResult[] = [];

  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    if (options.docId && chunk.docId !== options.docId) {
      continue;
    }

    const rawScore = cosineSimilarity(embeddings[i], queryEmbedding);
    if (!Number.isFinite(rawScore) || rawScore <= 0 || rawScore < MIN_SEMANTIC_SIMILARITY) {
      continue;
    }

    results.push({
      chunk,
      score: rawScore,
      snippet: buildSnippet(chunk.text, [], maxSnippetLength),
      matchedTerms: [],
    });
  }

  results.sort((a, b) => {
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    return a.chunk.id.localeCompare(b.chunk.id);
  });

  return results.slice(0, limit);
}

/**
 * Combines BM25 and semantic rankings using Reciprocal Rank Fusion:
 *   score(d) = sum(1 / (k + rank_i(d)))  with 1-indexed ranks.
 *
 * Deduplicates by `chunk.id`, preserving BM25 snippet/matchedTerms when present.
 */
export function reciprocalRankFusion(
  bm25Results: readonly ChunkSearchResult[],
  semanticResults: readonly ChunkSearchResult[],
  options: RrfOptions = {},
): ChunkSearchResult[] {
  const limit = options.limit ?? DEFAULT_LIMIT;
  if (limit <= 0) {
    return [];
  }

  const k = options.k ?? RRF_DEFAULT_K;
  const fused = new Map<string, { result: ChunkSearchResult; score: number }>();

  const accumulate = (list: readonly ChunkSearchResult[]) => {
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      const contribution = 1 / (k + i + 1);
      const existing = fused.get(item.chunk.id);
      if (existing) {
        existing.score += contribution;
      } else {
        fused.set(item.chunk.id, {
          result: item,
          score: contribution,
        });
      }
    }
  };

  accumulate(bm25Results);
  accumulate(semanticResults);

  const combined: ChunkSearchResult[] = Array.from(fused.values()).map(({ result, score }) => ({
    chunk: result.chunk,
    score,
    snippet: result.snippet,
    matchedTerms: result.matchedTerms,
  }));

  combined.sort((a, b) => {
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    return a.chunk.id.localeCompare(b.chunk.id);
  });

  return combined.slice(0, limit);
}

/**
 * Convenience wrapper combining local BM25, semantic cosine ranking, and RRF fusion.
 */
export function searchChunksHybrid(
  chunks: readonly DocumentChunk[],
  embeddings: readonly (readonly number[])[],
  query: string,
  queryEmbedding: readonly number[],
  options: HybridSearchOptions = {},
): ChunkSearchResult[] {
  const limit = options.limit ?? DEFAULT_LIMIT;
  if (limit <= 0) {
    return [];
  }

  const candidateLimit = Math.max(limit * 2, 50);

  const bm25Results = searchChunksBm25(chunks, query, {
    ...options,
    limit: candidateLimit,
  });

  const semanticResults = rankChunksBySemanticSimilarity(chunks, embeddings, queryEmbedding, {
    ...(options.docId ? { docId: options.docId } : {}),
    limit: candidateLimit,
    ...(options.maxSnippetLength !== undefined
      ? { maxSnippetLength: options.maxSnippetLength }
      : {}),
  });

  return reciprocalRankFusion(bm25Results, semanticResults, {
    k: options.k,
    limit,
  });
}
