import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { DocumentMetadataPayload, EncryptedDocumentEntity } from '@oscar/shared';
import { VaultSearchPanel } from '../../src/components/organisms/VaultSearchPanel';
import { DocumentIndexCache } from '../../src/services/DocumentIndexCache';
import { EpubParserService } from '../../src/services/EpubParserService';
import { PdfParserService } from '../../src/services/PdfParserService';

const DOC_EPUB_ID = 'doc_epub1234567890ab';
const DOC_PDF_ID = 'doc_pdf1234567890abc';

const DOCUMENTS: EncryptedDocumentEntity[] = [
  {
    id: DOC_EPUB_ID,
    encryptedMetadata: { ciphertext: 'c', iv: 'i', authTag: 't', keyId: 'v1' },
    createdAt: '2026-12-27T10:00:00.000Z',
    updatedAt: '2026-12-27T10:00:00.000Z',
  },
  {
    id: DOC_PDF_ID,
    encryptedMetadata: { ciphertext: 'c', iv: 'i', authTag: 't', keyId: 'v1' },
    createdAt: '2026-12-27T11:00:00.000Z',
    updatedAt: '2026-12-27T11:00:00.000Z',
  },
];

const METADATA: Record<string, DocumentMetadataPayload> = {
  [DOC_EPUB_ID]: {
    title: 'Field Guide',
    collection: 'Books',
    tags: [],
    fileName: 'field-guide.epub',
    mimeType: 'application/epub+zip',
    sizeBytes: 1024,
    storagePath: `users/u/vault/blobs/${DOC_EPUB_ID}.enc`,
    createdAt: '2026-12-27T10:00:00.000Z',
    updatedAt: '2026-12-27T10:00:00.000Z',
  },
  [DOC_PDF_ID]: {
    title: 'Audit Report',
    collection: 'Finance',
    tags: [],
    fileName: 'audit.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 2048,
    storagePath: `users/u/vault/blobs/${DOC_PDF_ID}.enc`,
    createdAt: '2026-12-27T11:00:00.000Z',
    updatedAt: '2026-12-27T11:00:00.000Z',
  },
};

