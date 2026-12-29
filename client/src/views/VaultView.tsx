import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useVaultDocuments } from '../hooks/useVaultDocuments';
import { PdfViewerModal } from '../components/organisms/PdfViewerModal';
import { VaultSearchPanel } from '../components/organisms/VaultSearchPanel';

export interface VaultViewProps {
  hasActiveKey: boolean;
  isEphemeralMode?: boolean;
  onNavigateToSettings?: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Confidential Document Vault view (v1.5c).
 * Encrypts whole PDF and EPUB documents plus metadata client-side with AES-256-GCM before upload,
 * supports collection filtering and search, and decrypts documents in browser RAM only.
 */
export const VaultView: React.FC<VaultViewProps> = ({
  hasActiveKey,
  isEphemeralMode = false,
  onNavigateToSettings,
}) => {
  const {
    documents,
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
    pendingUploads,
    pendingMetadata,
    isSyncingQueue,
    queueStatus,
    uploadDocument,
    updateDocumentMetadata,
    deleteDocument,
    decryptDocumentBytes,
    retryPendingUpload,
    discardPendingUpload,
  } = useVaultDocuments(hasActiveKey);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isDragActive, setIsDragActive] = useState(false);
  const [titleInput, setTitleInput] = useState('');
  const [collectionInput, setCollectionInput] = useState('General');
  const [tagsInput, setTagsInput] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const isUploadDisabled = !hasActiveKey || isUploading;

  const openFilePicker = () => {
    if (!isUploadDisabled) {
      fileInputRef.current?.click();
    }
  };

