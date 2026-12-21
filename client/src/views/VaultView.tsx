import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useVaultDocuments } from '../hooks/useVaultDocuments';
import { PdfViewerModal } from '../components/organisms/PdfViewerModal';
import { OcrIntakeModal, type OcrSaveMetadata } from '../components/organisms/OcrIntakeModal';

export interface VaultViewProps {
  hasActiveKey: boolean;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Confidential Document Vault view (v1.5c).
 * Encrypts whole PDFs and metadata client-side with AES-256-GCM before upload,
 * supports collection filtering and search, and renders decrypted PDFs in browser RAM only.
 */
export const VaultView: React.FC<VaultViewProps> = ({ hasActiveKey }) => {
  const {
    filteredDocuments,
    decryptedMetadata,
    undecryptableIds,
    collections,
    selectedCollection,
    setSelectedCollection,
    searchQuery,
    setSearchQuery,
    isLoading,
    isUploading,
    error,
    uploadDocument,
    updateDocumentMetadata,
    deleteDocument,
    decryptDocumentBytes,
  } = useVaultDocuments(hasActiveKey);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [titleInput, setTitleInput] = useState('');
  const [collectionInput, setCollectionInput] = useState('General');
  const [tagsInput, setTagsInput] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [editingDocId, setEditingDocId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editCollection, setEditCollection] = useState('General');
  const [editTags, setEditTags] = useState('');

  const [viewerOpen, setViewerOpen] = useState(false);
  const [viewerTitle, setViewerTitle] = useState('');
  const [viewerMimeType, setViewerMimeType] = useState('application/pdf');
  const [viewerBytes, setViewerBytes] = useState<Uint8Array | null>(null);
  const [viewerLoading, setViewerLoading] = useState(false);
  const [viewerError, setViewerError] = useState<string | null>(null);
  const [ocrModalOpen, setOcrModalOpen] = useState(false);

  const handleCloseViewer = useCallback(() => {
    setViewerOpen(false);
    setViewerMimeType('application/pdf');
    setViewerBytes(null);
    setViewerError(null);
    setViewerLoading(false);
  }, []);

  useEffect(() => {
    if (!hasActiveKey) {
      if (viewerOpen) {
        handleCloseViewer();
      }
      if (ocrModalOpen) {
        setOcrModalOpen(false);
      }
    }
  }, [hasActiveKey, viewerOpen, ocrModalOpen, handleCloseViewer]);

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile) return;

    const tags = tagsInput
      .split(',')
      .map((t) => t.trim())
      .filter((t) => t.length > 0);

    const created = await uploadDocument({
      file: selectedFile,
      title: titleInput,
      collection: collectionInput,
      tags,
    });

