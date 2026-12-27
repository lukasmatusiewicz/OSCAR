import type { ChunkSearchResult, DocumentChunk } from '@oscar/shared';

export interface Bm25SearchOptions {
  /** Optional document ID filter to restrict search to a single document. */
  docId?: string;
  /** Maximum number of results to return (defaults to 25). */
  limit?: number;
  /** BM25 term-frequency saturation parameter (defaults to 1.5). */
  k1?: number;
  /** BM25 document-length normalization parameter (defaults to 0.75). */
  b?: number;
  /** Maximum snippet character length (clamped to <= 600 schema bound, defaults to 220). */
  maxSnippetLength?: number;
}

const DEFAULT_LIMIT = 25;
const DEFAULT_K1 = 1.5;
const DEFAULT_B = 0.75;
const DEFAULT_MAX_SNIPPET_LENGTH = 220;
const SCHEMA_MAX_SNIPPET_LENGTH = 600;
const MAX_TERM_LENGTH = 100;

/**
 * Normalizes text for diacritic-insensitive matching across PL / DE / EN.
 * Converts Polish `ł`/`Ł` to `l`, applies Unicode NFD decomposition, strips
 * combining diacritical marks (`\p{M}`), and lowercases the result.
 */
export function normalizeForSearch(input: string): string {
  return input
    .replace(/ł/g, 'l')
    .replace(/Ł/g, 'L')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase();
}

/**
 * Tokenizes text into normalized search terms, keeping tokens of length >= 2
 * or single-digit numeric tokens.
 */
export function tokenizeText(input: string): string[] {
  const normalized = normalizeForSearch(input);
  const rawTokens = normalized.split(/[^\p{L}\p{N}]+/u);
  const tokens: string[] = [];
  for (const raw of rawTokens) {
    if (!raw) continue;
    if (raw.length >= 2 || /^\d$/.test(raw)) {
      tokens.push(raw.slice(0, MAX_TERM_LENGTH));
    }
  }
  return tokens;
}

function findFirstMatchOffset(text: string, normalizedTerms: readonly string[]): number {
  const normalizedChars: string[] = [];
  const originalIndices: number[] = [];

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const norm = normalizeForSearch(ch);
    for (let j = 0; j < norm.length; j++) {
      normalizedChars.push(norm[j]);
      originalIndices.push(i);
    }
  }

  const folded = normalizedChars.join('');
  let best = -1;
  for (const term of normalizedTerms) {
    const idx = folded.indexOf(term);
    if (idx !== -1 && (best === -1 || idx < best)) {
      best = idx;
    }
  }

  return best === -1 ? 0 : (originalIndices[best] ?? 0);
}

/**
 * Builds a clean excerpt centered around the first matched term.
 * Never exceeds the schema bound (600 chars) and adds `…` when truncated.
 */
export function buildSnippet(
  text: string,
  matchedTerms: readonly string[],
  maxLength = DEFAULT_MAX_SNIPPET_LENGTH,
): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  const effectiveMax = Math.max(10, Math.min(maxLength, SCHEMA_MAX_SNIPPET_LENGTH));
  if (!clean) {
    return '…';
  }
  if (clean.length <= effectiveMax) {
    return clean;
  }

  const matchStart = matchedTerms.length > 0 ? findFirstMatchOffset(clean, matchedTerms) : 0;
  const windowSize = Math.max(1, effectiveMax - 2);
  let start = Math.max(0, matchStart - Math.floor(windowSize / 3));
  let end = start + windowSize;

  if (end > clean.length) {
    end = clean.length;
    start = Math.max(0, end - windowSize);
  }

  const prefix = start > 0 ? '…' : '';
  const suffix = end < clean.length ? '…' : '';
  const slice = clean.slice(start, end).trim();
  const candidate = `${prefix}${slice}${suffix}`;
  return candidate.slice(0, SCHEMA_MAX_SNIPPET_LENGTH);
}

/**
 * Pure TypeScript BM25 ranking over decrypted in-memory `DocumentChunk[]`.
 * Zero network calls, zero external dependencies, PL/DE/EN diacritic-insensitive.
 */
export function searchChunksBm25(
  chunks: readonly DocumentChunk[],
  query: string,
  options: Bm25SearchOptions = {},
): ChunkSearchResult[] {
  const queryTerms = Array.from(new Set(tokenizeText(query)));
  if (queryTerms.length === 0) {
    return [];
  }

  const limit = options.limit ?? DEFAULT_LIMIT;
  if (limit <= 0) {
    return [];
  }

  const k1 = options.k1 ?? DEFAULT_K1;
  const b = options.b ?? DEFAULT_B;
  const maxSnippetLength = options.maxSnippetLength ?? DEFAULT_MAX_SNIPPET_LENGTH;

  const scopedChunks = options.docId ? chunks.filter((c) => c.docId === options.docId) : chunks;
  if (scopedChunks.length === 0) {
    return [];
  }

  const docCount = scopedChunks.length;
  const tokenizedDocs: Array<{
    chunk: DocumentChunk;
    length: number;
    tf: Map<string, number>;
  }> = [];
  const docFreq = new Map<string, number>();
  let totalLength = 0;

  for (const chunk of scopedChunks) {
    const tokens = tokenizeText(chunk.text);
    const tf = new Map<string, number>();
    for (const token of tokens) {
      tf.set(token, (tf.get(token) ?? 0) + 1);
    }
    totalLength += tokens.length;
    for (const term of queryTerms) {
      if (tf.has(term)) {
        docFreq.set(term, (docFreq.get(term) ?? 0) + 1);
      }
    }
    tokenizedDocs.push({ chunk, length: tokens.length, tf });
  }

  const avgDocLength = totalLength / docCount;
  const results: ChunkSearchResult[] = [];

  for (const doc of tokenizedDocs) {
    if (doc.length === 0 || avgDocLength === 0) {
      continue;
    }

    let score = 0;
    const matchedTerms: string[] = [];

    for (const term of queryTerms) {
      const freq = doc.tf.get(term) ?? 0;
      if (freq === 0) continue;
      matchedTerms.push(term);

      const df = docFreq.get(term) ?? 0;
      const idf = Math.log(1 + (docCount - df + 0.5) / (df + 0.5));
      const numerator = freq * (k1 + 1);
      const denominator = freq + k1 * (1 - b + b * (doc.length / avgDocLength));
      score += idf * (numerator / denominator);
    }

    if (matchedTerms.length === 0 || !Number.isFinite(score) || score <= 0) {
      continue;
    }

    results.push({
      chunk: doc.chunk,
      score,
      snippet: buildSnippet(doc.chunk.text, matchedTerms, maxSnippetLength),
      matchedTerms,
    });
  }

  results.sort((a, bResult) => {
    if (bResult.score !== a.score) {
      return bResult.score - a.score;
    }
    return a.chunk.id.localeCompare(bResult.chunk.id);
  });

  return results.slice(0, limit);
}
