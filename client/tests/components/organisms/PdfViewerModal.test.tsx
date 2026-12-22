import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { PdfViewerModal } from '../../../src/components/organisms/PdfViewerModal';

describe('PdfViewerModal', () => {
  const createObjectURLMock = vi.fn(() => 'blob:https://oscar.local/ram-pdf-1');
  const revokeObjectURLMock = vi.fn();

  beforeEach(() => {
    createObjectURLMock.mockClear();
    revokeObjectURLMock.mockClear();
    vi.stubGlobal('URL', {
      ...URL,
      createObjectURL: createObjectURLMock,
      revokeObjectURL: revokeObjectURLMock,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('creates a Blob URL in RAM when open and revokes it on close', () => {
    const onClose = vi.fn();
    const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46]);

    const { rerender } = render(
      <PdfViewerModal
        isOpen={true}
        title="Tax Return 2025"
        decryptedBytes={pdfBytes}
        hasActiveKey={true}
        onClose={onClose}
      />,
    );

    const dialog = screen.getByRole('dialog', { name: /tax return 2025/i });
    expect(dialog).toBeInTheDocument();
    expect(createObjectURLMock).toHaveBeenCalledTimes(1);
    const iframe = screen.getByTestId('pdf-viewer-iframe');
    expect(iframe).toHaveAttribute('src', 'blob:https://oscar.local/ram-pdf-1');

    fireEvent.click(screen.getByRole('button', { name: /close document viewer/i }));
    expect(onClose).toHaveBeenCalledTimes(1);

    rerender(
      <PdfViewerModal
        isOpen={false}
        title="Tax Return 2025"
        decryptedBytes={null}
        hasActiveKey={true}
        onClose={onClose}
      />,
    );

    expect(revokeObjectURLMock).toHaveBeenCalledWith('blob:https://oscar.local/ram-pdf-1');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('revokes Blob URL on unmount', () => {
    const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46]);
    const { unmount } = render(
      <PdfViewerModal
        isOpen={true}
        title="NDA Agreement"
        decryptedBytes={pdfBytes}
        hasActiveKey={true}
        onClose={vi.fn()}
      />,
    );

    expect(createObjectURLMock).toHaveBeenCalledTimes(1);
    unmount();
    expect(revokeObjectURLMock).toHaveBeenCalledWith('blob:https://oscar.local/ram-pdf-1');
  });

  it('revokes Blob URL and closes immediately when hasActiveKey becomes false (Vault Lock)', () => {
    const onClose = vi.fn();
    const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46]);

    const { rerender } = render(
      <PdfViewerModal
        isOpen={true}
        title="Passport Scan"
        decryptedBytes={pdfBytes}
        hasActiveKey={true}
        onClose={onClose}
      />,
    );

    expect(createObjectURLMock).toHaveBeenCalledTimes(1);

    rerender(
      <PdfViewerModal
        isOpen={true}
        title="Passport Scan"
        decryptedBytes={pdfBytes}
        hasActiveKey={false}
        onClose={onClose}
      />,
    );

    expect(revokeObjectURLMock).toHaveBeenCalledWith('blob:https://oscar.local/ram-pdf-1');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('closes on Escape key and renders loading/error states', () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <PdfViewerModal
        isOpen={true}
        title="Loading Doc"
        decryptedBytes={null}
        isLoading={true}
        hasActiveKey={true}
        onClose={onClose}
      />,
    );

    expect(screen.getByRole('status')).toHaveTextContent(/decrypting pdf in browser ram/i);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);

    rerender(
      <PdfViewerModal
        isOpen={true}
        title="Error Doc"
        decryptedBytes={null}
        isLoading={false}
        error="Authentication tag mismatch"
        hasActiveKey={true}
        onClose={onClose}
      />,
    );

    expect(screen.getByRole('alert')).toHaveTextContent(/authentication tag mismatch/i);
  });

  it('creates an EPUB Blob URL for download and revokes it on close or Vault Lock', () => {
    const onClose = vi.fn();
    const epubBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04]);

    const { rerender } = render(
      <PdfViewerModal
        isOpen={true}
        title="Confidential Handbook"
        fileName="confidential-handbook.epub"
        mimeType="application/epub+zip"
        decryptedBytes={epubBytes}
        hasActiveKey={true}
        onClose={onClose}
      />,
    );

    expect(createObjectURLMock).toHaveBeenCalledTimes(1);
    const panel = screen.getByTestId('epub-download-panel');
    expect(panel).toBeInTheDocument();
    const link = screen.getByTestId('epub-download-link');
    expect(link).toHaveAttribute('href', 'blob:https://oscar.local/ram-pdf-1');
    expect(link).toHaveAttribute('download', 'confidential-handbook.epub');
    expect(screen.queryByTestId('pdf-viewer-iframe')).not.toBeInTheDocument();

    rerender(
      <PdfViewerModal
        isOpen={true}
        title="Confidential Handbook"
        fileName="confidential-handbook.epub"
        mimeType="application/epub+zip"
        decryptedBytes={epubBytes}
        hasActiveKey={false}
        onClose={onClose}
      />,
    );

    expect(revokeObjectURLMock).toHaveBeenCalledWith('blob:https://oscar.local/ram-pdf-1');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('epub-download-panel')).not.toBeInTheDocument();
  });

  it('renders EPUB loading and empty states', () => {
    const { rerender } = render(
      <PdfViewerModal
        isOpen={true}
        title="Loading Book"
        mimeType="application/epub+zip"
        decryptedBytes={null}
        isLoading={true}
        hasActiveKey={true}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByRole('status')).toHaveTextContent(/decrypting epub in browser ram/i);

    rerender(
      <PdfViewerModal
        isOpen={true}
        title="Empty Book"
        mimeType="application/epub+zip"
        decryptedBytes={null}
        isLoading={false}
        hasActiveKey={true}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText(/no epub content available/i)).toBeInTheDocument();
  });
});