    if (created) {
      setSelectedFile(null);
      setTitleInput('');
      setTagsInput('');
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleOcrSave = useCallback(
    async (file: File, metadata: OcrSaveMetadata): Promise<boolean> => {
      const created = await uploadDocument({
        file,
        title: metadata.title,
        collection: metadata.collection,
        tags: metadata.tags,
      });
      return created !== null;
    },
    [uploadDocument],
  );

  const handleOpenViewer = async (
    docId: string,
    docTitle: string,
    docMimeType = 'application/pdf',
  ) => {
    setViewerTitle(docTitle);
    setViewerMimeType(docMimeType);
    setViewerBytes(null);
    setViewerError(null);
    setViewerLoading(true);
    setViewerOpen(true);

    try {
      const bytes = await decryptDocumentBytes(docId);
      setViewerBytes(bytes);
    } catch (err: unknown) {
      setViewerError(
        err instanceof Error ? err.message : 'Failed to decrypt document in browser RAM.',
      );
    } finally {
      setViewerLoading(false);
    }
  };

  const startEditing = (docId: string) => {
    const meta = decryptedMetadata[docId];
    if (!meta) return;
    setEditingDocId(docId);
    setEditTitle(meta.title);
    setEditCollection(meta.collection);
    setEditTags(meta.tags.join(', '));
  };

  const handleSaveEdit = async (e: React.FormEvent, docId: string) => {
    e.preventDefault();
    const tags = editTags
      .split(',')
      .map((t) => t.trim())
      .filter((t) => t.length > 0);
    const ok = await updateDocumentMetadata(docId, {
      title: editTitle,
      collection: editCollection,
      tags,
    });
    if (ok) {
      setEditingDocId(null);
    }
  };

  return (
    <div
      data-testid="vault-view"
      style={{
        maxWidth: '1120px',
        margin: '0 auto',
        padding: '1rem',
        display: 'flex',
        flexDirection: 'column',
        gap: '1.25rem',
        width: '100%',
        boxSizing: 'border-box',
      }}
    >
      <section
        style={{
          backgroundColor: '#ffffff',
          borderRadius: '12px',
          border: '1px solid #e2e8f0',
          padding: '1.25rem',
          boxShadow: '0 1px 3px rgba(15, 23, 42, 0.05)',
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            flexWrap: 'wrap',
            gap: '0.75rem',
            marginBottom: '1rem',
          }}
        >
          <div>
            <h2
              style={{
                margin: '0 0 0.25rem',
                fontSize: '1.15rem',
                fontWeight: 700,
                color: '#0f172a',
              }}
            >
              Confidential Document Vault
            </h2>
            <p style={{ margin: 0, fontSize: '0.84rem', color: '#475569' }}>
              PDFs and OCR text notes are encrypted client-side with AES-256-GCM before leaving your
              browser.
            </p>
          </div>
          <button
            type="button"
            disabled={!hasActiveKey}
            data-testid="vault-scan-ocr-btn"
            onClick={() => setOcrModalOpen(true)}
            className="oscar-btn"
            style={{
              padding: '0.5rem 0.9rem',
              borderRadius: '6px',
              border: '1px solid #1d4ed8',
              backgroundColor: hasActiveKey ? '#eff6ff' : '#f1f5f9',
              color: hasActiveKey ? '#1d4ed8' : '#94a3b8',
              fontWeight: 600,
              fontSize: '0.84rem',
              cursor: hasActiveKey ? 'pointer' : 'not-allowed',
              whiteSpace: 'nowrap',
            }}
          >
            Scan Photo (OCR)
          </button>
        </div>

        {!hasActiveKey && (
          <div
            role="alert"
            data-testid="vault-locked-banner"
            style={{
              padding: '0.85rem 1rem',
              borderRadius: '8px',
              backgroundColor: '#fef2f2',
              border: '1px solid #fecaca',
              color: '#991b1b',
              fontSize: '0.84rem',
              marginBottom: '1rem',
            }}
          >
            Vault is locked. Unlock your DEK or initialize a session key in Privacy Lab / Settings
            to encrypt or view documents.
          </div>
        )}

        {error && (
          <div
            role="alert"
            data-testid="vault-error-banner"
            style={{
              padding: '0.75rem 1rem',
              borderRadius: '8px',
              backgroundColor: '#fef2f2',
              border: '1px solid #fecaca',
              color: '#991b1b',
              fontSize: '0.84rem',
              marginBottom: '1rem',
            }}
          >
            {error}
          </div>
        )}

        <form
          onSubmit={(e) => void handleUploadSubmit(e)}
          aria-label="Upload encrypted PDF"
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
            gap: '0.75rem',
            alignItems: 'end',
          }}
        >
          <div>
            <label
              htmlFor="vault-pdf-file"
              style={{
                display: 'block',
                fontSize: '0.8rem',
                fontWeight: 600,
                color: '#334155',
                marginBottom: '0.25rem',
              }}
            >
              PDF Document
            </label>
            <input
              ref={fileInputRef}
              id="vault-pdf-file"
              type="file"
              accept="application/pdf,.pdf"
              disabled={!hasActiveKey || isUploading}
              onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
              style={{ width: '100%', fontSize: '0.84rem' }}
            />
          </div>

