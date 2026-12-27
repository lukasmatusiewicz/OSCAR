import { describe, it, expect } from 'vitest';
import type { DocumentChunk } from '@oscar/shared';
import {
  buildSnippet,
  normalizeForSearch,
  searchChunksBm25,
  tokenizeText,
} from '../../src/services/LocalBm25Search';

const DOC_A = 'doc_aaaaaaaaaaaaaaaa';
const DOC_B = 'doc_bbbbbbbbbbbbbbbb';

const SAMPLE_CHUNKS: DocumentChunk[] = [
  {
    id: `${DOC_A}:ch0:p0`,
    docId: DOC_A,
    documentTitle: 'Travel Notes',
    chapterTitle: 'Poland',
    paragraphIndex: 0,
    text: 'We traveled from Kraków to Łódź by morning train.',
  },
  {
    id: `${DOC_A}:ch0:p1`,
    docId: DOC_A,
    documentTitle: 'Travel Notes',
    chapterTitle: 'Germany',
    paragraphIndex: 1,
    text: 'München has great bakeries and parks near München Hauptbahnhof.',
  },
  {
    id: `${DOC_B}:pg1:p0`,
    docId: DOC_B,
    documentTitle: 'Invoice 2025',
    pageNumber: 1,
    paragraphIndex: 0,
    text: 'Summary of quarterly encryption audit invoice for client office in Kraków.',
  },
];

describe('LocalBm25Search', () => {
  it('folds PL/DE/EN diacritics including Polish ł/Ł cleanly', () => {
    expect(normalizeForSearch('Kraków')).toBe('krakow');
    expect(normalizeForSearch('Łódź')).toBe('lodz');
    expect(normalizeForSearch('München')).toBe('munchen');
    expect(tokenizeText('a I Kraków, Łódź 5 München!')).toEqual(['krakow', 'lodz', '5', 'munchen']);
  });

  it('matches diacritic-insensitive queries across PL and DE', () => {
    const plResults = searchChunksBm25(SAMPLE_CHUNKS, 'krakow lodz');
    expect(plResults.length).toBeGreaterThanOrEqual(1);
    expect(plResults[0].chunk.id).toBe(`${DOC_A}:ch0:p0`);
    expect(plResults[0].matchedTerms).toEqual(['krakow', 'lodz']);

    const deResults = searchChunksBm25(SAMPLE_CHUNKS, 'munchen');
    expect(deResults).toHaveLength(1);
    expect(deResults[0].chunk.id).toBe(`${DOC_A}:ch0:p1`);
  });

  it('ranks chunks with higher term relevance above weaker matches', () => {
    const chunks: DocumentChunk[] = [
      {
        id: `${DOC_A}:p0`,
        docId: DOC_A,
        documentTitle: 'Doc',
        paragraphIndex: 0,
        text: 'General note mentioning security once among many unrelated filler words today.',
      },
      {
        id: `${DOC_A}:p1`,
        docId: DOC_A,
        documentTitle: 'Doc',
        paragraphIndex: 1,
        text: 'Security security protocol for security audits.',
      },
    ];

    const results = searchChunksBm25(chunks, 'security');
    expect(results).toHaveLength(2);
    expect(results[0].chunk.id).toBe(`${DOC_A}:p1`);
    expect(results[0].score).toBeGreaterThan(results[1].score);
  });

  it('filters results by docId and respects limit', () => {
    const scoped = searchChunksBm25(SAMPLE_CHUNKS, 'krakow', { docId: DOC_B });
    expect(scoped).toHaveLength(1);
    expect(scoped[0].chunk.docId).toBe(DOC_B);

    const limited = searchChunksBm25(SAMPLE_CHUNKS, 'krakow', { limit: 1 });
    expect(limited).toHaveLength(1);
  });

  it('returns empty array for empty or non-matching queries', () => {
    expect(searchChunksBm25(SAMPLE_CHUNKS, '')).toEqual([]);
    expect(searchChunksBm25(SAMPLE_CHUNKS, '   a  ')).toEqual([]);
    expect(searchChunksBm25(SAMPLE_CHUNKS, 'nonexistentword')).toEqual([]);
    expect(searchChunksBm25(SAMPLE_CHUNKS, 'krakow', { limit: 0 })).toEqual([]);
  });

  it('truncates long snippets around matched term with ellipsis and <= 600 chars', () => {
    const longText = `${'Alpha beta gamma '.repeat(25)}targetterm ${'delta epsilon zeta '.repeat(25)}`;
    const snippet = buildSnippet(longText, ['targetterm'], 120);
    expect(snippet.length).toBeLessThanOrEqual(120);
    expect(snippet).toContain('targetterm');
    expect(snippet.startsWith('…')).toBe(true);
    expect(snippet.endsWith('…')).toBe(true);

    const clamped = buildSnippet('x'.repeat(1000), ['x'], 9999);
    expect(clamped.length).toBeLessThanOrEqual(600);

    expect(buildSnippet('   ', ['x'])).toBe('…');

    const endMatchText = `${'Filler words here '.repeat(20)}uniqueendmarker`;
    const endSnippet = buildSnippet(endMatchText, ['uniqueendmarker'], 100);
    expect(endSnippet).toContain('uniqueendmarker');
    expect(endSnippet.startsWith('…')).toBe(true);
  });

  it('handles empty chunk list, empty docId scope, and whitespace-only chunk text', () => {
    expect(searchChunksBm25([], 'krakow')).toEqual([]);
    expect(searchChunksBm25(SAMPLE_CHUNKS, 'krakow', { docId: 'doc_nonexistent0000' })).toEqual([]);
    expect(
      searchChunksBm25(
        [
          {
            id: `${DOC_A}:empty`,
            docId: DOC_A,
            documentTitle: 'Empty',
            paragraphIndex: 0,
            text: '   ',
          },
        ],
        'krakow',
      ),
    ).toEqual([]);
  });

  it('breaks BM25 score ties deterministically by chunk id', () => {
    const tied: DocumentChunk[] = [
      {
        id: `${DOC_A}:z`,
        docId: DOC_A,
        documentTitle: 'Doc',
        paragraphIndex: 1,
        text: 'identical keyword phrase',
      },
      {
        id: `${DOC_A}:a`,
        docId: DOC_A,
        documentTitle: 'Doc',
        paragraphIndex: 0,
        text: 'identical keyword phrase',
      },
    ];
    const results = searchChunksBm25(tied, 'keyword');
    expect(results.map((r) => r.chunk.id)).toEqual([`${DOC_A}:a`, `${DOC_A}:z`]);

    expect(buildSnippet('Short exact text', ['notpresent'], 120)).toBe('Short exact text');
    expect(buildSnippet('A '.repeat(120), ['notpresent'], 60).endsWith('…')).toBe(true);
  });
});
