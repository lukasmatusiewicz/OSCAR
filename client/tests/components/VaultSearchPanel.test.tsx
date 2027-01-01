import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { DocumentMetadataPayload, EncryptedDocumentEntity } from '@oscar/shared';
import { VaultSearchPanel } from '../../src/components/organisms/VaultSearchPanel';
import { DocumentIndexCache } from '../../src/services/DocumentIndexCache';
import * as EmbedClient from '../../src/services/EmbedClient';
import { EpubParserService } from '../../src/services/EpubParserService';
import { PdfParserService } from '../../src/services/PdfParserService';
import * as RagClient from '../../src/services/RagClient';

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

  describe('Strict Grounded RAG (Step A2)', () => {
    it('shows accessible Classic/AI mode toggle before searching, defaults to Classic with zero AI calls, and shows Free Tier disclosure only in AI mode', async () => {
      vi.spyOn(DocumentIndexCache, 'get').mockResolvedValue({
        docId: DOC_PDF_ID,
        version: 1,
        updatedAt: '2026-12-27T11:00:00.000Z',
        chunks: [
          {
            id: `${DOC_PDF_ID}:pg1:p0`,
            docId: DOC_PDF_ID,
            documentTitle: 'Audit Report',
            pageNumber: 1,
            paragraphIndex: 0,
            text: 'Alpha quarterly summary.',
            hasImages: false,
          },
        ],
      });
      const ragSpy = vi.spyOn(RagClient, 'askGroundedRag');

      render(
        <VaultSearchPanel
          hasActiveKey={true}
          documents={[DOCUMENTS[1]]}
          decryptedMetadata={METADATA}
          decryptDocumentBytes={vi.fn()}
          onOpenDocument={vi.fn()}
        />,
      );

      // Toggle is visible BEFORE searching and defaults to Classic
      const toggleGroup = screen.getByRole('group', { name: /search mode/i });
      expect(toggleGroup).toBeInTheDocument();
      const classicBtn = screen.getByTestId('vault-search-mode-classic');
      const aiBtn = screen.getByTestId('vault-search-mode-ai');
      expect(classicBtn).toHaveAttribute('aria-pressed', 'true');
      expect(aiBtn).toHaveAttribute('aria-pressed', 'false');
      expect(screen.queryByTestId('vault-ai-mode-disclosure')).not.toBeInTheDocument();
      expect(screen.queryByTestId('vault-ask-rag-btn')).not.toBeInTheDocument();

      // Submitting in Classic mode runs local BM25 only with zero AI calls
      fireEvent.change(screen.getByTestId('vault-content-search-input'), {
        target: { value: 'alpha' },
      });
      fireEvent.click(screen.getByTestId('vault-index-and-search-btn'));
      await waitFor(() => {
        expect(screen.getByTestId('vault-search-results')).toBeInTheDocument();
      });
      expect(ragSpy).not.toHaveBeenCalled();

      // Switching to AI mode shows honest Free Tier & PII masking disclosure AND dedicated AI question form WITHOUT auto-calling AI
      fireEvent.click(aiBtn);
      expect(classicBtn).toHaveAttribute('aria-pressed', 'false');
      expect(aiBtn).toHaveAttribute('aria-pressed', 'true');
      const disclosure = screen.getByTestId('vault-ai-mode-disclosure');
      expect(disclosure).toHaveTextContent(/top matched excerpts/i);
      expect(disclosure).toHaveTextContent(/Tier-1 PII masking/i);
      expect(disclosure).toHaveTextContent(/Gemini API Free Tier/i);
      expect(disclosure).toHaveTextContent(/improve its models/i);
      expect(disclosure).toHaveTextContent(/Paid Tier/i);
      expect(disclosure).toHaveTextContent(/does not use submitted prompts to improve its models/i);
      expect(disclosure).toHaveTextContent(/masks detected PII before sending excerpts/i);
      expect(screen.getByLabelText('Question for AI')).toBeInTheDocument();
      const askAiBtn = screen.getByTestId('vault-ask-rag-btn');
      expect(askAiBtn).toHaveTextContent('Ask AI');
      // Disabled when aiQuestion is empty even though excerpts are matched
      expect(askAiBtn).toBeDisabled();
      expect(ragSpy).not.toHaveBeenCalled();

      // Top Search button still runs local BM25 only in AI mode (zero AI calls)
      fireEvent.change(screen.getByTestId('vault-content-search-input'), {
        target: { value: 'alpha' },
      });
      fireEvent.click(screen.getByTestId('vault-index-and-search-btn'));
      await waitFor(() => {
        expect(screen.getByTestId('vault-search-results')).toBeInTheDocument();
        expect(classicBtn).not.toBeDisabled();
      });
      expect(ragSpy).not.toHaveBeenCalled();

      // Switching back to Classic hides disclosure and dedicated AI question form
      fireEvent.click(classicBtn);
      expect(classicBtn).toHaveAttribute('aria-pressed', 'true');
      expect(screen.queryByTestId('vault-ai-mode-disclosure')).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Question for AI')).not.toBeInTheDocument();
      expect(screen.queryByTestId('vault-ask-rag-btn')).not.toBeInTheDocument();
    });

    it('keeps Ask AI disabled and does not call AI when AI mode search matches zero excerpts', async () => {
      vi.spyOn(DocumentIndexCache, 'get').mockResolvedValue({
        docId: DOC_PDF_ID,
        version: 1,
        updatedAt: '2026-12-27T11:00:00.000Z',
        chunks: [
          {
            id: `${DOC_PDF_ID}:pg1:p0`,
            docId: DOC_PDF_ID,
            documentTitle: 'Audit Report',
            pageNumber: 1,
            paragraphIndex: 0,
            text: 'Unrelated content only.',
            hasImages: false,
          },
        ],
      });
      const ragSpy = vi.spyOn(RagClient, 'askGroundedRag');

      render(
        <VaultSearchPanel
          hasActiveKey={true}
          documents={[DOCUMENTS[1]]}
          decryptedMetadata={METADATA}
          decryptDocumentBytes={vi.fn()}
          onOpenDocument={vi.fn()}
        />,
      );

      fireEvent.click(screen.getByTestId('vault-search-mode-ai'));
      fireEvent.change(screen.getByTestId('vault-ai-question-input'), {
        target: { value: 'What does it say?' },
      });
      // Still disabled before any excerpts are matched
      expect(screen.getByTestId('vault-ask-rag-btn')).toBeDisabled();

      fireEvent.change(screen.getByTestId('vault-content-search-input'), {
        target: { value: 'zzzznomatch' },
      });
      fireEvent.click(screen.getByTestId('vault-index-and-search-btn'));

      await waitFor(() => {
        expect(screen.getByTestId('vault-search-empty')).toBeInTheDocument();
      });
      expect(screen.getByTestId('vault-ask-rag-btn')).toBeDisabled();
      fireEvent.submit(screen.getByTestId('vault-ai-question-form'));
      expect(ragSpy).not.toHaveBeenCalled();
    });

    it('caps sent excerpts to top 5 (each <= 2000 chars), sends dedicated aiQuestion, renders grounded answer + citation chips, and clears on Clear Answer', async () => {
      const longText = `alpha ${'x'.repeat(2500)}`;
      const sevenChunks = Array.from({ length: 7 }, (_, i) => ({
        id: `${DOC_PDF_ID}:pg${i + 1}:p0`,
        docId: DOC_PDF_ID,
        documentTitle: 'Audit Report',
        pageNumber: i + 1,
        paragraphIndex: i,
        text: i === 0 ? longText : `alpha finding number ${i + 1}`,
        hasImages: false,
      }));

      vi.spyOn(DocumentIndexCache, 'get').mockResolvedValue({
        docId: DOC_PDF_ID,
        version: 1,
        updatedAt: '2026-12-27T11:00:00.000Z',
        chunks: sevenChunks,
      });

      const ragSpy = vi.spyOn(RagClient, 'askGroundedRag').mockResolvedValue({
        answer: 'Alpha findings appear across the report.',
        grounded: true,
        refused: false,
        citations: [
          {
            chunkId: sevenChunks[0].id,
            documentTitle: 'Audit Report',
            pageNumber: 1,
            paragraphIndex: 0,
            quote: 'alpha finding number 2',
          },
          {
            chunkId: `${DOC_EPUB_ID}:ch0:p2`,
            documentTitle: 'Field Guide',
            chapterTitle: 'Chapter Two',
            paragraphIndex: 2,
            quote: 'alpha summary quote',
          },
        ],
        modelId: 'gemini-2.5-flash',
        durationMs: 185,
        provenance: 'GEMINI_FLASH',
      });

      render(
        <VaultSearchPanel
          hasActiveKey={true}
          documents={[DOCUMENTS[1]]}
          decryptedMetadata={METADATA}
          decryptDocumentBytes={vi.fn()}
          onOpenDocument={vi.fn()}
        />,
      );

      fireEvent.click(screen.getByTestId('vault-search-mode-ai'));
      fireEvent.change(screen.getByTestId('vault-content-search-input'), {
        target: { value: 'alpha' },
      });
      fireEvent.click(screen.getByTestId('vault-index-and-search-btn'));

      await waitFor(() => {
        expect(screen.getByTestId('vault-search-results')).toBeInTheDocument();
      });
      // Top Search did NOT call AI
      expect(ragSpy).not.toHaveBeenCalled();

      // Enter a distinct question in the dedicated "Question for AI" input and click Ask AI
      fireEvent.change(screen.getByLabelText('Question for AI'), {
        target: { value: '  Summarize the key alpha findings?  ' },
      });
      fireEvent.click(screen.getByTestId('vault-ask-rag-btn'));

      await waitFor(() => {
        expect(screen.getByTestId('vault-rag-answer')).toBeInTheDocument();
      });

      expect(ragSpy).toHaveBeenCalledTimes(1);
      const sentRequest = ragSpy.mock.calls[0][0];
      expect(sentRequest.question).toBe('Summarize the key alpha findings?');
      expect(sentRequest.chunks).toHaveLength(5);
      for (const c of sentRequest.chunks) {
        expect(c.text.length).toBeLessThanOrEqual(2000);
      }

      const answerEl = screen.getByTestId('vault-rag-answer');
      expect(answerEl).toHaveTextContent('Alpha findings appear across the report.');
      expect(answerEl).toHaveTextContent('gemini-2.5-flash');
      expect(answerEl).toHaveTextContent('185ms');

      const chips = screen.getAllByTestId('vault-rag-citation-chip');
      expect(chips).toHaveLength(2);
      expect(chips[0]).toHaveTextContent('Audit Report');
      expect(chips[0]).toHaveTextContent('Page 1 • ¶1');
      expect(chips[0]).toHaveTextContent('alpha finding number 2');
      expect(chips[1]).toHaveTextContent('Field Guide');
      expect(chips[1]).toHaveTextContent('Chapter Two • ¶3');
      expect(chips[1]).toHaveTextContent('alpha summary quote');

      fireEvent.click(screen.getByTestId('vault-rag-clear-btn'));
      expect(screen.queryByTestId('vault-rag-answer')).not.toBeInTheDocument();
    });

    it('renders "Not Found in Selected Excerpts" refusal state when refused is true and clears on new search', async () => {
      vi.spyOn(DocumentIndexCache, 'get').mockResolvedValue({
        docId: DOC_PDF_ID,
        version: 1,
        updatedAt: '2026-12-27T11:00:00.000Z',
        chunks: [
          {
            id: `${DOC_PDF_ID}:pg1:p0`,
            docId: DOC_PDF_ID,
            documentTitle: 'Audit Report',
            pageNumber: 1,
            paragraphIndex: 0,
            text: 'Compliance summary for quarterly review.',
            hasImages: false,
          },
        ],
      });

      vi.spyOn(RagClient, 'askGroundedRag').mockResolvedValue({
        answer: 'Not found in the selected excerpts.',
        grounded: false,
        refused: true,
        citations: [],
        modelId: 'gemini-2.5-flash',
        durationMs: 92,
        provenance: 'GEMINI_FLASH',
      });

      render(
        <VaultSearchPanel
          hasActiveKey={true}
          documents={[DOCUMENTS[1]]}
          decryptedMetadata={METADATA}
          decryptDocumentBytes={vi.fn()}
          onOpenDocument={vi.fn()}
        />,
      );

      fireEvent.click(screen.getByTestId('vault-search-mode-ai'));
      fireEvent.change(screen.getByTestId('vault-content-search-input'), {
        target: { value: 'compliance' },
      });
      fireEvent.click(screen.getByTestId('vault-index-and-search-btn'));
      await waitFor(() => {
        expect(screen.getByTestId('vault-search-results')).toBeInTheDocument();
      });

      fireEvent.change(screen.getByTestId('vault-ai-question-input'), {
        target: { value: 'What is the CEO salary?' },
      });
      fireEvent.click(screen.getByTestId('vault-ask-rag-btn'));
      await waitFor(() => {
        expect(screen.getByTestId('vault-rag-refusal')).toHaveTextContent(
          'Not Found in Selected Excerpts',
        );
      });

      // Starting a new search in Classic mode immediately clears the previous RAG refusal/answer
      fireEvent.click(screen.getByTestId('vault-search-mode-classic'));
      fireEvent.click(screen.getByTestId('vault-index-and-search-btn'));
      expect(screen.queryByTestId('vault-rag-refusal')).not.toBeInTheDocument();
      await waitFor(() => {
        expect(screen.getByTestId('vault-search-results')).toBeInTheDocument();
      });
    });

    it('renders 503 error banner when askGroundedRag rejects', async () => {
      vi.spyOn(DocumentIndexCache, 'get').mockResolvedValue({
        docId: DOC_PDF_ID,
        version: 1,
        updatedAt: '2026-12-27T11:00:00.000Z',
        chunks: [
          {
            id: `${DOC_PDF_ID}:pg1:p0`,
            docId: DOC_PDF_ID,
            documentTitle: 'Audit Report',
            pageNumber: 1,
            paragraphIndex: 0,
            text: 'Quarterly revenue totals.',
            hasImages: false,
          },
        ],
      });

      vi.spyOn(RagClient, 'askGroundedRag').mockRejectedValue(
        new RagClient.RagClientError('Gemini unavailable', 503, 'AI_UNAVAILABLE'),
      );

      render(
        <VaultSearchPanel
          hasActiveKey={true}
          documents={[DOCUMENTS[1]]}
          decryptedMetadata={METADATA}
          decryptDocumentBytes={vi.fn()}
          onOpenDocument={vi.fn()}
        />,
      );

      fireEvent.click(screen.getByTestId('vault-search-mode-ai'));
      fireEvent.change(screen.getByTestId('vault-content-search-input'), {
        target: { value: 'revenue' },
      });
      fireEvent.click(screen.getByTestId('vault-index-and-search-btn'));
      await waitFor(() => {
        expect(screen.getByTestId('vault-search-results')).toBeInTheDocument();
      });

      fireEvent.change(screen.getByTestId('vault-ai-question-input'), {
        target: { value: 'What are the totals?' },
      });
      fireEvent.click(screen.getByTestId('vault-ask-rag-btn'));
      await waitFor(() => {
        expect(screen.getByTestId('vault-rag-error')).toHaveTextContent('Gemini unavailable');
      });
    });
  });

  describe('Per-page Vision Consent Flow (Step A2)', () => {
    it('shows Vision button ONLY on PDF cards with hasImages === true, cancels cleanly, and sends strictly after confirm', async () => {
      vi.spyOn(DocumentIndexCache, 'get').mockImplementation(async (docId: string) => {
        if (docId === DOC_EPUB_ID) {
          return {
            docId: DOC_EPUB_ID,
            version: 1,
            updatedAt: '2026-12-27T10:00:00.000Z',
            chunks: [
              {
                id: `${DOC_EPUB_ID}:ch0:p0`,
                docId: DOC_EPUB_ID,
                documentTitle: 'Field Guide',
                chapterTitle: 'Intro',
                paragraphIndex: 0,
                text: 'Diagram overview in EPUB.',
                hasImages: true,
              },
            ],
          };
        }
        return {
          docId: DOC_PDF_ID,
          version: 1,
          updatedAt: '2026-12-27T11:00:00.000Z',
          chunks: [
            {
              id: `${DOC_PDF_ID}:pg1:p0`,
              docId: DOC_PDF_ID,
              documentTitle: 'Audit Report',
              pageNumber: 1,
              paragraphIndex: 0,
              text: 'Diagram without image flag.',
              hasImages: false,
            },
            {
              id: `${DOC_PDF_ID}:pg4:p0`,
              docId: DOC_PDF_ID,
              documentTitle: 'Audit Report',
              pageNumber: 4,
              paragraphIndex: 0,
              text: 'Diagram chart embedded in PDF.',
              hasImages: true,
            },
          ],
        };
      });

      const decryptBytes = vi.fn().mockResolvedValue(new Uint8Array([9, 8, 7]));
      const renderSpy = vi.spyOn(PdfParserService, 'renderPageToPngBase64').mockResolvedValue({
        imageBase64: 'QUJDRA==',
        imageMimeType: 'image/png',
      });
      const visionSpy = vi.spyOn(RagClient, 'analyzeVisionPage').mockResolvedValue({
        extractedText: 'Chart Q4: +12%',
        answer: 'The chart shows a 12% increase in Q4.',
        documentTitle: 'Audit Report',
        pageNumber: 4,
        modelId: 'gemini-2.5-flash',
        durationMs: 250,
      });

      render(
        <VaultSearchPanel
          hasActiveKey={true}
          documents={DOCUMENTS}
          decryptedMetadata={METADATA}
          decryptDocumentBytes={decryptBytes}
          onOpenDocument={vi.fn()}
        />,
      );

      fireEvent.change(screen.getByTestId('vault-content-search-input'), {
        target: { value: 'diagram' },
      });
      fireEvent.click(screen.getByTestId('vault-index-and-search-btn'));

      await waitFor(() => {
        expect(screen.getByTestId('vault-search-results')).toBeInTheDocument();
      });

      // Vision button ONLY on PDF card with hasImages === true
      expect(
        screen.queryByTestId(`vision-analyze-btn-${DOC_EPUB_ID}:ch0:p0`),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByTestId(`vision-analyze-btn-${DOC_PDF_ID}:pg1:p0`),
      ).not.toBeInTheDocument();
      const visionBtn = screen.getByTestId(`vision-analyze-btn-${DOC_PDF_ID}:pg4:p0`);
      expect(visionBtn).toHaveTextContent('Analyze This Page (Vision)');

      // Open consent dialog -> Cancel triggers zero decryption/render/network calls
      fireEvent.click(visionBtn);
      const dialog = screen.getByTestId('vision-consent-dialog');
      expect(dialog).toHaveAttribute('role', 'dialog');
      expect(dialog).toHaveAttribute('aria-modal', 'true');
      expect(dialog).toHaveTextContent('Audit Report');
      expect(dialog).toHaveTextContent('Page 4');

      fireEvent.click(screen.getByTestId('vision-consent-cancel-btn'));
      expect(screen.queryByTestId('vision-consent-dialog')).not.toBeInTheDocument();
      expect(decryptBytes).not.toHaveBeenCalled();
      expect(renderSpy).not.toHaveBeenCalled();
      expect(visionSpy).not.toHaveBeenCalled();

      // Re-open consent dialog -> Confirm triggers decrypt -> render -> analyzeVisionPage
      fireEvent.click(visionBtn);
      fireEvent.click(screen.getByTestId('vision-consent-confirm-btn'));

      await waitFor(() => {
        expect(screen.getByTestId('vault-vision-result')).toBeInTheDocument();
      });

      expect(decryptBytes).toHaveBeenCalledTimes(1);
      expect(decryptBytes).toHaveBeenCalledWith(DOC_PDF_ID);
      expect(renderSpy).toHaveBeenCalledTimes(1);
      expect(renderSpy).toHaveBeenCalledWith(new Uint8Array([9, 8, 7]), 4);
      expect(visionSpy).toHaveBeenCalledWith({
        documentTitle: 'Audit Report',
        pageNumber: 4,
        imageMimeType: 'image/png',
        imageBase64: 'QUJDRA==',
        question: 'diagram',
        consentConfirmed: true,
      });

      const resultCard = screen.getByTestId('vault-vision-result');
      expect(resultCard).toHaveTextContent('Chart Q4: +12%');
      expect(resultCard).toHaveTextContent('The chart shows a 12% increase in Q4.');
      expect(resultCard).toHaveTextContent('gemini-2.5-flash');
      expect(resultCard).toHaveTextContent('250ms');

      fireEvent.click(screen.getByTestId('vault-vision-clear-btn'));
      expect(screen.queryByTestId('vault-vision-result')).not.toBeInTheDocument();
    });

    it('shows error banner when Vision analysis fails', async () => {
      vi.spyOn(DocumentIndexCache, 'get').mockResolvedValue({
        docId: DOC_PDF_ID,
        version: 1,
        updatedAt: '2026-12-27T11:00:00.000Z',
        chunks: [
          {
            id: `${DOC_PDF_ID}:pg2:p0`,
            docId: DOC_PDF_ID,
            documentTitle: 'Audit Report',
            pageNumber: 2,
            paragraphIndex: 0,
            text: 'Embedded table image.',
            hasImages: true,
          },
        ],
      });
      vi.spyOn(PdfParserService, 'renderPageToPngBase64').mockResolvedValue({
        imageBase64: 'QUJDRA==',
        imageMimeType: 'image/png',
      });
      vi.spyOn(RagClient, 'analyzeVisionPage').mockRejectedValue(
        new RagClient.RagClientError('Vision quota exceeded', 503, 'AI_UNAVAILABLE'),
      );

      render(
        <VaultSearchPanel
          hasActiveKey={true}
          documents={[DOCUMENTS[1]]}
          decryptedMetadata={METADATA}
          decryptDocumentBytes={vi.fn().mockResolvedValue(new Uint8Array([1, 2]))}
          onOpenDocument={vi.fn()}
        />,
      );

      fireEvent.change(screen.getByTestId('vault-content-search-input'), {
        target: { value: 'table' },
      });
      fireEvent.click(screen.getByTestId('vault-index-and-search-btn'));
      await waitFor(() =>
        expect(screen.getByTestId(`vision-analyze-btn-${DOC_PDF_ID}:pg2:p0`)).toBeInTheDocument(),
      );

      fireEvent.click(screen.getByTestId(`vision-analyze-btn-${DOC_PDF_ID}:pg2:p0`));
      fireEvent.click(screen.getByTestId('vision-consent-confirm-btn'));

      await waitFor(() => {
        expect(screen.getByTestId('vault-vision-error')).toHaveTextContent('Vision quota exceeded');
      });

      fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
      expect(screen.queryByTestId('vault-vision-error')).not.toBeInTheDocument();
    });

    it('handles non-Error rejections in RAG and Vision flows and forwards chapterTitle to RAG', async () => {
      vi.spyOn(DocumentIndexCache, 'get').mockResolvedValue({
        docId: DOC_EPUB_ID,
        version: 1,
        updatedAt: '2026-12-27T10:00:00.000Z',
        chunks: [
          {
            id: `${DOC_EPUB_ID}:ch1:p0`,
            docId: DOC_EPUB_ID,
            documentTitle: 'Field Guide',
            chapterTitle: 'Safety Chapter',
            paragraphIndex: 0,
            text: 'Safety checklist details for field teams.',
            hasImages: false,
          },
        ],
      });
      const ragSpy = vi.spyOn(RagClient, 'askGroundedRag').mockRejectedValue('rag string err');

      render(
        <VaultSearchPanel
          hasActiveKey={true}
          documents={[DOCUMENTS[0]]}
          decryptedMetadata={METADATA}
          decryptDocumentBytes={vi.fn()}
          onOpenDocument={vi.fn()}
        />,
      );

      fireEvent.click(screen.getByTestId('vault-search-mode-ai'));
      fireEvent.change(screen.getByTestId('vault-content-search-input'), {
        target: { value: 'safety' },
      });
      fireEvent.click(screen.getByTestId('vault-index-and-search-btn'));
      await waitFor(() => {
        expect(screen.getByTestId('vault-search-results')).toBeInTheDocument();
      });

      fireEvent.change(screen.getByTestId('vault-ai-question-input'), {
        target: { value: 'What safety steps apply?' },
      });
      fireEvent.click(screen.getByTestId('vault-ask-rag-btn'));
      await waitFor(() => {
        expect(screen.getByTestId('vault-rag-error')).toHaveTextContent(
          'Strict grounded AI request failed.',
        );
      });
      expect(ragSpy.mock.calls[0][0].chunks[0].chapterTitle).toBe('Safety Chapter');
    });
  });

  describe('Direct Ask AI on selected document', () => {
    it('enables Ask AI when scope !== ALL and question is non-empty without prior Search, keeps disabled for ALL, and makes zero automatic AI calls', async () => {
      const ragSpy = vi.spyOn(RagClient, 'askGroundedRag');

      render(
        <VaultSearchPanel
          hasActiveKey={true}
          documents={DOCUMENTS}
          decryptedMetadata={METADATA}
          decryptDocumentBytes={vi.fn()}
          onOpenDocument={vi.fn()}
        />,
      );

      fireEvent.click(screen.getByTestId('vault-search-mode-ai'));
      const disclosure = screen.getByTestId('vault-ai-mode-disclosure');
      expect(disclosure).toHaveTextContent(/select a specific document and click/i);

      const askBtn = screen.getByTestId('vault-ask-rag-btn');
      const questionInput = screen.getByTestId('vault-ai-question-input');
      const scopeSelect = screen.getByTestId('vault-content-search-scope');

      // With scope === 'ALL' and no prior Search, Ask AI stays disabled even with a question
      fireEvent.change(questionInput, { target: { value: 'Summarize this document' } });
      expect(askBtn).toBeDisabled();

      // Selecting a specific document enables Ask AI immediately without prior Search
      fireEvent.change(scopeSelect, { target: { value: DOC_PDF_ID } });
      expect(askBtn).toBeEnabled();

      // Clearing the question disables Ask AI again
      fireEvent.change(questionInput, { target: { value: '   ' } });
      expect(askBtn).toBeDisabled();

      // Zero automatic AI calls before explicit submit
      expect(ragSpy).not.toHaveBeenCalled();
    });

    it('indexes and ranks selected document on direct Ask AI submit and calls askGroundedRag', async () => {
      vi.spyOn(DocumentIndexCache, 'get').mockResolvedValue(null);
      const putSpy = vi.spyOn(DocumentIndexCache, 'put').mockResolvedValue(undefined);
      const decryptBytes = vi.fn().mockResolvedValue(new Uint8Array([1, 2, 3]));
      vi.spyOn(PdfParserService, 'parse').mockResolvedValue([
        {
          id: `${DOC_PDF_ID}:pg1:p0`,
          docId: DOC_PDF_ID,
          documentTitle: 'Audit Report',
          pageNumber: 1,
          paragraphIndex: 0,
          text: 'General introduction and background notes.',
          hasImages: false,
        },
        {
          id: `${DOC_PDF_ID}:pg2:p0`,
          docId: DOC_PDF_ID,
          documentTitle: 'Audit Report',
          pageNumber: 2,
          paragraphIndex: 0,
          text: 'Compliance deadline is March 31 for all teams.',
          hasImages: false,
        },
      ]);
      const ragSpy = vi.spyOn(RagClient, 'askGroundedRag').mockResolvedValue({
        answer: 'The compliance deadline is March 31.',
        grounded: true,
        refused: false,
        citations: [],
        modelId: 'gemini-2.5-flash',
        durationMs: 120,
        provenance: 'GEMINI_FLASH',
      });

      render(
        <VaultSearchPanel
          hasActiveKey={true}
          documents={DOCUMENTS}
          decryptedMetadata={METADATA}
          decryptDocumentBytes={decryptBytes}
          onOpenDocument={vi.fn()}
        />,
      );

      fireEvent.click(screen.getByTestId('vault-search-mode-ai'));
      fireEvent.change(screen.getByTestId('vault-content-search-scope'), {
        target: { value: DOC_PDF_ID },
      });
      fireEvent.change(screen.getByTestId('vault-ai-question-input'), {
        target: { value: 'When is the compliance deadline?' },
      });
      expect(ragSpy).not.toHaveBeenCalled();

      fireEvent.click(screen.getByTestId('vault-ask-rag-btn'));

      await waitFor(() => {
        expect(screen.getByTestId('vault-rag-answer')).toBeInTheDocument();
      });

      expect(decryptBytes).toHaveBeenCalledTimes(1);
      expect(decryptBytes).toHaveBeenCalledWith(DOC_PDF_ID);
      expect(putSpy).toHaveBeenCalledTimes(1);
      expect(ragSpy).toHaveBeenCalledTimes(1);
      expect(ragSpy.mock.calls[0][0].question).toBe('When is the compliance deadline?');
      // BM25 ranked the matching compliance chunk into the sent excerpts
      expect(ragSpy.mock.calls[0][0].chunks[0].chunkId).toBe(`${DOC_PDF_ID}:pg2:p0`);
    });

    it('falls back to the first 5 chunks when BM25 yields zero keyword matches on direct Ask AI', async () => {
      const sevenChunks = Array.from({ length: 7 }, (_, i) => ({
        id: `${DOC_PDF_ID}:pg${i + 1}:p0`,
        docId: DOC_PDF_ID,
        documentTitle: 'Audit Report',
        pageNumber: i + 1,
        paragraphIndex: i,
        text: `Quarterly financial observation number ${i + 1}.`,
        hasImages: false,
      }));
      vi.spyOn(DocumentIndexCache, 'get').mockResolvedValue({
        docId: DOC_PDF_ID,
        version: 1,
        updatedAt: '2026-12-27T11:00:00.000Z',
        chunks: sevenChunks,
      });
      const decryptBytes = vi.fn();
      const ragSpy = vi.spyOn(RagClient, 'askGroundedRag').mockResolvedValue({
        answer: 'Summary of the first five sections.',
        grounded: true,
        refused: false,
        citations: [],
        modelId: 'gemini-2.5-flash',
        durationMs: 140,
        provenance: 'GEMINI_FLASH',
      });

      render(
        <VaultSearchPanel
          hasActiveKey={true}
          documents={DOCUMENTS}
          decryptedMetadata={METADATA}
          decryptDocumentBytes={decryptBytes}
          onOpenDocument={vi.fn()}
        />,
      );

      fireEvent.click(screen.getByTestId('vault-search-mode-ai'));
      fireEvent.change(screen.getByTestId('vault-content-search-scope'), {
        target: { value: DOC_PDF_ID },
      });
      fireEvent.change(screen.getByTestId('vault-ai-question-input'), {
        target: { value: 'Summarize zzzznomatch' },
      });
      fireEvent.click(screen.getByTestId('vault-ask-rag-btn'));

      await waitFor(() => {
        expect(screen.getByTestId('vault-rag-answer')).toBeInTheDocument();
      });

      // Used fresh cached index without decrypting bytes
      expect(decryptBytes).not.toHaveBeenCalled();
      expect(ragSpy).toHaveBeenCalledTimes(1);
      const sentChunks = ragSpy.mock.calls[0][0].chunks;
      expect(sentChunks).toHaveLength(5);
      expect(sentChunks.map((c) => c.chunkId)).toEqual(sevenChunks.slice(0, 5).map((c) => c.id));
    });

    it('re-indexes when existing results are from a different document than selected scope', async () => {
      vi.spyOn(DocumentIndexCache, 'get').mockImplementation(async (docId: string) => {
        if (docId === DOC_EPUB_ID) {
          return {
            docId: DOC_EPUB_ID,
            version: 1,
            updatedAt: '2026-12-27T10:00:00.000Z',
            chunks: [
              {
                id: `${DOC_EPUB_ID}:ch0:p0`,
                docId: DOC_EPUB_ID,
                documentTitle: 'Field Guide',
                chapterTitle: 'Intro',
                paragraphIndex: 0,
                text: 'Guide topic overview.',
                hasImages: false,
              },
            ],
          };
        }
        return {
          docId: DOC_PDF_ID,
          version: 1,
          updatedAt: '2026-12-27T11:00:00.000Z',
          chunks: [
            {
              id: `${DOC_PDF_ID}:pg1:p0`,
              docId: DOC_PDF_ID,
              documentTitle: 'Audit Report',
              pageNumber: 1,
              paragraphIndex: 0,
              text: 'Audit revenue summary.',
              hasImages: false,
            },
          ],
        };
      });
      const ragSpy = vi.spyOn(RagClient, 'askGroundedRag').mockResolvedValue({
        answer: 'Audit answer.',
        grounded: true,
        refused: false,
        citations: [],
        modelId: 'gemini-2.5-flash',
        durationMs: 95,
        provenance: 'GEMINI_FLASH',
      });

      render(
        <VaultSearchPanel
          hasActiveKey={true}
          documents={DOCUMENTS}
          decryptedMetadata={METADATA}
          decryptDocumentBytes={vi.fn()}
          onOpenDocument={vi.fn()}
        />,
      );

      // Search EPUB first
      fireEvent.change(screen.getByTestId('vault-content-search-scope'), {
        target: { value: DOC_EPUB_ID },
      });
      fireEvent.change(screen.getByTestId('vault-content-search-input'), {
        target: { value: 'guide' },
      });
      fireEvent.click(screen.getByTestId('vault-index-and-search-btn'));
      await waitFor(() => {
        expect(screen.getByTestId('vault-search-results')).toBeInTheDocument();
      });

      // Switch to AI mode and select PDF without re-running Search
      fireEvent.click(screen.getByTestId('vault-search-mode-ai'));
      fireEvent.change(screen.getByTestId('vault-content-search-scope'), {
        target: { value: DOC_PDF_ID },
      });
      fireEvent.change(screen.getByTestId('vault-ai-question-input'), {
        target: { value: 'What is the revenue?' },
      });
      fireEvent.click(screen.getByTestId('vault-ask-rag-btn'));

      await waitFor(() => {
        expect(screen.getByTestId('vault-rag-answer')).toBeInTheDocument();
      });
      expect(ragSpy.mock.calls[0][0].chunks[0].chunkId).toBe(`${DOC_PDF_ID}:pg1:p0`);
    });
  });

  describe('Hybrid Semantic Search (v2.1)', () => {
    it('makes zero /api/embed calls in Classic mode even when worker is configured', async () => {
      vi.spyOn(EmbedClient, 'isNerWorkerConfigured').mockReturnValue(true);
      const embedSpy = vi.spyOn(EmbedClient, 'embedTextsInBatches');
      vi.spyOn(DocumentIndexCache, 'get').mockResolvedValue({
        docId: DOC_PDF_ID,
        version: 1,
        updatedAt: '2026-12-27T11:00:00.000Z',
        chunks: [
          {
            id: `${DOC_PDF_ID}:pg1:p0`,
            docId: DOC_PDF_ID,
            documentTitle: 'Audit Report',
            pageNumber: 1,
            paragraphIndex: 0,
            text: 'Classic local BM25 only paragraph.',
            hasImages: false,
          },
        ],
      });

      render(
        <VaultSearchPanel
          hasActiveKey={true}
          documents={[DOCUMENTS[1]]}
          decryptedMetadata={METADATA}
          decryptDocumentBytes={vi.fn()}
          onOpenDocument={vi.fn()}
        />,
      );

      fireEvent.change(screen.getByTestId('vault-content-search-input'), {
        target: { value: 'classic' },
      });
      fireEvent.click(screen.getByTestId('vault-index-and-search-btn'));

      await waitFor(() => {
        expect(screen.getByTestId('vault-search-results')).toBeInTheDocument();
      });

      expect(embedSpy).not.toHaveBeenCalled();
      expect(screen.queryByTestId('semantic-fallback-note')).not.toBeInTheDocument();
    });

    it('computes and caches passage embeddings for legacy cached index in AI mode and ranks with hybrid RRF', async () => {
      vi.spyOn(EmbedClient, 'isNerWorkerConfigured').mockReturnValue(true);
      const putSpy = vi.spyOn(DocumentIndexCache, 'put').mockResolvedValue(undefined);
      vi.spyOn(DocumentIndexCache, 'get').mockResolvedValue({
        docId: DOC_PDF_ID,
        version: 1,
        updatedAt: '2026-12-27T11:00:00.000Z',
        chunks: [
          {
            id: `${DOC_PDF_ID}:pg1:p0`,
            docId: DOC_PDF_ID,
            documentTitle: 'Audit Report',
            pageNumber: 1,
            paragraphIndex: 0,
            text: 'Unrelated office furniture inventory list.',
            hasImages: false,
          },
          {
            id: `${DOC_PDF_ID}:pg2:p0`,
            docId: DOC_PDF_ID,
            documentTitle: 'Audit Report',
            pageNumber: 2,
            paragraphIndex: 0,
            text: 'Vehicle coverage extension and premium schedule.',
            hasImages: false,
          },
        ],
      });

      const embedSpy = vi
        .spyOn(EmbedClient, 'embedTextsInBatches')
        .mockImplementation(async (_texts, mode) => {
          if (mode === 'passage') {
            return {
              embeddings: [
                [0, 1],
                [0.98, 0.02],
              ],
              modelId: 'Xenova/multilingual-e5-small',
              dimension: 2,
              durationMs: 30,
            };
          }
          return {
            embeddings: [[1, 0]],
            modelId: 'Xenova/multilingual-e5-small',
            dimension: 2,
            durationMs: 12,
          };
        });

      render(
        <VaultSearchPanel
          hasActiveKey={true}
          documents={[DOCUMENTS[1]]}
          decryptedMetadata={METADATA}
          decryptDocumentBytes={vi.fn()}
          onOpenDocument={vi.fn()}
        />,
      );

      fireEvent.click(screen.getByTestId('vault-search-mode-ai'));
      fireEvent.change(screen.getByTestId('vault-content-search-input'), {
        target: { value: 'car insurance' },
      });
      fireEvent.click(screen.getByTestId('vault-index-and-search-btn'));

      await waitFor(() => {
        expect(screen.getByTestId('vault-search-results')).toBeInTheDocument();
      });

      expect(embedSpy).toHaveBeenCalledTimes(2);
      expect(embedSpy.mock.calls[0][1]).toBe('passage');
      expect(embedSpy.mock.calls[1][1]).toBe('query');

      // Updated encrypted cache record with embeddings & modelId
      expect(putSpy).toHaveBeenCalledTimes(1);
      expect(putSpy.mock.calls[0][0].embeddingModelId).toBe('Xenova/multilingual-e5-small');
      expect(putSpy.mock.calls[0][0].embeddings).toEqual([
        [0, 1],
        [0.98, 0.02],
      ]);

      // Semantic match surfaced chunk pg2 first even though exact BM25 terms didn't match
      const items = screen.getByTestId('vault-search-results').querySelectorAll('li');
      expect(items[0]).toHaveAttribute('data-testid', `vault-search-result-${DOC_PDF_ID}:pg2:p0`);
      expect(screen.queryByTestId('semantic-fallback-note')).not.toBeInTheDocument();
    });

    it('falls back to pure BM25 with subtle inline note when VITE_NER_WORKER_URL is unset', async () => {
      vi.spyOn(EmbedClient, 'isNerWorkerConfigured').mockReturnValue(false);
      const embedSpy = vi.spyOn(EmbedClient, 'embedTextsInBatches');
      vi.spyOn(DocumentIndexCache, 'get').mockResolvedValue({
        docId: DOC_PDF_ID,
        version: 1,
        updatedAt: '2026-12-27T11:00:00.000Z',
        chunks: [
          {
            id: `${DOC_PDF_ID}:pg1:p0`,
            docId: DOC_PDF_ID,
            documentTitle: 'Audit Report',
            pageNumber: 1,
            paragraphIndex: 0,
            text: 'Quarterly compliance audit summary.',
            hasImages: false,
          },
        ],
      });

      render(
        <VaultSearchPanel
          hasActiveKey={true}
          documents={[DOCUMENTS[1]]}
          decryptedMetadata={METADATA}
          decryptDocumentBytes={vi.fn()}
          onOpenDocument={vi.fn()}
        />,
      );

      fireEvent.click(screen.getByTestId('vault-search-mode-ai'));
      fireEvent.change(screen.getByTestId('vault-content-search-input'), {
        target: { value: 'compliance' },
      });
      fireEvent.click(screen.getByTestId('vault-index-and-search-btn'));

      await waitFor(() => {
        expect(screen.getByTestId('vault-search-results')).toBeInTheDocument();
      });

      expect(embedSpy).not.toHaveBeenCalled();
      expect(screen.getByTestId('semantic-fallback-note')).toHaveTextContent(
        /embedding worker not configured/i,
      );
    });

    it('falls back to pure BM25 with subtle inline note when /api/embed fails during query or direct Ask AI', async () => {
      vi.spyOn(EmbedClient, 'isNerWorkerConfigured').mockReturnValue(true);
      vi.spyOn(EmbedClient, 'embedTextsInBatches').mockRejectedValue(
        new EmbedClient.EmbedWorkerError('Worker timed out', 504),
      );
      vi.spyOn(DocumentIndexCache, 'get').mockResolvedValue({
        docId: DOC_PDF_ID,
        version: 1,
        updatedAt: '2026-12-27T11:00:00.000Z',
        chunks: [
          {
            id: `${DOC_PDF_ID}:pg1:p0`,
            docId: DOC_PDF_ID,
            documentTitle: 'Audit Report',
            pageNumber: 1,
            paragraphIndex: 0,
            text: 'Quarterly revenue totals confirmed.',
            hasImages: false,
          },
        ],
        embeddings: [[0.5, 0.5]],
        embeddingModelId: 'Xenova/multilingual-e5-small',
      });
      const ragSpy = vi.spyOn(RagClient, 'askGroundedRag').mockResolvedValue({
        answer: 'Confirmed quarterly revenue totals.',
        grounded: true,
        refused: false,
        citations: [],
        modelId: 'gemini-2.5-flash',
        durationMs: 110,
        provenance: 'GEMINI_FLASH',
      });

      render(
        <VaultSearchPanel
          hasActiveKey={true}
          documents={[DOCUMENTS[1]]}
          decryptedMetadata={METADATA}
          decryptDocumentBytes={vi.fn()}
          onOpenDocument={vi.fn()}
        />,
      );

      fireEvent.click(screen.getByTestId('vault-search-mode-ai'));
      fireEvent.change(screen.getByTestId('vault-content-search-scope'), {
        target: { value: DOC_PDF_ID },
      });
      fireEvent.change(screen.getByTestId('vault-ai-question-input'), {
        target: { value: 'What are the revenue totals?' },
      });
      fireEvent.click(screen.getByTestId('vault-ask-rag-btn'));

      await waitFor(() => {
        expect(screen.getByTestId('vault-rag-answer')).toBeInTheDocument();
      });

      expect(ragSpy).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('semantic-fallback-note')).toHaveTextContent(
        /falling back to local BM25/i,
      );
    });

    it('switches heading and discloses honest embedding worker and Gemini data flow in AI mode with zero automatic AI calls before submit', () => {
      const ragSpy = vi.spyOn(RagClient, 'askGroundedRag');
      const embedSpy = vi.spyOn(EmbedClient, 'embedTextsInBatches');

      render(
        <VaultSearchPanel
          hasActiveKey={true}
          documents={[DOCUMENTS[1]]}
          decryptedMetadata={METADATA}
          decryptDocumentBytes={vi.fn()}
          onOpenDocument={vi.fn()}
        />,
      );

      expect(
        screen.getByRole('heading', { name: 'Local Content Search (BM25)' }),
      ).toBeInTheDocument();

      fireEvent.click(screen.getByTestId('vault-search-mode-ai'));

      expect(
        screen.getByRole('heading', { name: 'Hybrid Content Search (BM25 + Semantic)' }),
      ).toBeInTheDocument();
      const disclosure = screen.getByTestId('vault-ai-mode-disclosure');
      expect(disclosure).toHaveTextContent(/oscar-ner-worker/);
      expect(disclosure).toHaveTextContent(/POST \/api\/embed/);
      expect(disclosure).toHaveTextContent(/unmasked/i);
      expect(disclosure).toHaveTextContent(/NOT Google Gemini/i);
      expect(disclosure).toHaveTextContent(/falls back to local BM25/i);
      expect(disclosure).toHaveTextContent(/zero-match fallback/i);
      expect(disclosure).toHaveTextContent(/up to 5 top matched excerpts/i);
      expect(disclosure).toHaveTextContent(/2,000 chars/i);
      expect(disclosure).toHaveTextContent(/Google Gemini/);
      expect(disclosure).toHaveTextContent(/POST \/api\/rag\/ask/);
      expect(disclosure).toHaveTextContent(/No AI request is made automatically before submit/i);
      expect(disclosure).toHaveTextContent(/Gemini API Free Tier/i);
      expect(disclosure).toHaveTextContent(/Paid Tier/i);

      // Typing into search or AI question input must not trigger automatic AI or embed calls
      fireEvent.change(screen.getByTestId('vault-content-search-input'), {
        target: { value: 'budget' },
      });
      fireEvent.change(screen.getByTestId('vault-ai-question-input'), {
        target: { value: 'What is the budget?' },
      });
      expect(ragSpy).not.toHaveBeenCalled();
      expect(embedSpy).not.toHaveBeenCalled();
    });

    it('falls back to local BM25 when cached embeddingModelId differs across documents', async () => {
      vi.spyOn(EmbedClient, 'isNerWorkerConfigured').mockReturnValue(true);
      const embedSpy = vi.spyOn(EmbedClient, 'embedTextsInBatches');
      vi.spyOn(DocumentIndexCache, 'get').mockImplementation(async (docId: string) => {
        if (docId === DOC_EPUB_ID) {
          return {
            docId: DOC_EPUB_ID,
            version: 1,
            updatedAt: '2026-12-27T10:00:00.000Z',
            chunks: [
              {
                id: `${DOC_EPUB_ID}:ch0:p0`,
                docId: DOC_EPUB_ID,
                documentTitle: 'Field Guide',
                chapterTitle: 'Intro',
                paragraphIndex: 0,
                text: 'Quarterly compliance summary in epub.',
                hasImages: false,
              },
            ],
            embeddings: [[0.5, 0.5]],
            embeddingModelId: 'model-v1',
          };
        }
        return {
          docId: DOC_PDF_ID,
          version: 1,
          updatedAt: '2026-12-27T11:00:00.000Z',
          chunks: [
            {
              id: `${DOC_PDF_ID}:pg1:p0`,
              docId: DOC_PDF_ID,
              documentTitle: 'Audit Report',
              pageNumber: 1,
              paragraphIndex: 0,
              text: 'Quarterly compliance summary in pdf.',
              hasImages: false,
            },
          ],
          embeddings: [[0.4, 0.6]],
          embeddingModelId: 'model-v2',
        };
      });

      render(
        <VaultSearchPanel
          hasActiveKey={true}
          documents={DOCUMENTS}
          decryptedMetadata={METADATA}
          decryptDocumentBytes={vi.fn()}
          onOpenDocument={vi.fn()}
        />,
      );

      fireEvent.click(screen.getByTestId('vault-search-mode-ai'));
      fireEvent.change(screen.getByTestId('vault-content-search-input'), {
        target: { value: 'compliance' },
      });
      fireEvent.click(screen.getByTestId('vault-index-and-search-btn'));

      await waitFor(() => {
        expect(screen.getByTestId('vault-search-results')).toBeInTheDocument();
      });

      expect(embedSpy).not.toHaveBeenCalled();
      expect(screen.getByTestId('semantic-fallback-note')).toHaveTextContent(
        /embedding model mismatch/i,
      );
    });

    it('falls back to local BM25 when query embedding modelId differs from cached document modelId', async () => {
      vi.spyOn(EmbedClient, 'isNerWorkerConfigured').mockReturnValue(true);
      vi.spyOn(EmbedClient, 'embedTextsInBatches').mockResolvedValue({
        embeddings: [[1, 0]],
        modelId: 'model-query-different',
        dimension: 2,
        durationMs: 10,
      });
      vi.spyOn(DocumentIndexCache, 'get').mockResolvedValue({
        docId: DOC_PDF_ID,
        version: 1,
        updatedAt: '2026-12-27T11:00:00.000Z',
        chunks: [
          {
            id: `${DOC_PDF_ID}:pg1:p0`,
            docId: DOC_PDF_ID,
            documentTitle: 'Audit Report',
            pageNumber: 1,
            paragraphIndex: 0,
            text: 'Quarterly compliance summary in pdf.',
            hasImages: false,
          },
        ],
        embeddings: [[0.9, 0.1]],
        embeddingModelId: 'model-doc-cached',
      });

      render(
        <VaultSearchPanel
          hasActiveKey={true}
          documents={[DOCUMENTS[1]]}
          decryptedMetadata={METADATA}
          decryptDocumentBytes={vi.fn()}
          onOpenDocument={vi.fn()}
        />,
      );

      fireEvent.click(screen.getByTestId('vault-search-mode-ai'));
      fireEvent.change(screen.getByTestId('vault-content-search-input'), {
        target: { value: 'compliance' },
      });
      fireEvent.click(screen.getByTestId('vault-index-and-search-btn'));

      await waitFor(() => {
        expect(screen.getByTestId('vault-search-results')).toBeInTheDocument();
      });

      expect(screen.getByTestId('semantic-fallback-note')).toHaveTextContent(
        /embedding model mismatch/i,
      );
    });

    it('falls back to local BM25 when cached embedding dimensions are inconsistent across documents', async () => {
      vi.spyOn(EmbedClient, 'isNerWorkerConfigured').mockReturnValue(true);
      const embedSpy = vi.spyOn(EmbedClient, 'embedTextsInBatches');
      vi.spyOn(DocumentIndexCache, 'get').mockImplementation(async (docId: string) => {
        if (docId === DOC_EPUB_ID) {
          return {
            docId: DOC_EPUB_ID,
            version: 1,
            updatedAt: '2026-12-27T10:00:00.000Z',
            chunks: [
              {
                id: `${DOC_EPUB_ID}:ch0:p0`,
                docId: DOC_EPUB_ID,
                documentTitle: 'Field Guide',
                chapterTitle: 'Intro',
                paragraphIndex: 0,
                text: 'Quarterly compliance summary in epub.',
                hasImages: false,
              },
            ],
            embeddings: [[0.5, 0.5]],
            embeddingModelId: 'same-model',
          };
        }
        return {
          docId: DOC_PDF_ID,
          version: 1,
          updatedAt: '2026-12-27T11:00:00.000Z',
          chunks: [
            {
              id: `${DOC_PDF_ID}:pg1:p0`,
              docId: DOC_PDF_ID,
              documentTitle: 'Audit Report',
              pageNumber: 1,
              paragraphIndex: 0,
              text: 'Quarterly compliance summary in pdf.',
              hasImages: false,
            },
          ],
          embeddings: [[0.4, 0.5, 0.1]],
          embeddingModelId: 'same-model',
        };
      });

      render(
        <VaultSearchPanel
          hasActiveKey={true}
          documents={DOCUMENTS}
          decryptedMetadata={METADATA}
          decryptDocumentBytes={vi.fn()}
          onOpenDocument={vi.fn()}
        />,
      );

      fireEvent.click(screen.getByTestId('vault-search-mode-ai'));
      fireEvent.change(screen.getByTestId('vault-content-search-input'), {
        target: { value: 'compliance' },
      });
      fireEvent.click(screen.getByTestId('vault-index-and-search-btn'));

      await waitFor(() => {
        expect(screen.getByTestId('vault-search-results')).toBeInTheDocument();
      });

      expect(embedSpy).not.toHaveBeenCalled();
      expect(screen.getByTestId('semantic-fallback-note')).toHaveTextContent(
        /falling back to local BM25/i,
      );
    });

    it('falls back to local BM25 when passage embedding fails on a legacy cached doc or freshly parsed doc', async () => {
      vi.spyOn(EmbedClient, 'isNerWorkerConfigured').mockReturnValue(true);
      vi.spyOn(EmbedClient, 'embedTextsInBatches').mockRejectedValue(
        new EmbedClient.EmbedWorkerError('Worker unavailable', 503),
      );
      vi.spyOn(DocumentIndexCache, 'get').mockImplementation(async (docId: string) => {
        if (docId === DOC_EPUB_ID) {
          return {
            docId: DOC_EPUB_ID,
            version: 1,
            updatedAt: '2026-12-27T10:00:00.000Z',
            chunks: [
              {
                id: `${DOC_EPUB_ID}:ch0:p0`,
                docId: DOC_EPUB_ID,
                documentTitle: 'Field Guide',
                chapterTitle: 'Intro',
                paragraphIndex: 0,
                text: 'Legacy cached compliance note.',
                hasImages: false,
              },
            ],
          };
        }
        return null;
      });
      vi.spyOn(DocumentIndexCache, 'put').mockResolvedValue(undefined);
      vi.spyOn(PdfParserService, 'parse').mockResolvedValue([
        {
          id: `${DOC_PDF_ID}:pg1:p0`,
          docId: DOC_PDF_ID,
          documentTitle: 'Audit Report',
          pageNumber: 1,
          paragraphIndex: 0,
          text: 'Freshly parsed compliance note.',
          hasImages: false,
        },
      ]);

      render(
        <VaultSearchPanel
          hasActiveKey={true}
          documents={DOCUMENTS}
          decryptedMetadata={METADATA}
          decryptDocumentBytes={vi.fn().mockResolvedValue(new Uint8Array([1, 2, 3]))}
          onOpenDocument={vi.fn()}
        />,
      );

      fireEvent.click(screen.getByTestId('vault-search-mode-ai'));
      fireEvent.change(screen.getByTestId('vault-content-search-input'), {
        target: { value: 'compliance' },
      });
      fireEvent.click(screen.getByTestId('vault-index-and-search-btn'));

      await waitFor(() => {
        expect(screen.getByTestId('vault-search-results')).toBeInTheDocument();
      });

      expect(screen.getByTestId('semantic-fallback-note')).toHaveTextContent(
        /falling back to local BM25/i,
      );
    });

    it('surfaces indexing error and skips askGroundedRag on direct Ask AI when decryption fails', async () => {
      vi.spyOn(DocumentIndexCache, 'get').mockResolvedValue(null);
      const ragSpy = vi.spyOn(RagClient, 'askGroundedRag');
      const decryptBytes = vi.fn().mockRejectedValue(new Error('Direct decrypt failure'));

      render(
        <VaultSearchPanel
          hasActiveKey={true}
          documents={[DOCUMENTS[1]]}
          decryptedMetadata={METADATA}
          decryptDocumentBytes={decryptBytes}
          onOpenDocument={vi.fn()}
        />,
      );

      fireEvent.click(screen.getByTestId('vault-search-mode-ai'));
      fireEvent.change(screen.getByTestId('vault-content-search-scope'), {
        target: { value: DOC_PDF_ID },
      });
      fireEvent.change(screen.getByTestId('vault-ai-question-input'), {
        target: { value: 'What happened?' },
      });
      fireEvent.click(screen.getByTestId('vault-ask-rag-btn'));

      await waitFor(() => {
        expect(screen.getByTestId('vault-search-error')).toHaveTextContent(
          'Direct decrypt failure',
        );
      });
      expect(ragSpy).not.toHaveBeenCalled();
    });

    it('clears stale search results, ragResponse, ragError, and semanticFallbackNote on Clear Index Cache while keeping query input intact', async () => {
      vi.spyOn(DocumentIndexCache, 'get').mockResolvedValue({
        docId: DOC_PDF_ID,
        version: 1,
        updatedAt: '2026-12-27T11:00:00.000Z',
        chunks: [
          {
            id: `${DOC_PDF_ID}:pg1:p0`,
            docId: DOC_PDF_ID,
            documentTitle: 'Audit Report',
            pageNumber: 1,
            paragraphIndex: 0,
            text: 'Alpha quarterly summary with verified metrics.',
            hasImages: false,
          },
        ],
      });
      const clearSpy = vi.spyOn(DocumentIndexCache, 'clear').mockResolvedValue(undefined);
      vi.spyOn(EmbedClient, 'embedTexts').mockRejectedValueOnce(new Error('Embed unavailable'));
      vi.spyOn(RagClient, 'askGroundedRag').mockResolvedValueOnce({
        answer: 'Alpha metrics verified.',
        grounded: true,
        refused: false,
        citations: [
          {
            chunkId: `${DOC_PDF_ID}:pg1:p0`,
            documentTitle: 'Audit Report',
            pageNumber: 1,
            paragraphIndex: 0,
            quote: 'Alpha quarterly summary with verified metrics.',
          },
        ],
        modelId: 'gemini-helium',
        durationMs: 120,
        provenance: 'GEMINI_FLASH',
      });

      render(
        <VaultSearchPanel
          hasActiveKey={true}
          documents={[DOCUMENTS[1]]}
          decryptedMetadata={METADATA}
          decryptDocumentBytes={vi.fn()}
          onOpenDocument={vi.fn()}
        />,
      );

      fireEvent.click(screen.getByTestId('vault-search-mode-ai'));
      fireEvent.change(screen.getByTestId('vault-content-search-input'), {
        target: { value: 'alpha' },
      });
      fireEvent.click(screen.getByTestId('vault-index-and-search-btn'));

      await waitFor(() => {
        expect(screen.getByTestId('vault-search-results')).toBeInTheDocument();
        expect(screen.getByTestId('semantic-fallback-note')).toBeInTheDocument();
      });

      fireEvent.change(screen.getByTestId('vault-ai-question-input'), {
        target: { value: 'What are the metrics?' },
      });
      fireEvent.click(screen.getByTestId('vault-ask-rag-btn'));

      await waitFor(() => {
        expect(screen.getByTestId('vault-rag-answer')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('clear-index-cache-btn'));

      await waitFor(() => {
        expect(clearSpy).toHaveBeenCalledTimes(1);
        expect(screen.queryByTestId('vault-search-results')).not.toBeInTheDocument();
        expect(screen.queryByTestId('vault-rag-answer')).not.toBeInTheDocument();
        expect(screen.queryByTestId('semantic-fallback-note')).not.toBeInTheDocument();
      });
      expect(screen.getByTestId('vault-content-search-input')).toHaveValue('alpha');
    });
  });
});