          <div>
            <label
              htmlFor="vault-doc-title"
              style={{
                display: 'block',
                fontSize: '0.8rem',
                fontWeight: 600,
                color: '#334155',
                marginBottom: '0.25rem',
              }}
            >
              Title
            </label>
            <input
              id="vault-doc-title"
              type="text"
              value={titleInput}
              disabled={!hasActiveKey || isUploading}
              onChange={(e) => setTitleInput(e.target.value)}
              placeholder="e.g., Tax Return 2025"
              style={{
                width: '100%',
                padding: '0.5rem 0.65rem',
                borderRadius: '6px',
                border: '1px solid #cbd5e1',
                fontSize: '0.875rem',
              }}
            />
          </div>

          <div>
            <label
              htmlFor="vault-doc-collection"
              style={{
                display: 'block',
                fontSize: '0.8rem',
                fontWeight: 600,
                color: '#334155',
                marginBottom: '0.25rem',
              }}
            >
              Collection
            </label>
            <input
              id="vault-doc-collection"
              type="text"
              value={collectionInput}
              disabled={!hasActiveKey || isUploading}
              onChange={(e) => setCollectionInput(e.target.value)}
              placeholder="General"
              style={{
                width: '100%',
                padding: '0.5rem 0.65rem',
                borderRadius: '6px',
                border: '1px solid #cbd5e1',
                fontSize: '0.875rem',
              }}
            />
          </div>

          <div>
            <label
              htmlFor="vault-doc-tags"
              style={{
                display: 'block',
                fontSize: '0.8rem',
                fontWeight: 600,
                color: '#334155',
                marginBottom: '0.25rem',
              }}
            >
              Tags (comma-separated)
            </label>
            <input
              id="vault-doc-tags"
              type="text"
              value={tagsInput}
              disabled={!hasActiveKey || isUploading}
              onChange={(e) => setTagsInput(e.target.value)}
              placeholder="finance, 2025"
              style={{
                width: '100%',
                padding: '0.5rem 0.65rem',
                borderRadius: '6px',
                border: '1px solid #cbd5e1',
                fontSize: '0.875rem',
              }}
            />
          </div>

          <div>
            <button
              type="submit"
              disabled={!hasActiveKey || !selectedFile || isUploading}
              className="oscar-btn"
              data-testid="vault-upload-btn"
              style={{
                width: '100%',
                padding: '0.55rem 1rem',
                borderRadius: '6px',
                border: 'none',
                backgroundColor:
                  !hasActiveKey || !selectedFile || isUploading ? '#94a3b8' : '#2563eb',
                color: '#ffffff',
                fontWeight: 600,
                fontSize: '0.875rem',
                cursor: !hasActiveKey || !selectedFile || isUploading ? 'not-allowed' : 'pointer',
              }}
            >
              {isUploading ? 'Encrypting & Uploading...' : 'Encrypt & Upload PDF'}
            </button>
          </div>
        </form>
      </section>

