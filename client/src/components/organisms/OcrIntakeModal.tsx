import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  maskDeterministicPii,
  OCR_DEFAULT_LANGUAGES,
  OCR_SUPPORTED_LANGUAGES,
  type OcrLanguage,
  type PIIType,
} from '@oscar/shared';
import {
  recognizeImageLocally,
  type OcrProgress,
  type OcrRecognizeFn,
} from '../../services/OcrService';

export interface OcrSaveMetadata {
  title?: string;
  collection?: string;
  tags?: string[];
}

export interface OcrIntakeModalProps {
  isOpen: boolean;
  hasActiveKey: boolean;
  onClose: () => void;
  onSave: (file: File, metadata: OcrSaveMetadata) => Promise<boolean>;
  recognizeFn?: OcrRecognizeFn;
}

const LANGUAGE_LABELS: Record<OcrLanguage, string> = {
  'pol+deu+eng': 'Polish + German + English (pol+deu+eng)',
  pol: 'Polish (pol)',
  deu: 'German (deu)',
  eng: 'English (eng)',
};

function buildSafeFileName(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return `${slug || 'ocr-scan'}.txt`;
}

/**
 * Local OCR Photo Intake Modal (v1.5d).
 * Runs Tesseract.js strictly in browser RAM, screens extracted text locally for PII
 * without logging raw values, and saves the reviewed note as an encrypted `text/plain`
 * document in the Confidential Vault.
 */
