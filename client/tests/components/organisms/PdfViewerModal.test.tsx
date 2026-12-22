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

    fireEvent.click(screen.getByRole('button', { name: /close pdf viewer/i }));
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

  it('decodes text/plain OCR documents in RAM and clears preview on close or Vault Lock', () => {
    const onClose = vi.fn();
    const textBytes = new TextEncoder().encode('OCR decoded note: confidential receipt');

    const { rerender } = render(
      <PdfViewerModal
        isOpen={true}
        title="Scanned Receipt"
        mimeType="text/plain"
        decryptedBytes={textBytes}
        hasActiveKey={true}
        onClose={onClose}
      />,
    );

    expect(createObjectURLMock).not.toHaveBeenCalled();
    expect(screen.getByTestId('ocr-text-preview')).toHaveTextContent(
      'OCR decoded note: confidential receipt',
    );
    expect(screen.queryByTestId('pdf-viewer-iframe')).not.toBeInTheDocument();

    rerender(
      <PdfViewerModal
        isOpen={true}
        title="Scanned Receipt"
        mimeType="text/plain"
        decryptedBytes={textBytes}
        hasActiveKey={false}
        onClose={onClose}
      />,
    );

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('ocr-text-preview')).not.toBeInTheDocument();
  });

  it('renders text/plain loading and empty states', () => {
    const { rerender } = render(
      <PdfViewerModal
        isOpen={true}
        title="Loading Note"
        mimeType="text/plain"
        decryptedBytes={null}
        isLoading={true}
        hasActiveKey={true}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByRole('status')).toHaveTextContent(/decrypting text note in browser ram/i);

    rerender(
      <PdfViewerModal
        isOpen={true}
        title="Empty Note"
        mimeType="text/plain"
        decryptedBytes={null}
        isLoading={false}
        hasActiveKey={true}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText(/no text content available/i)).toBeInTheDocument();
  });
});
