import React, { useCallback, useState } from 'react';
import {
  RAG_MAX_CHUNK_TEXT_LENGTH,
  RAG_MAX_QUESTION_LENGTH,
  type ChunkSearchResult,
  type DocumentChunk,
  type DocumentIndex,
  type DocumentMetadataPayload,
  type EncryptedDocumentEntity,
  type RagAskResponse,
  type VisionPageResponse,
} from '@oscar/shared';
import { DocumentIndexCache } from '../../services/DocumentIndexCache';
import { EpubParserService } from '../../services/EpubParserService';
import { searchChunksBm25 } from '../../services/LocalBm25Search';
import { PdfParserService } from '../../services/PdfParserService';
import { analyzeVisionPage, askGroundedRag } from '../../services/RagClient';

const MAX_RAG_EXCERPTS = 5;

export interface VaultSearchPanelProps {
  hasActiveKey: boolean;
  documents: EncryptedDocumentEntity[];
  decryptedMetadata: Record<string, DocumentMetadataPayload>;
  decryptDocumentBytes: (docId: string) => Promise<Uint8Array>;
  onOpenDocument: (docId: string, title: string, mimeType: string, fileName?: string) => void;
}

interface PendingVisionTarget {
  docId: string;
  documentTitle: string;
  pageNumber: number;
}

function isFreshIndex(cached: DocumentIndex | null, docUpdatedAt: string): cached is DocumentIndex {
  if (!cached) return false;
  const cachedTime = Date.parse(cached.updatedAt);
  const docTime = Date.parse(docUpdatedAt);
  if (Number.isNaN(cachedTime) || Number.isNaN(docTime)) {
    return false;
  }
  return cachedTime >= docTime;
}

function formatLocationLabel(
  chapterTitle: string | undefined,
  pageNumber: number | undefined,
  paragraphIndex: number,
): string {
  if (chapterTitle) {
    return `${chapterTitle} • ¶${paragraphIndex + 1}`;
  }
  if (pageNumber !== undefined) {
    return `Page ${pageNumber} • ¶${paragraphIndex + 1}`;
  }
  return `¶${paragraphIndex + 1}`;
}

function isPdfDocument(meta: DocumentMetadataPayload | undefined, chunk: DocumentChunk): boolean {
  if (meta) {
    return meta.mimeType === 'application/pdf' || meta.fileName.toLowerCase().endsWith('.pdf');
  }
  return chunk.pageNumber !== undefined;
}

/**
 * Local Zero-Knowledge Document Content Search Panel (Step A1 + Step A2).
 * Lazily decrypts, parses (EPUB / PDF), caches AES-256-GCM encrypted chunks
 * in IndexedDB, and ranks results client-side with BM25.
 * Optionally sends only the top 3–5 matched excerpts to POST /api/rag/ask
 * or a single explicitly consented PDF page image to POST /api/rag/vision-page.
 */