  const handleDropzoneKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (isUploadDisabled) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      openFilePicker();
    }
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isUploadDisabled && !isDragActive) {
      setIsDragActive(true);
    }
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
      setIsDragActive(false);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragActive(false);
    if (isUploadDisabled) return;
    const droppedFile = e.dataTransfer?.files?.[0] ?? null;
    if (droppedFile) {
      setSelectedFile(droppedFile);
    }
  };

  const [editingDocId, setEditingDocId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editCollection, setEditCollection] = useState('General');
  const [editTags, setEditTags] = useState('');

  const [viewerOpen, setViewerOpen] = useState(false);
  const [viewerTitle, setViewerTitle] = useState('');
  const [viewerFileName, setViewerFileName] = useState<string | undefined>(undefined);
  const [viewerMimeType, setViewerMimeType] = useState('application/pdf');
  const [viewerBytes, setViewerBytes] = useState<Uint8Array | null>(null);
  const [viewerLoading, setViewerLoading] = useState(false);
  const [viewerError, setViewerError] = useState<string | null>(null);

  const handleCloseViewer = useCallback(() => {
    setViewerOpen(false);
    setViewerFileName(undefined);
    setViewerMimeType('application/pdf');
    setViewerBytes(null);
    setViewerError(null);
    setViewerLoading(false);
  }, []);

  useEffect(() => {
    if (!hasActiveKey && viewerOpen) {
      handleCloseViewer();
    }
  }, [hasActiveKey, viewerOpen, handleCloseViewer]);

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

  const handleOpenViewer = async (
    docId: string,
    docTitle: string,
    docMimeType = 'application/pdf',
    docFileName?: string,
  ) => {
    setViewerTitle(docTitle);
    setViewerFileName(docFileName);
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
          backgroundColor: 'var(--oscar-surface)',
          borderRadius: '12px',
          border: '1px solid var(--oscar-border)',
          padding: '1.25rem',
          boxShadow: '0 1px 3px rgba(15, 23, 42, 0.08)',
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
                color: 'var(--oscar-text)',
              }}
            >
              Confidential Document Vault
            </h2>
            <p style={{ margin: 0, fontSize: '0.84rem', color: 'var(--oscar-text-muted)' }}>
              PDF and EPUB documents are encrypted client-side with AES-256-GCM before leaving your
              browser.
            </p>
          </div>
        </div>

        {isEphemeralMode && (
          <div
            role="status"
            data-testid="ephemeral-key-warning"
            style={{
              padding: '0.85rem 1rem',
              borderRadius: '8px',
              backgroundColor: 'var(--oscar-warning-bg)',
              border: '1px solid var(--oscar-warning-border)',
              color: 'var(--oscar-warning-text)',
              fontSize: '0.84rem',
              marginBottom: '1rem',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '0.75rem',
            }}
          >
            <span>
              <strong>Ephemeral session key active:</strong> Uploads are currently encrypted with a
              temporary key that will be lost when this tab closes. Enroll a hardware key or
              recovery passphrase in Settings before uploading important documents.
            </span>
            {onNavigateToSettings && (
              <button
                type="button"
                onClick={onNavigateToSettings}
                data-testid="ephemeral-go-to-settings-btn"
                className="oscar-btn"
                style={{
                  padding: '0.4rem 0.85rem',
                  borderRadius: '6px',
                  border: '1px solid var(--oscar-warning-border)',
                  backgroundColor: 'var(--oscar-surface)',
                  color: 'var(--oscar-text)',
                  fontSize: '0.8rem',
                  fontWeight: 600,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                Go to Settings
              </button>
            )}
          </div>
        )}

        {!hasActiveKey && (
          <div
            role="alert"
            data-testid="vault-locked-banner"
            style={{
              padding: '0.85rem 1rem',
              borderRadius: '8px',
              backgroundColor: 'var(--oscar-danger-bg)',
              border: '1px solid var(--oscar-danger-border)',
              color: 'var(--oscar-danger-text)',
              fontSize: '0.84rem',
              marginBottom: '1rem',
            }}
          >
            Vault is locked. Unlock your DEK or initialize a session key in Settings to encrypt or
            view documents.
          </div>
        )}

        {error && (
          <div
            role="alert"
            data-testid="vault-error-banner"
            style={{
              padding: '0.75rem 1rem',
              borderRadius: '8px',
              backgroundColor: 'var(--oscar-danger-bg)',
              border: '1px solid var(--oscar-danger-border)',
              color: 'var(--oscar-danger-text)',
              fontSize: '0.84rem',
              marginBottom: '1rem',
            }}
          >
            {error}
          </div>
        )}

        {(pendingUploads.length > 0 || queueStatus) && (
          <section
            aria-label="Offline encrypted upload queue"
            data-testid="offline-upload-queue"
            style={{
              padding: '0.85rem 1rem',
              borderRadius: '8px',
              backgroundColor: 'var(--oscar-warning-bg)',
              border: '1px solid var(--oscar-warning-border)',
              color: 'var(--oscar-warning-text)',
              fontSize: '0.84rem',
              marginBottom: '1rem',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.65rem',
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
              <strong>Offline Upload Queue ({pendingUploads.length} pending)</strong>
              {queueStatus && (
                <span role="status" data-testid="offline-queue-status">
                  {queueStatus}
                </span>
              )}
            </div>

            {pendingUploads.length > 0 && (
              <ul
                style={{
                  listStyle: 'none',
                  margin: 0,
                  padding: 0,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.5rem',
                }}
              >
                {pendingUploads.map((entry) => {
                  const meta = hasActiveKey ? pendingMetadata[entry.id] : undefined;
                  const displayTitle = meta ? meta.title : `Encrypted Upload (${entry.id})`;
                  return (
                    <li
                      key={entry.id}
                      data-testid={`pending-upload-item-${entry.id}`}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: '0.5rem',
                        padding: '0.6rem 0.75rem',
                        borderRadius: '6px',
                        backgroundColor: 'var(--oscar-surface)',
                        border: '1px solid var(--oscar-border)',
                        color: 'var(--oscar-text)',
                      }}
                    >
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.15rem' }}>
                        <span style={{ fontWeight: 600 }}>{displayTitle}</span>
                        <span
                          style={{
                            fontSize: '0.75rem',
                            color: 'var(--oscar-text-muted)',
                          }}
                        >
                          Retries: {entry.retryCount}
                          {entry.lastError ? ` • Last error: ${entry.lastError}` : ''}
                        </span>
                      </div>
                      <div style={{ display: 'flex', gap: '0.45rem' }}>
                        <button
                          type="button"
                          disabled={isSyncingQueue || !hasActiveKey}
                          onClick={() => void retryPendingUpload(entry.id)}
                          className="oscar-btn"
                          style={{
                            padding: '0.35rem 0.7rem',
                            borderRadius: '6px',
                            border: 'none',
                            backgroundColor:
                              isSyncingQueue || !hasActiveKey
                                ? 'var(--oscar-surface-elevated)'
                                : 'var(--oscar-primary)',
                            color:
                              isSyncingQueue || !hasActiveKey
                                ? 'var(--oscar-text-muted)'
                                : 'var(--oscar-primary-text)',
                            fontSize: '0.78rem',
                            fontWeight: 600,
                            cursor: isSyncingQueue || !hasActiveKey ? 'not-allowed' : 'pointer',
                          }}
                        >
                          Retry Sync
                        </button>
                        <button
                          type="button"
                          disabled={isSyncingQueue}
                          onClick={() => void discardPendingUpload(entry.id)}
                          className="oscar-btn"
                          style={{
                            padding: '0.35rem 0.7rem',
                            borderRadius: '6px',
                            border: '1px solid var(--oscar-danger-border)',
                            backgroundColor: 'var(--oscar-danger-bg)',
                            color: 'var(--oscar-danger-text)',
                            fontSize: '0.78rem',
                            fontWeight: 600,
                            cursor: isSyncingQueue ? 'not-allowed' : 'pointer',
                          }}
                        >
                          Discard
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        )}

        <form
          onSubmit={(e) => void handleUploadSubmit(e)}
          aria-label="Upload encrypted document"
          data-testid="vault-upload-form"
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
            gap: '1rem',
            alignItems: 'stretch',
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
            <label
              htmlFor="vault-pdf-file"
              style={{
                position: 'absolute',
                width: '1px',
                height: '1px',
                padding: 0,
                margin: '-1px',
                overflow: 'hidden',
                clip: 'rect(0, 0, 0, 0)',
                whiteSpace: 'nowrap',
                border: 0,
              }}
            >
              PDF or EPUB Document
            </label>
            <input
              ref={fileInputRef}
              id="vault-pdf-file"
              type="file"
              accept="application/pdf,application/epub+zip,.pdf,.epub"
              disabled={isUploadDisabled}
              onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
              style={{
                position: 'absolute',
                width: '1px',
                height: '1px',
                padding: 0,
                margin: '-1px',
                overflow: 'hidden',
                clip: 'rect(0, 0, 0, 0)',
                whiteSpace: 'nowrap',
                border: 0,
              }}
            />
            <div
              role="button"
              tabIndex={isUploadDisabled ? -1 : 0}
              aria-disabled={isUploadDisabled}
              aria-label="Drop PDF or EPUB file here, or click to browse"
              data-testid="vault-dropzone"
              data-drag-active={isDragActive ? 'true' : 'false'}
              onClick={openFilePicker}
              onKeyDown={handleDropzoneKeyDown}
              onDragEnter={handleDragOver}
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              style={{
                flex: 1,
                minHeight: '210px',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                textAlign: 'center',
                gap: '0.5rem',
                padding: '1.5rem 1.25rem',
                borderRadius: '10px',
                border: `2px dashed ${
                  isDragActive
                    ? 'var(--oscar-primary)'
                    : selectedFile
                      ? 'var(--oscar-success-border)'
                      : 'var(--oscar-border-strong)'
                }`,
                backgroundColor: isDragActive
                  ? 'var(--oscar-info-bg)'
                  : selectedFile
                    ? 'var(--oscar-success-bg)'
                    : 'var(--oscar-surface-muted)',
                color: isUploadDisabled ? 'var(--oscar-text-subtle)' : 'var(--oscar-text)',
                cursor: isUploadDisabled ? 'not-allowed' : 'pointer',
                opacity: isUploadDisabled ? 0.65 : 1,
                transition: 'border-color 0.15s ease, background-color 0.15s ease',
              }}
            >
              <span aria-hidden="true" style={{ fontSize: '1.75rem', lineHeight: 1 }}>
                {selectedFile ? '📄' : '☁️'}
              </span>
              {selectedFile ? (
                <>
                  <span
                    data-testid="vault-dropzone-filename"
                    style={{
                      fontSize: '0.9rem',
                      fontWeight: 600,
                      color: 'var(--oscar-text)',
                      wordBreak: 'break-word',
                    }}
                  >
                    {selectedFile.name}
                  </span>
                  <span style={{ fontSize: '0.78rem', color: 'var(--oscar-text-muted)' }}>
                    {formatBytes(selectedFile.size)} • Click or drop to replace
                  </span>
                </>
              ) : (
                <>
                  <span style={{ fontSize: '0.9rem', fontWeight: 600 }}>
                    Drop PDF or EPUB file here, or click to browse
                  </span>
                  <span style={{ fontSize: '0.78rem', color: 'var(--oscar-text-muted)' }}>
                    Accepted formats: .pdf, .epub (encrypted locally with AES-256-GCM)
                  </span>
                </>
              )}
            </div>
          </div>

          <div
            data-testid="vault-upload-fields"
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '0.75rem',
              justifyContent: 'space-between',
              minWidth: 0,
            }}
          >
            <div>
              <label
                htmlFor="vault-doc-title"
                style={{
                  display: 'block',
                  fontSize: '0.8rem',
                  fontWeight: 600,
                  color: 'var(--oscar-text-muted)',
                  marginBottom: '0.25rem',
                }}
              >
                Title
              </label>
              <input
                id="vault-doc-title"
                type="text"
                value={titleInput}
                disabled={isUploadDisabled}
                onChange={(e) => setTitleInput(e.target.value)}
                placeholder="e.g., Tax Return 2025"
                style={{
                  width: '100%',
                  padding: '0.5rem 0.65rem',
                  borderRadius: '6px',
                  border: '1px solid var(--oscar-border-strong)',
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
                  color: 'var(--oscar-text-muted)',
                  marginBottom: '0.25rem',
                }}
              >
                Collection
              </label>
              <input
                id="vault-doc-collection"
                type="text"
                value={collectionInput}
                disabled={isUploadDisabled}
                onChange={(e) => setCollectionInput(e.target.value)}
                placeholder="General"
                style={{
                  width: '100%',
                  padding: '0.5rem 0.65rem',
                  borderRadius: '6px',
                  border: '1px solid var(--oscar-border-strong)',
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
                  color: 'var(--oscar-text-muted)',
                  marginBottom: '0.25rem',
                }}
              >
                Tags (comma-separated)
              </label>
              <input
                id="vault-doc-tags"
                type="text"
                value={tagsInput}
                disabled={isUploadDisabled}
                onChange={(e) => setTagsInput(e.target.value)}
                placeholder="finance, 2025"
                style={{
                  width: '100%',
                  padding: '0.5rem 0.65rem',
                  borderRadius: '6px',
                  border: '1px solid var(--oscar-border-strong)',
                  fontSize: '0.875rem',
                }}
              />
            </div>

            <button
              type="submit"
              disabled={!hasActiveKey || !selectedFile || isUploading}
              className="oscar-btn"
              data-testid="vault-upload-btn"
              style={{
                width: '100%',
                marginTop: '0.25rem',
                padding: '0.6rem 1rem',
                borderRadius: '6px',
                border: 'none',
                backgroundColor:
                  !hasActiveKey || !selectedFile || isUploading
                    ? 'var(--oscar-surface-elevated)'
                    : 'var(--oscar-primary)',
                color:
                  !hasActiveKey || !selectedFile || isUploading
                    ? 'var(--oscar-text-muted)'
                    : 'var(--oscar-primary-text)',
                fontWeight: 600,
                fontSize: '0.875rem',
                cursor: !hasActiveKey || !selectedFile || isUploading ? 'not-allowed' : 'pointer',
              }}
            >
              {isUploading ? 'Encrypting & Uploading...' : 'Encrypt & Upload Document'}
            </button>
          </div>
        </form>
      </section>

      {/* Local BM25 Content Search Panel */}
      <VaultSearchPanel
        hasActiveKey={hasActiveKey}
        documents={documents}
        decryptedMetadata={decryptedMetadata}
        decryptDocumentBytes={decryptDocumentBytes}
        onOpenDocument={(docId, title, mimeType, fileName) => {
          void handleOpenViewer(docId, title, mimeType, fileName);
        }}
      />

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
              border: '1px solid var(--oscar-border-strong)',
              backgroundColor:
                selectedCollection === 'ALL' ? 'var(--oscar-primary)' : 'var(--oscar-surface)',
              color:
                selectedCollection === 'ALL'
                  ? 'var(--oscar-primary-text)'
                  : 'var(--oscar-text-muted)',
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
                border: '1px solid var(--oscar-border-strong)',
                backgroundColor:
                  selectedCollection === col ? 'var(--oscar-primary)' : 'var(--oscar-surface)',
                color:
                  selectedCollection === col
                    ? 'var(--oscar-primary-text)'
                    : 'var(--oscar-text-muted)',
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
            border: '1px solid var(--oscar-border-strong)',
            fontSize: '0.84rem',
          }}
        />
      </section>

      {/* Document Cards */}
      {isLoading ? (
        <div
          role="status"
          style={{ padding: '1rem', color: 'var(--oscar-text-muted)', fontSize: '0.875rem' }}
        >
          Loading encrypted vault documents...
        </div>
      ) : filteredDocuments.length === 0 ? (
        <div
          data-testid="vault-empty-state"
          style={{
            padding: '2rem',
            textAlign: 'center',
            backgroundColor: 'var(--oscar-surface)',
            borderRadius: '12px',
            border: '1px dashed var(--oscar-border-strong)',
            color: 'var(--oscar-text-muted)',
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
                  backgroundColor: 'var(--oscar-surface)',
                  borderRadius: '12px',
                  border: '1px solid var(--oscar-border)',
                  padding: '1rem',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.65rem',
                  boxShadow: '0 1px 3px rgba(15, 23, 42, 0.08)',
                }}
              >
                {isUndecryptable || !meta ? (
                  <div>
                    <strong style={{ color: 'var(--oscar-danger-text)', fontSize: '0.9rem' }}>
                      🔒 Encrypted Document ({doc.id})
                    </strong>
                    <p
                      style={{
                        margin: '0.25rem 0 0',
                        fontSize: '0.8rem',
                        color: 'var(--oscar-text-subtle)',
                      }}
                    >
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
                        border: '1px solid var(--oscar-border-strong)',
                        backgroundColor: 'var(--oscar-surface)',
                        color: 'var(--oscar-text)',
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
                        border: '1px solid var(--oscar-border-strong)',
                        backgroundColor: 'var(--oscar-surface)',
                        color: 'var(--oscar-text)',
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
                        border: '1px solid var(--oscar-border-strong)',
                        backgroundColor: 'var(--oscar-surface)',
                        color: 'var(--oscar-text)',
                      }}
                    />
                    <div style={{ display: 'flex', gap: '0.5rem' }}>
                      <button
                        type="submit"
                        style={{
                          padding: '0.35rem 0.75rem',
                          borderRadius: '6px',
                          border: 'none',
                          backgroundColor: 'var(--oscar-primary)',
                          color: 'var(--oscar-primary-text)',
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
                          border: '1px solid var(--oscar-border-strong)',
                          backgroundColor: 'var(--oscar-surface-muted)',
                          color: 'var(--oscar-text)',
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
                          color: 'var(--oscar-text)',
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
                          backgroundColor: 'var(--oscar-info-bg)',
                          color: 'var(--oscar-info-text)',
                          border: '1px solid var(--oscar-info-border)',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {meta.collection}
                      </span>
                    </div>

                    <div style={{ fontSize: '0.78rem', color: 'var(--oscar-text-muted)' }}>
                      {meta.mimeType === 'application/epub+zip' ? 'EPUB • ' : 'PDF • '}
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
                              backgroundColor: 'var(--oscar-surface-muted)',
                              color: 'var(--oscar-text-muted)',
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
                        onClick={() =>
                          void handleOpenViewer(doc.id, meta.title, meta.mimeType, meta.fileName)
                        }
                        className="oscar-btn"
                        style={{
                          padding: '0.35rem 0.7rem',
                          borderRadius: '6px',
                          border: 'none',
                          backgroundColor: 'var(--oscar-primary)',
                          color: 'var(--oscar-primary-text)',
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
                          border: '1px solid var(--oscar-border-strong)',
                          backgroundColor: 'var(--oscar-surface)',
                          color: 'var(--oscar-text)',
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
                      border: '1px solid var(--oscar-danger-border)',
                      backgroundColor: 'var(--oscar-danger-bg)',
                      color: 'var(--oscar-danger-text)',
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
        fileName={viewerFileName}
        mimeType={viewerMimeType}
        decryptedBytes={viewerBytes}
        isLoading={viewerLoading}
        error={viewerError}
        hasActiveKey={hasActiveKey}
        onClose={handleCloseViewer}
      />
    </div>
  );
};