export const OcrIntakeModal: React.FC<OcrIntakeModalProps> = ({
  isOpen,
  hasActiveKey,
  onClose,
  onSave,
  recognizeFn,
}) => {
  const titleId = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [language, setLanguage] = useState<OcrLanguage>(OCR_DEFAULT_LANGUAGES);
  const [extractedText, setExtractedText] = useState('');
  const [docTitle, setDocTitle] = useState('');
  const [collection, setCollection] = useState('Scanned Notes');
  const [tagsInput, setTagsInput] = useState('ocr');
  const [isProcessing, setIsProcessing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [progress, setProgress] = useState<OcrProgress | null>(null);
  const [error, setError] = useState<string | null>(null);

  const clearState = useCallback(() => {
    setExtractedText('');
    setDocTitle('');
    setCollection('Scanned Notes');
    setTagsInput('ocr');
    setProgress(null);
    setError(null);
    setIsProcessing(false);
    setIsSaving(false);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  }, []);

  const handleClose = useCallback(() => {
    clearState();
    onClose();
  }, [clearState, onClose]);

  useEffect(() => {
    if (!isOpen) {
      clearState();
    }
  }, [isOpen, clearState]);

  useEffect(() => {
    return () => {
      setExtractedText('');
      setProgress(null);
    };
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        handleClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, handleClose]);

  const piiSummary = useMemo(() => {
    if (!extractedText.trim()) {
      return { counts: [] as Array<{ type: PIIType; count: number }>, total: 0, riskLevel: 'NONE' };
    }
    const result = maskDeterministicPii(extractedText);
    const map = new Map<PIIType, number>();
    for (const token of result.tokens) {
      map.set(token.type, (map.get(token.type) ?? 0) + 1);
    }
    const counts = Array.from(map.entries())
      .map(([type, count]) => ({ type, count }))
      .sort((a, b) => a.type.localeCompare(b.type));
    return {
      counts,
      total: result.tokenCount,
      riskLevel: result.riskLevel,
    };
  }, [extractedText]);

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    setError(null);
    setIsProcessing(true);
    setProgress({ status: 'initializing OCR engine', progress: 0 });

    if (!docTitle.trim()) {
      const derived = file.name.replace(/\.[^.]+$/, '').trim();
      if (derived) {
        setDocTitle(derived);
      }
    }

    try {
      const ocrResult = await recognizeImageLocally(file, {
        language,
        recognizeFn,
        onProgress: (p) => setProgress(p),
      });
      setExtractedText(ocrResult.text);
      setProgress({
        status: `Completed locally in ${ocrResult.durationMs} ms`,
        progress: 1,
      });
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : 'Failed to extract text from the selected image.',
      );
      setProgress(null);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    const reviewedText = extractedText.trim();
    if (!reviewedText || !hasActiveKey || isSaving) {
      return;
    }

    setIsSaving(true);
    setError(null);

    try {
      const cleanTitle = docTitle.trim() || 'OCR Scanned Note';
      const safeName = buildSafeFileName(cleanTitle);
      const encoded = new TextEncoder().encode(reviewedText);
      const textFile = new File([encoded], safeName, { type: 'text/plain' });

      const tags = tagsInput
        .split(',')
        .map((t) => t.trim())
        .filter((t) => t.length > 0);

      const saved = await onSave(textFile, {
        title: cleanTitle,
        collection: collection.trim() || 'Scanned Notes',
        tags,
      });

      if (saved) {
        handleClose();
      } else {
        setError('Failed to encrypt and save OCR note to the Vault.');
      }
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : 'Failed to encrypt and save OCR note to the Vault.',
      );
    } finally {
      setIsSaving(false);
    }
  };

  if (!isOpen) {
    return null;
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      data-testid="ocr-intake-modal"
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
          maxWidth: '720px',
          maxHeight: '90vh',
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
            padding: '0.9rem 1.25rem',
            borderBottom: '1px solid #e2e8f0',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '1rem',
          }}
        >
          <div>
            <h2
              id={titleId}
              style={{ margin: 0, fontSize: '1.05rem', fontWeight: 700, color: '#0f172a' }}
            >
              Local Photo OCR Intake
            </h2>
            <p style={{ margin: '0.15rem 0 0', fontSize: '0.78rem', color: '#475569' }}>
              Runs strictly in browser RAM • No image or raw text leaves your device unencrypted
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close OCR intake modal"
            data-testid="close-ocr-modal-btn"
            style={{
              padding: '0.4rem 0.85rem',
              fontSize: '0.8125rem',
              fontWeight: 600,
              color: '#0f172a',
              backgroundColor: '#f1f5f9',
              border: '1px solid #cbd5e1',
              borderRadius: '6px',
              cursor: 'pointer',
            }}
          >
            Close
          </button>
        </div>

        <form
          onSubmit={(e) => void handleSave(e)}
          style={{
            padding: '1.25rem',
            overflowY: 'auto',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.9rem',
          }}
        >
          {error && (
            <div
              role="alert"
              data-testid="ocr-error-banner"
              style={{
                padding: '0.75rem 1rem',
                borderRadius: '8px',
                backgroundColor: '#fef2f2',
                border: '1px solid #fecaca',
                color: '#991b1b',
                fontSize: '0.84rem',
              }}
            >
              {error}
            </div>
          )}

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
              gap: '0.75rem',
            }}
          >
            <div>
              <label
                htmlFor="ocr-language-select"
                style={{
                  display: 'block',
                  fontSize: '0.8rem',
                  fontWeight: 600,
                  color: '#334155',
                  marginBottom: '0.25rem',
                }}
              >
                OCR Language
              </label>
              <select
                id="ocr-language-select"
                data-testid="ocr-language-select"
                value={language}
                disabled={isProcessing || isSaving}
                onChange={(e) => setLanguage(e.target.value as OcrLanguage)}
                style={{
                  width: '100%',
                  padding: '0.5rem 0.65rem',
                  borderRadius: '6px',
                  border: '1px solid #cbd5e1',
                  fontSize: '0.85rem',
                  backgroundColor: '#ffffff',
                }}
              >
                {OCR_SUPPORTED_LANGUAGES.map((lang) => (
                  <option key={lang} value={lang}>
                    {LANGUAGE_LABELS[lang]}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="ocr-image-input"
                style={{
                  display: 'block',
                  fontSize: '0.8rem',
                  fontWeight: 600,
                  color: '#334155',
                  marginBottom: '0.25rem',
                }}
              >
                Photo / Image
              </label>
              <input
                ref={fileInputRef}
                id="ocr-image-input"
                data-testid="ocr-image-input"
                type="file"
                accept="image/*"
                capture="environment"
                disabled={isProcessing || isSaving}
                onChange={(e) => void handleFileChange(e)}
                style={{ width: '100%', fontSize: '0.84rem' }}
              />
            </div>
          </div>

          {progress && (
            <div
              role="status"
              aria-live="polite"
              data-testid="ocr-progress-status"
              style={{
                padding: '0.6rem 0.85rem',
                borderRadius: '6px',
                backgroundColor: '#eff6ff',
                border: '1px solid #bfdbfe',
                color: '#1e40af',
                fontSize: '0.82rem',
              }}
            >
              {progress.status} ({Math.round(Math.min(1, Math.max(0, progress.progress)) * 100)}%)
            </div>
          )}

          {extractedText.trim().length > 0 && (
            <div
              data-testid="ocr-pii-screening"
              style={{
                padding: '0.65rem 0.85rem',
                borderRadius: '8px',
                backgroundColor: piiSummary.total > 0 ? '#fffbeb' : '#f0fdf4',
                border: `1px solid ${piiSummary.total > 0 ? '#fde68a' : '#bbf7d0'}`,
                color: piiSummary.total > 0 ? '#92400e' : '#166534',
                fontSize: '0.8rem',
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                gap: '0.4rem',
              }}
            >
              <strong>
                {piiSummary.total > 0
                  ? `Local PII Screening: ${piiSummary.total} sensitive item(s) detected (${piiSummary.riskLevel})`
                  : 'Local PII Screening: No sensitive PII detected'}
              </strong>
              {piiSummary.counts.map((item) => (
                <span
                  key={item.type}
                  data-testid={`ocr-pii-badge-${item.type}`}
                  style={{
                    padding: '0.1rem 0.45rem',
                    borderRadius: '9999px',
                    backgroundColor: '#fef3c7',
                    border: '1px solid #f59e0b',
                    color: '#78350f',
                    fontWeight: 600,
                    fontSize: '0.72rem',
                  }}
                >
                  {item.type}: {item.count}
                </span>
              ))}
            </div>
          )}

          <div>
            <label
              htmlFor="ocr-extracted-text"
              style={{
                display: 'block',
                fontSize: '0.8rem',
                fontWeight: 600,
                color: '#334155',
                marginBottom: '0.25rem',
              }}
            >
              Extracted Text (Review & Edit before Encrypting)
            </label>
            <textarea
              id="ocr-extracted-text"
              data-testid="ocr-extracted-text"
              rows={7}
              value={extractedText}
              onChange={(e) => setExtractedText(e.target.value)}
              placeholder="Upload a photo to run local OCR, or review extracted text here..."
              disabled={isProcessing || isSaving}
              style={{
                width: '100%',
                boxSizing: 'border-box',
                padding: '0.65rem',
                borderRadius: '6px',
                border: '1px solid #cbd5e1',
                fontSize: '0.86rem',
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                resize: 'vertical',
              }}
            />
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
              gap: '0.75rem',
            }}
          >
            <div>
              <label
                htmlFor="ocr-doc-title"
                style={{
                  display: 'block',
                  fontSize: '0.8rem',
                  fontWeight: 600,
                  color: '#334155',
                  marginBottom: '0.25rem',
                }}
              >
                Note Title
              </label>
              <input
                id="ocr-doc-title"
                type="text"
                value={docTitle}
                onChange={(e) => setDocTitle(e.target.value)}
                placeholder="e.g., Medical Receipt"
                disabled={isSaving}
                style={{
                  width: '100%',
                  boxSizing: 'border-box',
                  padding: '0.45rem 0.65rem',
                  borderRadius: '6px',
                  border: '1px solid #cbd5e1',
                  fontSize: '0.85rem',
                }}
              />
            </div>
            <div>
              <label
                htmlFor="ocr-doc-collection"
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
                id="ocr-doc-collection"
                type="text"
                value={collection}
                onChange={(e) => setCollection(e.target.value)}
                disabled={isSaving}
                style={{
                  width: '100%',
                  boxSizing: 'border-box',
                  padding: '0.45rem 0.65rem',
                  borderRadius: '6px',
                  border: '1px solid #cbd5e1',
                  fontSize: '0.85rem',
                }}
              />
            </div>
            <div>
              <label
                htmlFor="ocr-doc-tags"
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
                id="ocr-doc-tags"
                type="text"
                value={tagsInput}
                onChange={(e) => setTagsInput(e.target.value)}
                disabled={isSaving}
                style={{
                  width: '100%',
                  boxSizing: 'border-box',
                  padding: '0.45rem 0.65rem',
                  borderRadius: '6px',
                  border: '1px solid #cbd5e1',
                  fontSize: '0.85rem',
                }}
              />
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.6rem' }}>
            <button
              type="button"
              data-testid="ocr-discard-btn"
              onClick={clearState}
              disabled={isProcessing || isSaving}
              style={{
                padding: '0.5rem 0.9rem',
                borderRadius: '6px',
                border: '1px solid #cbd5e1',
                backgroundColor: '#f8fafc',
                color: '#334155',
                fontWeight: 600,
                fontSize: '0.84rem',
                cursor: 'pointer',
              }}
            >
              Clear / Discard
            </button>
            <button
              type="submit"
              data-testid="ocr-save-btn"
              disabled={!hasActiveKey || !extractedText.trim() || isProcessing || isSaving}
              style={{
                padding: '0.5rem 1rem',
                borderRadius: '6px',
                border: 'none',
                backgroundColor:
                  !hasActiveKey || !extractedText.trim() || isProcessing || isSaving
                    ? '#94a3b8'
                    : '#2563eb',
                color: '#ffffff',
                fontWeight: 600,
                fontSize: '0.84rem',
                cursor:
                  !hasActiveKey || !extractedText.trim() || isProcessing || isSaving
                    ? 'not-allowed'
                    : 'pointer',
              }}
            >
              {isSaving ? 'Encrypting & Saving...' : 'Encrypt & Save to Vault'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