export const VaultSearchPanel: React.FC<VaultSearchPanelProps> = ({
  hasActiveKey,
  documents,
  decryptedMetadata,
  decryptDocumentBytes,
  onOpenDocument,
}) => {
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<string>('ALL');
  const [searchMode, setSearchMode] = useState<'classic' | 'ai'>('classic');
  const [isSearching, setIsSearching] = useState(false);
  const [progressText, setProgressText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<ChunkSearchResult[]>([]);
  const [hasRunSearch, setHasRunSearch] = useState(false);

  // Strict Grounded RAG state
  const [aiQuestion, setAiQuestion] = useState('');
  const [isAskingRag, setIsAskingRag] = useState(false);
  const [ragResponse, setRagResponse] = useState<RagAskResponse | null>(null);
  const [ragError, setRagError] = useState<string | null>(null);

  // Per-page Vision consent + result state
  const [visionConsentTarget, setVisionConsentTarget] = useState<PendingVisionTarget | null>(null);
  const [isAnalyzingVision, setIsAnalyzingVision] = useState(false);
  const [visionResult, setVisionResult] = useState<VisionPageResponse | null>(null);
  const [visionError, setVisionError] = useState<string | null>(null);

  const searchableDocs = documents.filter((doc) => Boolean(decryptedMetadata[doc.id]));

  const runGroundedRag = useCallback(
    async (trimmedQuery: string, matchedResults: ChunkSearchResult[]) => {
      const trimmedQuestion = trimmedQuery.slice(0, RAG_MAX_QUESTION_LENGTH);
      if (!hasActiveKey || matchedResults.length === 0 || !trimmedQuestion) {
        return;
      }

      setIsAskingRag(true);
      setRagError(null);
      setRagResponse(null);

      try {
        const selectedChunks = matchedResults.slice(0, MAX_RAG_EXCERPTS).map(({ chunk }) => ({
          chunkId: chunk.id,
          documentTitle: chunk.documentTitle,
          ...(chunk.chapterTitle ? { chapterTitle: chunk.chapterTitle } : {}),
          ...(chunk.pageNumber !== undefined ? { pageNumber: chunk.pageNumber } : {}),
          paragraphIndex: chunk.paragraphIndex,
          text: chunk.text.slice(0, RAG_MAX_CHUNK_TEXT_LENGTH),
        }));

        const response = await askGroundedRag({
          question: trimmedQuestion,
          chunks: selectedChunks,
        });
        setRagResponse(response);
      } catch (err: unknown) {
        setRagError(err instanceof Error ? err.message : 'Strict grounded AI request failed.');
      } finally {
        setIsAskingRag(false);
      }
    },
    [hasActiveKey],
  );

  const indexDocuments = useCallback(
    async (
      targets: EncryptedDocumentEntity[],
    ): Promise<{ collectedChunks: DocumentChunk[]; failedDocs: string[] }> => {
      const collectedChunks: DocumentChunk[] = [];
      const failedDocs: string[] = [];

      for (let i = 0; i < targets.length; i++) {
        const doc = targets[i];
        const meta = decryptedMetadata[doc.id];
        if (!meta) continue;

        setProgressText(`Checking index ${i + 1}/${targets.length}: ${meta.title}...`);

        let cached: DocumentIndex | null = null;
        try {
          cached = await DocumentIndexCache.get(doc.id);
        } catch {
          cached = null;
        }

        if (isFreshIndex(cached, doc.updatedAt)) {
          collectedChunks.push(...cached.chunks);
          continue;
        }

        try {
          setProgressText(`Decrypting & indexing ${i + 1}/${targets.length}: ${meta.title}...`);
          const bytes = await decryptDocumentBytes(doc.id);
          const isEpub =
            meta.mimeType === 'application/epub+zip' ||
            meta.fileName.toLowerCase().endsWith('.epub');

          const chunks = isEpub
            ? await EpubParserService.parse(bytes, {
                docId: doc.id,
                documentTitle: meta.title,
              })
            : await PdfParserService.parse(bytes, {
                docId: doc.id,
                documentTitle: meta.title,
              });

          const indexRecord: DocumentIndex = {
            docId: doc.id,
            version: 1,
            updatedAt: doc.updatedAt,
            chunks,
          };

          try {
            await DocumentIndexCache.put(indexRecord);
          } catch {
            // Cache write failure should not block in-RAM search results.
          }

          collectedChunks.push(...chunks);
        } catch (docErr: unknown) {
          const msg = docErr instanceof Error ? docErr.message : 'Failed to parse document';
          failedDocs.push(`${meta.title}: ${msg}`);
        }
      }

      return { collectedChunks, failedDocs };
    },
    [decryptDocumentBytes, decryptedMetadata],
  );

  const handleIndexAndSearch = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      const trimmedQuery = query.trim();
      if (!hasActiveKey || !trimmedQuery || isSearching || isAskingRag) {
        return;
      }

      // Clear previous RAG answer immediately when starting a new search
      setRagResponse(null);
      setRagError(null);

      const targets =
        scope === 'ALL' ? searchableDocs : searchableDocs.filter((doc) => doc.id === scope);

      if (targets.length === 0) {
        setResults([]);
        setHasRunSearch(true);
        return;
      }

      setIsSearching(true);
      setError(null);
      setHasRunSearch(true);

      try {
        const { collectedChunks, failedDocs } = await indexDocuments(targets);

        const ranked = searchChunksBm25(collectedChunks, trimmedQuery, {
          ...(scope !== 'ALL' ? { docId: scope } : {}),
          limit: 25,
        });
        setResults(ranked);

        if (failedDocs.length > 0) {
          setError(`Some documents could not be indexed: ${failedDocs.join(' | ')}`);
        }
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Local document search failed.');
      } finally {
        setIsSearching(false);
        setProgressText(null);
      }
    },
    [hasActiveKey, indexDocuments, isAskingRag, isSearching, query, scope, searchableDocs],
  );

  const handleAskAi = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      const trimmedQuestion = aiQuestion.trim();
      if (!hasActiveKey || isAskingRag || isSearching || !trimmedQuestion) {
        return;
      }

      if (scope === 'ALL') {
        if (results.length === 0) {
          return;
        }
        await runGroundedRag(trimmedQuestion, results);
        return;
      }

      const resultsForScope = results.filter((r) => r.chunk.docId === scope);
      if (resultsForScope.length > 0) {
        await runGroundedRag(trimmedQuestion, resultsForScope);
        return;
      }

      const targets = searchableDocs.filter((doc) => doc.id === scope);
      if (targets.length === 0) {
        return;
      }

      setIsSearching(true);
      setError(null);
      setRagError(null);
      setRagResponse(null);

      let collectedChunks: DocumentChunk[] = [];
      let failedDocs: string[] = [];
      try {
        const indexed = await indexDocuments(targets);
        collectedChunks = indexed.collectedChunks;
        failedDocs = indexed.failedDocs;
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Local document search failed.');
        return;
      } finally {
        setIsSearching(false);
        setProgressText(null);
      }

      if (failedDocs.length > 0) {
        setError(`Some documents could not be indexed: ${failedDocs.join(' | ')}`);
      }
      if (collectedChunks.length === 0) {
        return;
      }

      const ranked = searchChunksBm25(collectedChunks, trimmedQuestion, {
        docId: scope,
        limit: MAX_RAG_EXCERPTS,
      });
      const selectedResults: ChunkSearchResult[] =
        ranked.length > 0
          ? ranked
          : collectedChunks.slice(0, MAX_RAG_EXCERPTS).map((chunk) => ({
              chunk,
              score: 0,
              snippet: chunk.text.slice(0, 240),
              matchedTerms: [],
            }));

      await runGroundedRag(trimmedQuestion, selectedResults);
    },
    [
      aiQuestion,
      hasActiveKey,
      indexDocuments,
      isAskingRag,
      isSearching,
      results,
      runGroundedRag,
      scope,
      searchableDocs,
    ],
  );

  const handleClearRagAnswer = useCallback(() => {
    setRagResponse(null);
    setRagError(null);
  }, []);

  const handleConfirmVisionAnalysis = useCallback(async () => {
    const target = visionConsentTarget;
    if (!target || isAnalyzingVision) {
      return;
    }

    setVisionConsentTarget(null);
    setIsAnalyzingVision(true);
    setVisionError(null);
    setVisionResult(null);

    try {
      const bytes = await decryptDocumentBytes(target.docId);
      const { imageBase64, imageMimeType } = await PdfParserService.renderPageToPngBase64(
        bytes,
        target.pageNumber,
      );
      const trimmedQuestion = query.trim().slice(0, RAG_MAX_QUESTION_LENGTH);
      const response = await analyzeVisionPage({
        documentTitle: target.documentTitle,
        pageNumber: target.pageNumber,
        imageMimeType,
        imageBase64,
        ...(trimmedQuestion ? { question: trimmedQuestion } : {}),
        consentConfirmed: true,
      });
      setVisionResult(response);
    } catch (err: unknown) {
      setVisionError(err instanceof Error ? err.message : 'Vision page analysis failed.');
    } finally {
      setIsAnalyzingVision(false);
    }
  }, [decryptDocumentBytes, isAnalyzingVision, query, visionConsentTarget]);

  const handleClearVisionResult = useCallback(() => {
    setVisionResult(null);
    setVisionError(null);
  }, []);

  const handleClearCache = useCallback(async () => {
    setError(null);
    try {
      await DocumentIndexCache.clear();
      setProgressText('Encrypted local index cache cleared.');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to clear index cache.');
    }
  }, []);

  const submitDisabled =
    !hasActiveKey ||
    isSearching ||
    isAskingRag ||
    query.trim().length === 0 ||
    searchableDocs.length === 0;

  const askAiDisabled =
    !hasActiveKey ||
    isAskingRag ||
    isSearching ||
    aiQuestion.trim().length === 0 ||
    (scope === 'ALL' && results.length === 0);

  return (
    <section
      aria-label="Local document content search"
      data-testid="vault-search-panel"
      style={{
        backgroundColor: 'var(--oscar-surface)',
        borderRadius: '12px',
        border: '1px solid var(--oscar-border)',
        padding: '1.15rem 1.25rem',
        display: 'flex',
        flexDirection: 'column',
        gap: '0.85rem',
        boxShadow: '0 1px 3px rgba(15, 23, 42, 0.08)',
      }}
    >
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          flexWrap: 'wrap',
          gap: '0.5rem',
        }}
      >
        <div>
          <h3
            style={{
              margin: '0 0 0.2rem',
              fontSize: '1rem',
              fontWeight: 700,
              color: 'var(--oscar-text)',
            }}
          >
            Local Content Search (BM25)
          </h3>
          <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--oscar-text-muted)' }}>
            Decrypts and searches inside PDF/EPUB files in browser RAM only. Cached chunks are
            stored AES-256-GCM encrypted.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void handleClearCache()}
          disabled={isSearching}
          data-testid="clear-index-cache-btn"
          className="oscar-btn"
          style={{
            padding: '0.35rem 0.7rem',
            borderRadius: '6px',
            border: '1px solid var(--oscar-border-strong)',
            backgroundColor: 'var(--oscar-surface-muted)',
            color: 'var(--oscar-text)',
            fontSize: '0.78rem',
            fontWeight: 600,
            cursor: isSearching ? 'not-allowed' : 'pointer',
          }}
        >
          Clear Index Cache
        </button>
      </div>

      <form
        onSubmit={(e) => void handleIndexAndSearch(e)}
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: '0.65rem',
          alignItems: 'center',
        }}
      >
        <input
          type="search"
          aria-label="Search inside document content"
          data-testid="vault-content-search-input"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          disabled={!hasActiveKey || isSearching}
          placeholder="Search inside decrypted PDF & EPUB content..."
          style={{
            flex: '1 1 240px',
            padding: '0.5rem 0.75rem',
            borderRadius: '6px',
            border: '1px solid var(--oscar-border-strong)',
            backgroundColor: 'var(--oscar-surface)',
            color: 'var(--oscar-text)',
            fontSize: '0.84rem',
          }}
        />

        <select
          aria-label="Search scope"
          data-testid="vault-content-search-scope"
          value={scope}
          onChange={(e) => setScope(e.target.value)}
          disabled={!hasActiveKey || isSearching}
          style={{
            padding: '0.5rem 0.65rem',
            borderRadius: '6px',
            border: '1px solid var(--oscar-border-strong)',
            backgroundColor: 'var(--oscar-surface)',
            color: 'var(--oscar-text)',
            fontSize: '0.84rem',
            maxWidth: '240px',
          }}
        >
          <option value="ALL">All documents ({searchableDocs.length})</option>
          {searchableDocs.map((doc) => {
            const meta = decryptedMetadata[doc.id];
            return (
              <option key={doc.id} value={doc.id}>
                {meta?.title ?? doc.id}
              </option>
            );
          })}
        </select>

        <div
          role="group"
          aria-label="Search mode"
          data-testid="vault-search-mode-toggle"
          style={{
            display: 'inline-flex',
            borderRadius: '8px',
            border: '1px solid var(--oscar-border-strong)',
            backgroundColor: 'var(--oscar-surface-muted)',
            padding: '2px',
            gap: '2px',
            flexShrink: 0,
          }}
        >
          <button
            type="button"
            aria-pressed={searchMode === 'classic'}
            data-testid="vault-search-mode-classic"
            onClick={() => setSearchMode('classic')}
            disabled={isSearching || isAskingRag}
            className="oscar-btn"
            style={{
              padding: '0.35rem 0.7rem',
              borderRadius: '6px',
              border: 'none',
              backgroundColor: searchMode === 'classic' ? 'var(--oscar-primary)' : 'transparent',
              color:
                searchMode === 'classic' ? 'var(--oscar-primary-text)' : 'var(--oscar-text-muted)',
              fontSize: '0.8rem',
              fontWeight: 600,
              cursor: isSearching || isAskingRag ? 'not-allowed' : 'pointer',
            }}
          >
            Classic
          </button>
          <button
            type="button"
            aria-pressed={searchMode === 'ai'}
            data-testid="vault-search-mode-ai"
            onClick={() => setSearchMode('ai')}
            disabled={isSearching || isAskingRag}
            className="oscar-btn"
            style={{
              padding: '0.35rem 0.7rem',
              borderRadius: '6px',
              border: 'none',
              backgroundColor: searchMode === 'ai' ? 'var(--oscar-primary)' : 'transparent',
              color: searchMode === 'ai' ? 'var(--oscar-primary-text)' : 'var(--oscar-text-muted)',
              fontSize: '0.8rem',
              fontWeight: 600,
              cursor: isSearching || isAskingRag ? 'not-allowed' : 'pointer',
            }}
          >
            AI
          </button>
        </div>

        <button
          type="submit"
          data-testid="vault-index-and-search-btn"
          disabled={submitDisabled}
          className="oscar-btn"
          style={{
            padding: '0.5rem 0.95rem',
            borderRadius: '6px',
            border: 'none',
            backgroundColor: submitDisabled
              ? 'var(--oscar-surface-elevated)'
              : 'var(--oscar-primary)',
            color: submitDisabled ? 'var(--oscar-text-muted)' : 'var(--oscar-primary-text)',
            fontSize: '0.84rem',
            fontWeight: 600,
            cursor: submitDisabled ? 'not-allowed' : 'pointer',
          }}
        >
          {isSearching ? 'Searching...' : 'Search'}
        </button>
      </form>

      {searchMode === 'ai' && (
        <>
          <div
            role="note"
            data-testid="vault-ai-mode-disclosure"
            style={{
              padding: '0.65rem 0.85rem',
              borderRadius: '8px',
              backgroundColor: 'var(--oscar-surface-muted)',
              border: '1px solid var(--oscar-border)',
              fontSize: '0.78rem',
              lineHeight: 1.45,
              color: 'var(--oscar-text-muted)',
            }}
          >
            <strong style={{ color: 'var(--oscar-text)' }}>AI Mode Disclosure:</strong> Run local
            BM25 keyword search above first (or select a specific document and click{' '}
            <strong style={{ color: 'var(--oscar-text)' }}>Ask AI</strong> directly) to send only
            the top matched excerpts (max {MAX_RAG_EXCERPTS}, each capped at 2,000 chars — never the
            whole document) after Tier-1 PII masking with zero DB persistence. No AI request is made
            automatically. On the{' '}
            <strong style={{ color: 'var(--oscar-text)' }}>Gemini API Free Tier</strong>, Google may
            use submitted prompts to improve its models, which is why OSCAR masks detected PII
            before sending excerpts.
          </div>

          <form
            onSubmit={(e) => void handleAskAi(e)}
            data-testid="vault-ai-question-form"
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '0.4rem',
            }}
          >
            <label
              htmlFor="vault-ai-question-input"
              style={{
                fontSize: '0.82rem',
                fontWeight: 600,
                color: 'var(--oscar-text)',
              }}
            >
              Question for AI
            </label>
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: '0.65rem',
                alignItems: 'center',
              }}
            >
              <input
                id="vault-ai-question-input"
                type="text"
                data-testid="vault-ai-question-input"
                value={aiQuestion}
                onChange={(e) => setAiQuestion(e.target.value)}
                disabled={!hasActiveKey || isAskingRag}
                maxLength={RAG_MAX_QUESTION_LENGTH}
                placeholder="Ask a question about the matched excerpts..."
                style={{
                  flex: '1 1 240px',
                  padding: '0.5rem 0.75rem',
                  borderRadius: '6px',
                  border: '1px solid var(--oscar-border-strong)',
                  backgroundColor: 'var(--oscar-surface)',
                  color: 'var(--oscar-text)',
                  fontSize: '0.84rem',
                }}
              />
              <button
                type="submit"
                data-testid="vault-ask-rag-btn"
                disabled={askAiDisabled}
                className="oscar-btn"
                style={{
                  padding: '0.5rem 0.95rem',
                  borderRadius: '6px',
                  border: 'none',
                  backgroundColor: askAiDisabled
                    ? 'var(--oscar-surface-elevated)'
                    : 'var(--oscar-primary)',
                  color: askAiDisabled ? 'var(--oscar-text-muted)' : 'var(--oscar-primary-text)',
                  fontSize: '0.84rem',
                  fontWeight: 600,
                  cursor: askAiDisabled ? 'not-allowed' : 'pointer',
                }}
              >
                {isAskingRag ? 'Asking AI...' : 'Ask AI'}
              </button>
            </div>
          </form>
        </>
      )}

      {progressText && (
        <div
          role="status"
          data-testid="vault-search-progress"
          style={{ fontSize: '0.8rem', color: 'var(--oscar-text-muted)' }}
        >
          {progressText}
        </div>
      )}

      {error && (
        <div
          role="alert"
          data-testid="vault-search-error"
          style={{
            padding: '0.65rem 0.85rem',
            borderRadius: '8px',
            backgroundColor: 'var(--oscar-danger-bg)',
            border: '1px solid var(--oscar-danger-border)',
            color: 'var(--oscar-danger-text)',
            fontSize: '0.82rem',
          }}
        >
          {error}
        </div>
      )}

      {hasRunSearch && !isSearching && results.length === 0 && !error && (
        <div
          data-testid="vault-search-empty"
          style={{ fontSize: '0.82rem', color: 'var(--oscar-text-muted)' }}
        >
          No matching passages found in the selected documents.
        </div>
      )}

      {isAskingRag && (
        <div
          role="status"
          data-testid="vault-rag-loading"
          style={{ fontSize: '0.8rem', color: 'var(--oscar-text-muted)' }}
        >
          Generating strict grounded answer from selected excerpts...
        </div>
      )}

      {ragError && (
        <div
          role="alert"
          data-testid="vault-rag-error"
          style={{
            padding: '0.65rem 0.85rem',
            borderRadius: '8px',
            backgroundColor: 'var(--oscar-danger-bg)',
            border: '1px solid var(--oscar-danger-border)',
            color: 'var(--oscar-danger-text)',
            fontSize: '0.82rem',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '0.5rem',
          }}
        >
          <span>{ragError}</span>
          <button
            type="button"
            onClick={handleClearRagAnswer}
            className="oscar-btn"
            style={{
              padding: '0.25rem 0.6rem',
              borderRadius: '6px',
              border: '1px solid var(--oscar-danger-border)',
              backgroundColor: 'transparent',
              color: 'var(--oscar-danger-text)',
              fontSize: '0.75rem',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Clear Answer
          </button>
        </div>
      )}

      {ragResponse && (ragResponse.refused || !ragResponse.grounded) && (
        <div
          role="status"
          data-testid="vault-rag-refusal"
          style={{
            padding: '0.85rem',
            borderRadius: '8px',
            backgroundColor: 'var(--oscar-warning-bg)',
            border: '1px solid var(--oscar-warning-border)',
            color: 'var(--oscar-warning-text)',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.45rem',
          }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '0.5rem',
            }}
          >
            <strong style={{ fontSize: '0.88rem' }}>Not Found in Selected Excerpts</strong>
            <button
              type="button"
              data-testid="vault-rag-clear-btn"
              onClick={handleClearRagAnswer}
              className="oscar-btn"
              style={{
                padding: '0.25rem 0.6rem',
                borderRadius: '6px',
                border: '1px solid var(--oscar-warning-border)',
                backgroundColor: 'transparent',
                color: 'var(--oscar-warning-text)',
                fontSize: '0.75rem',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Clear Answer
            </button>
          </div>
          <p style={{ margin: 0, fontSize: '0.82rem', lineHeight: 1.45 }}>{ragResponse.answer}</p>
          <span style={{ fontSize: '0.72rem', opacity: 0.9 }}>
            Model: {ragResponse.modelId} • {ragResponse.durationMs}ms
          </span>
        </div>
      )}

      {ragResponse && !ragResponse.refused && ragResponse.grounded && (
        <div
          data-testid="vault-rag-answer"
          style={{
            padding: '0.9rem',
            borderRadius: '8px',
            backgroundColor: 'var(--oscar-surface-muted)',
            border: '1px solid var(--oscar-border-strong)',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.6rem',
          }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '0.5rem',
            }}
          >
            <strong style={{ fontSize: '0.88rem', color: 'var(--oscar-text)' }}>
              Strict Grounded Answer
            </strong>
            <button
              type="button"
              data-testid="vault-rag-clear-btn"
              onClick={handleClearRagAnswer}
              className="oscar-btn"
              style={{
                padding: '0.25rem 0.6rem',
                borderRadius: '6px',
                border: '1px solid var(--oscar-border-strong)',
                backgroundColor: 'var(--oscar-surface)',
                color: 'var(--oscar-text)',
                fontSize: '0.75rem',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Clear Answer
            </button>
          </div>

          <p
            style={{
              margin: 0,
              fontSize: '0.84rem',
              lineHeight: 1.5,
              color: 'var(--oscar-text)',
            }}
          >
            {ragResponse.answer}
          </p>

          {ragResponse.citations.length > 0 && (
            <div
              data-testid="vault-rag-citations"
              style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}
            >
              {ragResponse.citations.map((citation, idx) => (
                <div
                  key={`${citation.chunkId}-${idx}`}
                  data-testid="vault-rag-citation-chip"
                  style={{
                    padding: '0.5rem 0.7rem',
                    borderRadius: '6px',
                    backgroundColor: 'var(--oscar-surface)',
                    border: '1px solid var(--oscar-border)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.2rem',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '0.45rem',
                      flexWrap: 'wrap',
                    }}
                  >
                    <strong style={{ fontSize: '0.78rem', color: 'var(--oscar-text)' }}>
                      {citation.documentTitle}
                    </strong>
                    <span style={{ fontSize: '0.74rem', color: 'var(--oscar-info-text)' }}>
                      {formatLocationLabel(
                        citation.chapterTitle,
                        citation.pageNumber,
                        citation.paragraphIndex,
                      )}
                    </span>
                  </div>
                  <blockquote
                    style={{
                      margin: 0,
                      fontSize: '0.76rem',
                      color: 'var(--oscar-text-muted)',
                      borderLeft: '2px solid var(--oscar-border-strong)',
                      paddingLeft: '0.5rem',
                    }}
                  >
                    {citation.quote}
                  </blockquote>
                </div>
              ))}
            </div>
          )}

          <span style={{ fontSize: '0.72rem', color: 'var(--oscar-text-muted)' }}>
            Model: {ragResponse.modelId} • {ragResponse.durationMs}ms
          </span>
        </div>
      )}

      {isAnalyzingVision && (
        <div
          role="status"
          data-testid="vault-vision-loading"
          style={{ fontSize: '0.8rem', color: 'var(--oscar-text-muted)' }}
        >
          Rendering single page and analyzing with Gemini Vision...
        </div>
      )}

      {visionError && (
        <div
          role="alert"
          data-testid="vault-vision-error"
          style={{
            padding: '0.65rem 0.85rem',
            borderRadius: '8px',
            backgroundColor: 'var(--oscar-danger-bg)',
            border: '1px solid var(--oscar-danger-border)',
            color: 'var(--oscar-danger-text)',
            fontSize: '0.82rem',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '0.5rem',
          }}
        >
          <span>{visionError}</span>
          <button
            type="button"
            onClick={handleClearVisionResult}
            className="oscar-btn"
            style={{
              padding: '0.25rem 0.6rem',
              borderRadius: '6px',
              border: '1px solid var(--oscar-danger-border)',
              backgroundColor: 'transparent',
              color: 'var(--oscar-danger-text)',
              fontSize: '0.75rem',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Clear
          </button>
        </div>
      )}

      {visionResult && (
        <div
          data-testid="vault-vision-result"
          style={{
            padding: '0.9rem',
            borderRadius: '8px',
            backgroundColor: 'var(--oscar-surface-muted)',
            border: '1px solid var(--oscar-border-strong)',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.5rem',
          }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '0.5rem',
            }}
          >
            <strong style={{ fontSize: '0.88rem', color: 'var(--oscar-text)' }}>
              Vision Analysis — {visionResult.documentTitle} (Page {visionResult.pageNumber})
            </strong>
            <button
              type="button"
              data-testid="vault-vision-clear-btn"
              onClick={handleClearVisionResult}
              className="oscar-btn"
              style={{
                padding: '0.25rem 0.6rem',
                borderRadius: '6px',
                border: '1px solid var(--oscar-border-strong)',
                backgroundColor: 'var(--oscar-surface)',
                color: 'var(--oscar-text)',
                fontSize: '0.75rem',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Clear
            </button>
          </div>

          {visionResult.answer && (
            <p
              style={{
                margin: 0,
                fontSize: '0.84rem',
                lineHeight: 1.5,
                color: 'var(--oscar-text)',
              }}
            >
              {visionResult.answer}
            </p>
          )}

          {visionResult.extractedText && (
            <pre
              style={{
                margin: 0,
                padding: '0.6rem',
                borderRadius: '6px',
                backgroundColor: 'var(--oscar-surface)',
                border: '1px solid var(--oscar-border)',
                color: 'var(--oscar-text)',
                fontSize: '0.78rem',
                whiteSpace: 'pre-wrap',
                fontFamily: 'inherit',
              }}
            >
              {visionResult.extractedText}
            </pre>
          )}

          <span style={{ fontSize: '0.72rem', color: 'var(--oscar-text-muted)' }}>
            Model: {visionResult.modelId} • {visionResult.durationMs}ms
          </span>
        </div>
      )}

      {results.length > 0 && (
        <ul
          data-testid="vault-search-results"
          style={{
            listStyle: 'none',
            margin: 0,
            padding: 0,
            display: 'flex',
            flexDirection: 'column',
            gap: '0.65rem',
          }}
        >
          {results.map((result) => {
            const { chunk } = result;
            const meta = decryptedMetadata[chunk.docId];
            const locationLabel = formatLocationLabel(
              chunk.chapterTitle,
              chunk.pageNumber,
              chunk.paragraphIndex,
            );
            const showVisionButton =
              isPdfDocument(meta, chunk) &&
              chunk.hasImages === true &&
              chunk.pageNumber !== undefined;

            return (
              <li
                key={chunk.id}
                data-testid={`vault-search-result-${chunk.id}`}
                style={{
                  padding: '0.85rem',
                  borderRadius: '8px',
                  border: '1px solid var(--oscar-border)',
                  backgroundColor: 'var(--oscar-surface-muted)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.45rem',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: '0.5rem',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '0.5rem',
                      flexWrap: 'wrap',
                    }}
                  >
                    <strong style={{ fontSize: '0.88rem', color: 'var(--oscar-text)' }}>
                      {chunk.documentTitle}
                    </strong>
                    <span style={{ fontSize: '0.78rem', color: 'var(--oscar-text-muted)' }}>
                      {locationLabel}
                    </span>
                    {chunk.hasImages && (
                      <span
                        data-testid="search-result-has-images-badge"
                        style={{
                          fontSize: '0.72rem',
                          fontWeight: 600,
                          padding: '0.1rem 0.45rem',
                          borderRadius: '9999px',
                          backgroundColor: 'var(--oscar-warning-bg)',
                          border: '1px solid var(--oscar-warning-border)',
                          color: 'var(--oscar-warning-text)',
                        }}
                      >
                        Contains images
                      </span>
                    )}
                  </div>

                  <span
                    style={{
                      fontSize: '0.75rem',
                      fontWeight: 600,
                      color: 'var(--oscar-info-text)',
                    }}
                  >
                    Score: {result.score.toFixed(2)}
                  </span>
                </div>

                <p
                  style={{
                    margin: 0,
                    fontSize: '0.82rem',
                    lineHeight: 1.45,
                    color: 'var(--oscar-text)',
                  }}
                >
                  {result.snippet}
                </p>

                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'flex-end',
                    flexWrap: 'wrap',
                    gap: '0.5rem',
                  }}
                >
                  {showVisionButton && (
                    <button
                      type="button"
                      data-testid={`vision-analyze-btn-${chunk.id}`}
                      disabled={isAnalyzingVision}
                      onClick={() =>
                        setVisionConsentTarget({
                          docId: chunk.docId,
                          documentTitle: chunk.documentTitle,
                          pageNumber: chunk.pageNumber!,
                        })
                      }
                      className="oscar-btn"
                      style={{
                        padding: '0.3rem 0.7rem',
                        borderRadius: '6px',
                        border: '1px solid var(--oscar-border-strong)',
                        backgroundColor: 'var(--oscar-surface)',
                        color: 'var(--oscar-text)',
                        fontSize: '0.76rem',
                        fontWeight: 600,
                        cursor: isAnalyzingVision ? 'not-allowed' : 'pointer',
                      }}
                    >
                      Analyze This Page (Vision)
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() =>
                      onOpenDocument(
                        chunk.docId,
                        chunk.documentTitle,
                        meta?.mimeType ?? 'application/pdf',
                        meta?.fileName,
                      )
                    }
                    className="oscar-btn"
                    style={{
                      padding: '0.3rem 0.7rem',
                      borderRadius: '6px',
                      border: 'none',
                      backgroundColor: 'var(--oscar-primary)',
                      color: 'var(--oscar-primary-text)',
                      fontSize: '0.76rem',
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    Open Document
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {visionConsentTarget && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.65)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '1rem',
            zIndex: 1000,
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="vision-consent-title"
            data-testid="vision-consent-dialog"
            style={{
              backgroundColor: 'var(--oscar-surface)',
              border: '1px solid var(--oscar-border-strong)',
              borderRadius: '12px',
              padding: '1.25rem',
              maxWidth: '460px',
              width: '100%',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.85rem',
              boxShadow: '0 10px 30px rgba(0, 0, 0, 0.45)',
            }}
          >
            <h4
              id="vision-consent-title"
              style={{
                margin: 0,
                fontSize: '1rem',
                fontWeight: 700,
                color: 'var(--oscar-text)',
              }}
            >
              Confirm Single-Page Vision Analysis
            </h4>
            <p
              style={{
                margin: 0,
                fontSize: '0.84rem',
                lineHeight: 1.5,
                color: 'var(--oscar-text-muted)',
              }}
            >
              Only this single page image (
              <strong style={{ color: 'var(--oscar-text)' }}>
                {visionConsentTarget.documentTitle}
              </strong>
              , Page{' '}
              <strong style={{ color: 'var(--oscar-text)' }}>
                {visionConsentTarget.pageNumber}
              </strong>
              ) will be rendered in browser RAM and sent to Gemini Vision. The rest of the document
              remains encrypted and is never uploaded.
            </p>
            <div
              style={{
                display: 'flex',
                justifyContent: 'flex-end',
                gap: '0.6rem',
                flexWrap: 'wrap',
              }}
            >
              <button
                type="button"
                data-testid="vision-consent-cancel-btn"
                onClick={() => setVisionConsentTarget(null)}
                className="oscar-btn"
                style={{
                  padding: '0.45rem 0.85rem',
                  borderRadius: '6px',
                  border: '1px solid var(--oscar-border-strong)',
                  backgroundColor: 'var(--oscar-surface-muted)',
                  color: 'var(--oscar-text)',
                  fontSize: '0.8rem',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="vision-consent-confirm-btn"
                onClick={() => void handleConfirmVisionAnalysis()}
                className="oscar-btn"
                style={{
                  padding: '0.45rem 0.85rem',
                  borderRadius: '6px',
                  border: 'none',
                  backgroundColor: 'var(--oscar-primary)',
                  color: 'var(--oscar-primary-text)',
                  fontSize: '0.8rem',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Confirm & Send Single Page
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