      {/* Filter & Search Bar */}
      <section
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '0.75rem',
        }}
      >
        <div
          role="group"
          aria-label="Collection filters"
          style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}
        >
          <button
            type="button"
            aria-pressed={selectedCollection === 'ALL'}
            onClick={() => setSelectedCollection('ALL')}
            style={{
              padding: '0.35rem 0.75rem',
              borderRadius: '9999px',
              border: '1px solid #cbd5e1',
              backgroundColor: selectedCollection === 'ALL' ? '#0f172a' : '#ffffff',
              color: selectedCollection === 'ALL' ? '#ffffff' : '#334155',
              fontSize: '0.8rem',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            All
          </button>
          {collections.map((col) => (
            <button
              key={col}
              type="button"
              aria-pressed={selectedCollection === col}
              onClick={() => setSelectedCollection(col)}
              style={{
                padding: '0.35rem 0.75rem',
                borderRadius: '9999px',
                border: '1px solid #cbd5e1',
                backgroundColor: selectedCollection === col ? '#0f172a' : '#ffffff',
                color: selectedCollection === col ? '#ffffff' : '#334155',
                fontSize: '0.8rem',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              {col}
            </button>
          ))}
        </div>

        <input
          type="search"
          aria-label="Search vault documents"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Search encrypted vault..."
          style={{
            minWidth: '220px',
            padding: '0.45rem 0.75rem',
            borderRadius: '8px',
            border: '1px solid #cbd5e1',
            fontSize: '0.84rem',
          }}
        />
      </section>

      {/* Document Cards */}
      {isLoading ? (
        <div role="status" style={{ padding: '1rem', color: '#475569', fontSize: '0.875rem' }}>
          Loading encrypted vault documents...
        </div>
      ) : filteredDocuments.length === 0 ? (
        <div
          data-testid="vault-empty-state"
          style={{
            padding: '2rem',
            textAlign: 'center',
            backgroundColor: '#ffffff',
            borderRadius: '12px',
            border: '1px dashed #cbd5e1',
            color: '#475569',
            fontSize: '0.875rem',
          }}
        >
          No encrypted documents match the current filter.
        </div>
      ) : (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))',
            gap: '1rem',
          }}
        >
          {filteredDocuments.map((doc) => {
            const meta = decryptedMetadata[doc.id];
            const isUndecryptable = Boolean(undecryptableIds[doc.id]);
            const isEditing = editingDocId === doc.id;

            return (
              <article
                key={doc.id}
                data-testid={`vault-doc-card-${doc.id}`}
                style={{
                  backgroundColor: '#ffffff',
                  borderRadius: '12px',
                  border: '1px solid #e2e8f0',
                  padding: '1rem',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.65rem',
                  boxShadow: '0 1px 3px rgba(15, 23, 42, 0.05)',
                }}
              >
                {isUndecryptable || !meta ? (
                  <div>
                    <strong style={{ color: '#991b1b', fontSize: '0.9rem' }}>
                      🔒 Encrypted Document ({doc.id})
                    </strong>
                    <p style={{ margin: '0.25rem 0 0', fontSize: '0.8rem', color: '#64748b' }}>
                      {isUndecryptable
                        ? 'Cannot decrypt metadata with the active key.'
                        : 'Unlock Vault DEK to decrypt metadata.'}
                    </p>
                  </div>
                ) : isEditing ? (
                  <form
                    onSubmit={(e) => void handleSaveEdit(e, doc.id)}
                    style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}
                  >
                    <input
                      type="text"
                      aria-label="Edit document title"
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      required
                      style={{
                        padding: '0.4rem',
                        borderRadius: '6px',
                        border: '1px solid #cbd5e1',
                      }}
                    />
                    <input
                      type="text"
                      aria-label="Edit document collection"
                      value={editCollection}
                      onChange={(e) => setEditCollection(e.target.value)}
                      required
                      style={{
                        padding: '0.4rem',
                        borderRadius: '6px',
                        border: '1px solid #cbd5e1',
                      }}
                    />
                    <input
                      type="text"
                      aria-label="Edit document tags"
                      value={editTags}
                      onChange={(e) => setEditTags(e.target.value)}
                      placeholder="tag1, tag2"
                      style={{
                        padding: '0.4rem',
                        borderRadius: '6px',
                        border: '1px solid #cbd5e1',
                      }}
                    />
                    <div style={{ display: 'flex', gap: '0.5rem' }}>
                      <button
                        type="submit"
                        style={{
                          padding: '0.35rem 0.75rem',
                          borderRadius: '6px',
                          border: 'none',
                          backgroundColor: '#2563eb',
                          color: '#ffffff',
                          fontWeight: 600,
                          fontSize: '0.8rem',
                          cursor: 'pointer',
                        }}
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingDocId(null)}
                        style={{
                          padding: '0.35rem 0.75rem',
                          borderRadius: '6px',
                          border: '1px solid #cbd5e1',
                          backgroundColor: '#f8fafc',
                          color: '#334155',
                          fontWeight: 600,
                          fontSize: '0.8rem',
                          cursor: 'pointer',
                        }}
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                ) : (
                  <>
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'start',
                        gap: '0.5rem',
                      }}
                    >
                      <h3
                        style={{
                          margin: 0,
                          fontSize: '0.95rem',
                          fontWeight: 700,
                          color: '#0f172a',
                        }}
                      >
                        {meta.title}
                      </h3>
                      <span
                        style={{
                          fontSize: '0.72rem',
                          fontWeight: 600,
                          padding: '0.15rem 0.5rem',
                          borderRadius: '9999px',
                          backgroundColor: '#eff6ff',
                          color: '#1d4ed8',
                          border: '1px solid #bfdbfe',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {meta.collection}
                      </span>
                    </div>

                    <div style={{ fontSize: '0.78rem', color: '#475569' }}>
                      {meta.mimeType === 'text/plain' ? 'OCR Note • ' : 'PDF • '}
                      {meta.fileName} • {formatBytes(meta.sizeBytes)}
                    </div>

                    {meta.tags.length > 0 && (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.3rem' }}>
                        {meta.tags.map((tag) => (
                          <span
                            key={tag}
                            style={{
                              fontSize: '0.72rem',
                              padding: '0.1rem 0.45rem',
                              borderRadius: '4px',
                              backgroundColor: '#f1f5f9',
                              color: '#334155',
                            }}
                          >
                            #{tag}
                          </span>
                        ))}
                      </div>
                    )}
                  </>
                )}

                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    gap: '0.5rem',
                    marginTop: 'auto',
                    paddingTop: '0.25rem',
                  }}
                >
                  {meta && !isUndecryptable && !isEditing && (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleOpenViewer(doc.id, meta.title, meta.mimeType)}
                        className="oscar-btn"
                        style={{
                          padding: '0.35rem 0.7rem',
                          borderRadius: '6px',
                          border: 'none',
                          backgroundColor: '#0f172a',
                          color: '#ffffff',
                          fontSize: '0.78rem',
                          fontWeight: 600,
                          cursor: 'pointer',
                        }}
                      >
                        View (RAM)
                      </button>
                      <button
                        type="button"
                        onClick={() => startEditing(doc.id)}
                        className="oscar-btn"
                        style={{
                          padding: '0.35rem 0.7rem',
                          borderRadius: '6px',
                          border: '1px solid #cbd5e1',
                          backgroundColor: '#ffffff',
                          color: '#334155',
                          fontSize: '0.78rem',
                          fontWeight: 600,
                          cursor: 'pointer',
                        }}
                      >
                        Move / Rename
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => void deleteDocument(doc.id)}
                    className="oscar-btn"
                    style={{
                      padding: '0.35rem 0.7rem',
                      borderRadius: '6px',
                      border: '1px solid #fecaca',
                      backgroundColor: '#fef2f2',
                      color: '#b91c1c',
                      fontSize: '0.78rem',
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    Delete
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <PdfViewerModal
        isOpen={viewerOpen}
        title={viewerTitle}
        mimeType={viewerMimeType}
        decryptedBytes={viewerBytes}
        isLoading={viewerLoading}
        error={viewerError}
        hasActiveKey={hasActiveKey}
        onClose={handleCloseViewer}
      />

      <OcrIntakeModal
        isOpen={ocrModalOpen}
        hasActiveKey={hasActiveKey}
        onClose={() => setOcrModalOpen(false)}
        onSave={handleOcrSave}
      />
    </div>
  );
};