describe('VaultSearchPanel', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('indexes lazily on Index & Search, renders result cards with hasImages badge, and opens document', async () => {
    vi.spyOn(DocumentIndexCache, 'get').mockResolvedValue(null);
    const putSpy = vi.spyOn(DocumentIndexCache, 'put').mockResolvedValue(undefined);
    const decryptBytes = vi.fn().mockResolvedValue(new Uint8Array([1, 2, 3]));
    const onOpenDocument = vi.fn();

    vi.spyOn(EpubParserService, 'parse').mockResolvedValue([
      {
        id: `${DOC_EPUB_ID}:ch0:p0`,
        docId: DOC_EPUB_ID,
        documentTitle: 'Field Guide',
        chapterTitle: 'Chapter One',
        paragraphIndex: 0,
        text: 'Detailed map of Kraków old town.',
        hasImages: true,
      },
    ]);
    vi.spyOn(PdfParserService, 'parse').mockResolvedValue([
      {
        id: `${DOC_PDF_ID}:pg2:p1`,
        docId: DOC_PDF_ID,
        documentTitle: 'Audit Report',
        pageNumber: 2,
        paragraphIndex: 1,
        text: 'Quarterly budget review completed.',
        hasImages: false,
      },
    ]);

    render(
      <VaultSearchPanel
        hasActiveKey={true}
        documents={DOCUMENTS}
        decryptedMetadata={METADATA}
        decryptDocumentBytes={decryptBytes}
        onOpenDocument={onOpenDocument}
      />,
    );

    // Lazy: zero decryption before explicit button click
    expect(decryptBytes).not.toHaveBeenCalled();

    fireEvent.change(screen.getByTestId('vault-content-search-input'), {
      target: { value: 'krakow' },
    });
    fireEvent.click(screen.getByTestId('vault-index-and-search-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('vault-search-results')).toBeInTheDocument();
    });

    expect(decryptBytes).toHaveBeenCalledTimes(2);
    expect(putSpy).toHaveBeenCalledTimes(2);
    const resultsList = screen.getByTestId('vault-search-results');
    expect(resultsList).toHaveTextContent('Field Guide');
    expect(screen.getByText('Chapter One • ¶1')).toBeInTheDocument();
    expect(screen.getByTestId('search-result-has-images-badge')).toHaveTextContent(
      'Contains images',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Open Document' }));
    expect(onOpenDocument).toHaveBeenCalledWith(
      DOC_EPUB_ID,
      'Field Guide',
      'application/epub+zip',
      'field-guide.epub',
    );
  });

  it('uses fresh cached index without decrypting bytes and respects scope selector', async () => {
    vi.spyOn(DocumentIndexCache, 'get').mockResolvedValue({
      docId: DOC_PDF_ID,
      version: 1,
      updatedAt: '2026-12-27T11:00:00.000Z',
      chunks: [
        {
          id: `${DOC_PDF_ID}:pg3:p0`,
          docId: DOC_PDF_ID,
          documentTitle: 'Audit Report',
          pageNumber: 3,
          paragraphIndex: 0,
          text: 'Verified München branch compliance.',
          hasImages: false,
        },
      ],
    });
    const decryptBytes = vi.fn();

    render(
      <VaultSearchPanel
        hasActiveKey={true}
        documents={DOCUMENTS}
        decryptedMetadata={METADATA}
        decryptDocumentBytes={decryptBytes}
        onOpenDocument={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByTestId('vault-content-search-scope'), {
      target: { value: DOC_PDF_ID },
    });
    fireEvent.change(screen.getByTestId('vault-content-search-input'), {
      target: { value: 'munchen' },
    });
    fireEvent.click(screen.getByTestId('vault-index-and-search-btn'));

    await waitFor(() => {
      expect(screen.getByText('Page 3 • ¶1')).toBeInTheDocument();
    });
    expect(decryptBytes).not.toHaveBeenCalled();
  });

  it('shows error banner on parse failure and clears index cache on click', async () => {
    vi.spyOn(DocumentIndexCache, 'get').mockResolvedValue(null);
    const clearSpy = vi.spyOn(DocumentIndexCache, 'clear').mockResolvedValue(undefined);
    const decryptBytes = vi.fn().mockRejectedValue(new Error('Blob missing'));

    render(
      <VaultSearchPanel
        hasActiveKey={true}
        documents={[DOCUMENTS[0]]}
        decryptedMetadata={METADATA}
        decryptDocumentBytes={decryptBytes}
        onOpenDocument={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByTestId('vault-content-search-input'), {
      target: { value: 'anything' },
    });
    fireEvent.click(screen.getByTestId('vault-index-and-search-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('vault-search-error')).toHaveTextContent('Blob missing');
    });

    fireEvent.click(screen.getByTestId('clear-index-cache-btn'));
    await waitFor(() => {
      expect(clearSpy).toHaveBeenCalledTimes(1);
    });
  });

  it('re-indexes stale cache, tolerates cache get/put failures, shows empty state, and handles clear error', async () => {
    vi.spyOn(DocumentIndexCache, 'get').mockRejectedValueOnce(new Error('IDB read error'));
    vi.spyOn(DocumentIndexCache, 'put').mockRejectedValueOnce(new Error('Quota exceeded'));
    vi.spyOn(DocumentIndexCache, 'clear').mockRejectedValueOnce(new Error('Clear failed'));
    const decryptBytes = vi.fn().mockResolvedValue(new Uint8Array([1, 2]));

    vi.spyOn(PdfParserService, 'parse').mockResolvedValue([
      {
        id: `${DOC_PDF_ID}:pg1:p0`,
        docId: DOC_PDF_ID,
        documentTitle: 'Audit Report',
        pageNumber: 1,
        paragraphIndex: 0,
        text: 'Nothing matches that term here.',
        hasImages: false,
      },
    ]);

    render(
      <VaultSearchPanel
        hasActiveKey={true}
        documents={[DOCUMENTS[1]]}
        decryptedMetadata={METADATA}
        decryptDocumentBytes={decryptBytes}
        onOpenDocument={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByTestId('vault-content-search-input'), {
      target: { value: 'zzzznomatch' },
    });
    fireEvent.click(screen.getByTestId('vault-index-and-search-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('vault-search-empty')).toBeInTheDocument();
    });
    expect(decryptBytes).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('clear-index-cache-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('vault-search-error')).toHaveTextContent('Clear failed');
    });
  });

  it('handles stale cache timestamps, missing metadata docs, and non-Error parse rejections', async () => {
    vi.spyOn(DocumentIndexCache, 'get').mockResolvedValueOnce({
      docId: DOC_PDF_ID,
      version: 1,
      updatedAt: 'invalid-date',
      chunks: [],
    });
    const decryptBytes = vi.fn().mockRejectedValueOnce('raw string failure');

    render(
      <VaultSearchPanel
        hasActiveKey={true}
        documents={[DOCUMENTS[1]]}
        decryptedMetadata={METADATA}
        decryptDocumentBytes={decryptBytes}
        onOpenDocument={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByTestId('vault-content-search-input'), {
      target: { value: 'test' },
    });
    fireEvent.click(screen.getByTestId('vault-index-and-search-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('vault-search-error')).toHaveTextContent(
        'Failed to parse document',
      );
    });
  });

  it('renders paragraph-only location when neither chapterTitle nor pageNumber is set and guards empty submit', async () => {
    vi.spyOn(DocumentIndexCache, 'get').mockResolvedValueOnce({
      docId: DOC_PDF_ID,
      version: 1,
      updatedAt: '2026-12-27T11:00:00.000Z',
      chunks: [
        {
          id: `${DOC_PDF_ID}:plain:p4`,
          docId: DOC_PDF_ID,
          documentTitle: 'Audit Report',
          paragraphIndex: 4,
          text: 'Plain paragraph without chapter or page.',
        },
      ],
    });

    const { container } = render(
      <VaultSearchPanel
        hasActiveKey={true}
        documents={[DOCUMENTS[1]]}
        decryptedMetadata={METADATA}
        decryptDocumentBytes={vi.fn()}
        onOpenDocument={vi.fn()}
      />,
    );

    // Submitting empty query is a no-op
    fireEvent.submit(container.querySelector('form')!);
    expect(screen.queryByTestId('vault-search-results')).not.toBeInTheDocument();

    fireEvent.change(screen.getByTestId('vault-content-search-input'), {
      target: { value: 'paragraph' },
    });
    fireEvent.click(screen.getByTestId('vault-index-and-search-btn'));

    await waitFor(() => {
      expect(screen.getByText('¶5')).toBeInTheDocument();
    });
  });

  it('handles zero target documents when scope references an unavailable docId', async () => {
    render(
      <VaultSearchPanel
        hasActiveKey={true}
        documents={[]}
        decryptedMetadata={{}}
        decryptDocumentBytes={vi.fn()}
        onOpenDocument={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByTestId('vault-content-search-input'), {
      target: { value: 'query' },
    });
    fireEvent.submit(screen.getByTestId('vault-content-search-input').closest('form')!);

    await waitFor(() => {
      expect(screen.getByTestId('vault-search-empty')).toBeInTheDocument();
    });
  });
});
