import React, { useCallback, useState } from 'react';
import type {
  ChunkSearchResult,
  DocumentChunk,
  DocumentIndex,
  DocumentMetadataPayload,
  EncryptedDocumentEntity,
} from '@oscar/shared';
import { DocumentIndexCache } from '../../services/DocumentIndexCache';
import { EpubParserService } from '../../services/EpubParserService';
import { searchChunksBm25 } from '../../services/LocalBm25Search';
import { PdfParserService } from '../../services/PdfParserService';

export interface VaultSearchPanelProps {
  hasActiveKey: boolean;
  documents: EncryptedDocumentEntity[];
  decryptedMetadata: Record<string, DocumentMetadataPayload>;
  decryptDocumentBytes: (docId: string) => Promise<Uint8Array>;
  onOpenDocument: (docId: string, title: string, mimeType: string, fileName?: string) => void;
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

/**
 * Local Zero-Knowledge Document Content Search Panel (Step A1).
 * Lazily decrypts, parses (EPUB / PDF), caches AES-256-GCM encrypted chunks
 * in IndexedDB, and ranks results client-side with BM25.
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
  const [isSearching, setIsSearching] = useState(false);
  const [progressText, setProgressText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<ChunkSearchResult[]>([]);
  const [hasRunSearch, setHasRunSearch] = useState(false);

  const searchableDocs = documents.filter((doc) => Boolean(decryptedMetadata[doc.id]));

  const handleIndexAndSearch = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      const trimmedQuery = query.trim();
      if (!hasActiveKey || !trimmedQuery || isSearching) {
        return;
      }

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

      const collectedChunks: DocumentChunk[] = [];
      const failedDocs: string[] = [];

      try {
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
    [
      decryptDocumentBytes,
      decryptedMetadata,
      hasActiveKey,
      isSearching,
      query,
      scope,
      searchableDocs,
    ],
  );

  const handleClearCache = useCallback(async () => {
    setError(null);
    try {
      await DocumentIndexCache.clear();
      setProgressText('Encrypted local index cache cleared.');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to clear index cache.');
    }
  }, []);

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

        <button
          type="submit"
          data-testid="vault-index-and-search-btn"
          disabled={
            !hasActiveKey || isSearching || query.trim().length === 0 || searchableDocs.length === 0
          }
          className="oscar-btn"
          style={{
            padding: '0.5rem 0.95rem',
            borderRadius: '6px',
            border: 'none',
            backgroundColor:
              !hasActiveKey ||
              isSearching ||
              query.trim().length === 0 ||
              searchableDocs.length === 0
                ? 'var(--oscar-surface-elevated)'
                : 'var(--oscar-primary)',
            color:
              !hasActiveKey ||
              isSearching ||
              query.trim().length === 0 ||
              searchableDocs.length === 0
                ? 'var(--oscar-text-muted)'
                : 'var(--oscar-primary-text)',
            fontSize: '0.84rem',
            fontWeight: 600,
            cursor:
              !hasActiveKey ||
              isSearching ||
              query.trim().length === 0 ||
              searchableDocs.length === 0
                ? 'not-allowed'
                : 'pointer',
          }}
        >
          {isSearching ? 'Searching...' : 'Index & Search'}
        </button>
      </form>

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
            const locationLabel = chunk.chapterTitle
              ? `${chunk.chapterTitle} • ¶${chunk.paragraphIndex + 1}`
              : chunk.pageNumber !== undefined
                ? `Page ${chunk.pageNumber} • ¶${chunk.paragraphIndex + 1}`
                : `¶${chunk.paragraphIndex + 1}`;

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

                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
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
    </section>
  );
};
