import React, { useEffect, useId, useState } from 'react';

export interface PdfViewerModalProps {
  isOpen: boolean;
  title: string;
  fileName?: string;
  mimeType?: string;
  decryptedBytes: Uint8Array | null;
  isLoading?: boolean;
  error?: string | null;
  hasActiveKey: boolean;
  onClose: () => void;
}

/**
 * Browser-RAM Document Viewer modal (v1.5c / v1.5d).
 * - For `application/pdf`: creates an ephemeral Blob URL strictly in browser memory and
 *   revokes it immediately on close, unmount, or Vault Lock (`hasActiveKey === false`).
 * - For `application/epub+zip`: creates an ephemeral Blob URL and renders a safe
 *   RAM-decrypted download link, revoking the Blob URL on close, unmount, or Vault Lock.
 */
export const PdfViewerModal: React.FC<PdfViewerModalProps> = ({
  isOpen,
  title,
  fileName,
  mimeType = 'application/pdf',
  decryptedBytes,
  isLoading = false,
  error = null,
  hasActiveKey,
  onClose,
}) => {
  const titleId = useId();
  const isEpubDocument = mimeType === 'application/epub+zip';
  const [blobUrl, setBlobUrl] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen && !hasActiveKey) {
      onClose();
    }
  }, [isOpen, hasActiveKey, onClose]);

  useEffect(() => {
    if (!isOpen || !hasActiveKey || !decryptedBytes) {
      setBlobUrl(null);
      return;
    }

    const blobType = isEpubDocument ? 'application/epub+zip' : 'application/pdf';
    const blob = new Blob([decryptedBytes as BlobPart], { type: blobType });
    const createdUrl = URL.createObjectURL(blob);
    setBlobUrl(createdUrl);

    return () => {
      URL.revokeObjectURL(createdUrl);
      setBlobUrl(null);
    };
  }, [isOpen, hasActiveKey, decryptedBytes, isEpubDocument]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose]);

  if (!isOpen || !hasActiveKey) {
    return null;
  }

  const trimmedFileName = fileName?.trim();
  const fallbackBase = title.trim().replace(/[^a-zA-Z0-9._-]+/g, '_') || 'document';
  const safeDownloadName = trimmedFileName
    ? trimmedFileName.toLowerCase().endsWith('.epub')
      ? trimmedFileName
      : `${trimmedFileName}.epub`
    : `${fallbackBase}.epub`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      data-testid="pdf-viewer-modal"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1100,
        backgroundColor: 'var(--oscar-overlay)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '1rem',
      }}
    >
      <div
        style={{
          width: '100%',
          maxWidth: isEpubDocument ? '560px' : '960px',
          height: isEpubDocument ? 'auto' : '85vh',
          minHeight: isEpubDocument ? '280px' : undefined,
          backgroundColor: 'var(--oscar-surface)',
          borderRadius: '12px',
          border: '1px solid var(--oscar-border-strong)',
          boxShadow: '0 24px 48px rgba(15, 23, 42, 0.35)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            padding: '0.85rem 1.25rem',
            borderBottom: '1px solid var(--oscar-border)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '1rem',
          }}
        >
          <div style={{ minWidth: 0 }}>
            <h2
              id={titleId}
              style={{
                margin: 0,
                fontSize: '1rem',
                fontWeight: 700,
                color: 'var(--oscar-text)',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {title}
            </h2>
            <p
              style={{
                margin: '0.15rem 0 0',
                fontSize: '0.75rem',
                color: 'var(--oscar-text-muted)',
              }}
            >
              Decrypted in browser RAM only • Blob URL revoked on close or Vault Lock
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close document viewer"
            data-testid="close-pdf-viewer-btn"
            className="oscar-btn"
            style={{
              padding: '0.45rem 0.9rem',
              fontSize: '0.8125rem',
              fontWeight: 600,
              color: 'var(--oscar-text)',
              backgroundColor: 'var(--oscar-surface-muted)',
              border: '1px solid var(--oscar-border-strong)',
              borderRadius: '6px',
              cursor: 'pointer',
              flexShrink: 0,
            }}
          >
            Close
          </button>
        </div>

        <div
          style={{
            flex: 1,
            backgroundColor: 'var(--oscar-bg)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            overflow: 'hidden',
            padding: isEpubDocument ? '2rem 1.5rem' : 0,
          }}
        >
          {isLoading ? (
            <div
              role="status"
              style={{ fontSize: '0.9rem', color: 'var(--oscar-text-muted)', fontWeight: 500 }}
            >
              {isEpubDocument
                ? 'Decrypting EPUB in browser RAM...'
                : 'Decrypting PDF in browser RAM...'}
            </div>
          ) : error ? (
            <div
              role="alert"
              style={{
                padding: '1rem',
                maxWidth: '420px',
                borderRadius: '8px',
                backgroundColor: 'var(--oscar-danger-bg)',
                border: '1px solid var(--oscar-danger-border)',
                color: 'var(--oscar-danger-text)',
                fontSize: '0.875rem',
              }}
            >
              {error}
            </div>
          ) : isEpubDocument && blobUrl ? (
            <div
              data-testid="epub-download-panel"
              style={{
                textAlign: 'center',
                maxWidth: '440px',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: '0.85rem',
              }}
            >
              <p
                style={{
                  margin: 0,
                  fontSize: '0.9rem',
                  color: 'var(--oscar-text)',
                  lineHeight: 1.5,
                }}
              >
                Browsers cannot natively preview EPUB e-books inline. Your file has been decrypted
                in browser memory and is ready for local download.
              </p>
              <p style={{ margin: 0, fontSize: '0.78rem', color: 'var(--oscar-text-muted)' }}>
                File: <strong>{safeDownloadName}</strong>
              </p>
              <a
                href={blobUrl}
                download={safeDownloadName}
                data-testid="epub-download-link"
                className="oscar-btn"
                style={{
                  display: 'inline-block',
                  padding: '0.6rem 1.15rem',
                  borderRadius: '8px',
                  backgroundColor: 'var(--oscar-primary)',
                  color: 'var(--oscar-primary-text)',
                  textDecoration: 'none',
                  fontSize: '0.875rem',
                  fontWeight: 600,
                }}
              >
                Download Decrypted EPUB
              </a>
            </div>
          ) : blobUrl ? (
            <iframe
              title={`PDF Preview: ${title}`}
              src={blobUrl}
              data-testid="pdf-viewer-iframe"
              style={{ width: '100%', height: '100%', border: 'none' }}
            />
          ) : (
            <div style={{ fontSize: '0.875rem', color: 'var(--oscar-text-subtle)' }}>
              {isEpubDocument ? 'No EPUB content available.' : 'No PDF content available.'}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
