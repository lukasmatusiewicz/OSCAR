import React, { useEffect, useId, useState } from 'react';

export interface PdfViewerModalProps {
  isOpen: boolean;
  title: string;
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
 * - For `text/plain` (OCR notes): decodes UTF-8 bytes safely in browser RAM and clears
 *   the decoded text on close, unmount, or Vault Lock.
 */
export const PdfViewerModal: React.FC<PdfViewerModalProps> = ({
  isOpen,
  title,
  mimeType = 'application/pdf',
  decryptedBytes,
  isLoading = false,
  error = null,
  hasActiveKey,
  onClose,
}) => {
  const titleId = useId();
  const isTextDocument = mimeType === 'text/plain';
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [decodedText, setDecodedText] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen && !hasActiveKey) {
      onClose();
    }
  }, [isOpen, hasActiveKey, onClose]);

  useEffect(() => {
    if (!isOpen || !hasActiveKey || !decryptedBytes) {
      setBlobUrl(null);
      setDecodedText(null);
      return;
    }

    if (isTextDocument) {
      setBlobUrl(null);
      const text = new TextDecoder().decode(decryptedBytes);
      setDecodedText(text);
      return () => {
        setDecodedText(null);
      };
    }

    setDecodedText(null);
    const blob = new Blob([decryptedBytes as BlobPart], { type: 'application/pdf' });
    const createdUrl = URL.createObjectURL(blob);
    setBlobUrl(createdUrl);

    return () => {
      URL.revokeObjectURL(createdUrl);
      setBlobUrl(null);
    };
  }, [isOpen, hasActiveKey, decryptedBytes, isTextDocument]);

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
        backgroundColor: 'rgba(15, 23, 42, 0.72)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '1rem',
      }}
    >
      <div
        style={{
          width: '100%',
          maxWidth: '960px',
          height: '85vh',
          backgroundColor: '#ffffff',
          borderRadius: '12px',
          border: '1px solid #cbd5e1',
          boxShadow: '0 24px 48px rgba(15, 23, 42, 0.25)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            padding: '0.85rem 1.25rem',
            borderBottom: '1px solid #e2e8f0',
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
                color: '#0f172a',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {title}
            </h2>
            <p style={{ margin: '0.15rem 0 0', fontSize: '0.75rem', color: '#475569' }}>
              {isTextDocument
                ? 'Decrypted in browser RAM only • Cleared on close or Vault Lock'
                : 'Decrypted in browser RAM only • Blob URL revoked on close or Vault Lock'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close PDF viewer"
            data-testid="close-pdf-viewer-btn"
            className="oscar-btn"
            style={{
              padding: '0.45rem 0.9rem',
              fontSize: '0.8125rem',
              fontWeight: 600,
              color: '#0f172a',
              backgroundColor: '#f1f5f9',
              border: '1px solid #cbd5e1',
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
            backgroundColor: '#f8fafc',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            overflow: 'hidden',
          }}
        >
          {isLoading ? (
            <div role="status" style={{ fontSize: '0.9rem', color: '#334155', fontWeight: 500 }}>
              {isTextDocument
                ? 'Decrypting text note in browser RAM...'
                : 'Decrypting PDF in browser RAM...'}
            </div>
          ) : error ? (
            <div
              role="alert"
              style={{
                padding: '1rem',
                maxWidth: '420px',
                borderRadius: '8px',
                backgroundColor: '#fef2f2',
                border: '1px solid #fecaca',
                color: '#991b1b',
                fontSize: '0.875rem',
              }}
            >
              {error}
            </div>
          ) : isTextDocument && decodedText !== null ? (
            <pre
              data-testid="ocr-text-preview"
              style={{
                width: '100%',
                height: '100%',
                margin: 0,
                padding: '1.25rem',
                boxSizing: 'border-box',
                overflow: 'auto',
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                fontSize: '0.875rem',
                color: '#0f172a',
                backgroundColor: '#ffffff',
              }}
            >
              {decodedText}
            </pre>
          ) : blobUrl ? (
            <iframe
              title={`PDF Preview: ${title}`}
              src={blobUrl}
              data-testid="pdf-viewer-iframe"
              style={{ width: '100%', height: '100%', border: 'none' }}
            />
          ) : (
            <div style={{ fontSize: '0.875rem', color: '#64748b' }}>
              {isTextDocument ? 'No text content available.' : 'No PDF content available.'}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
