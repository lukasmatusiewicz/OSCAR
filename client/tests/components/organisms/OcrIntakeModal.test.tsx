import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { OcrIntakeModal } from '../../../src/components/organisms/OcrIntakeModal';
import type { OcrRecognizeFn } from '../../../src/services/OcrService';

describe('OcrIntakeModal', () => {
  it('runs local OCR, displays PII screening badges, allows editing, and saves text/plain file to Vault', async () => {
    const onClose = vi.fn();
    const onSave = vi.fn(async () => true);
    const recognizeFn: OcrRecognizeFn = vi.fn(async (_file, opts) => {
      opts.onProgress?.({ status: 'recognizing text', progress: 0.6 });
      return 'Contact Alice Newman at alice.newman@example.com or +49 30 12345678';
    });

    render(
      <OcrIntakeModal
        isOpen={true}
        hasActiveKey={true}
        onClose={onClose}
        onSave={onSave}
        recognizeFn={recognizeFn}
      />,
    );

    const dialog = screen.getByRole('dialog', { name: /local photo ocr intake/i });
    expect(dialog).toBeInTheDocument();

    fireEvent.change(screen.getByTestId('ocr-language-select'), { target: { value: 'eng' } });

    const imageFile = new File([new Uint8Array([1, 2, 3, 4])], 'business-card.png', {
      type: 'image/png',
    });
    fireEvent.change(screen.getByTestId('ocr-image-input'), {
      target: { files: [imageFile] },
    });

    await waitFor(() => {
      expect(screen.getByTestId('ocr-extracted-text')).toHaveValue(
        'Contact Alice Newman at alice.newman@example.com or +49 30 12345678',
      );
    });

    expect(recognizeFn).toHaveBeenCalledWith(
      imageFile,
      expect.objectContaining({ language: 'eng' }),
    );
    expect(screen.getByTestId('ocr-progress-status')).toHaveTextContent(/100%/i);
    expect(screen.getByTestId('ocr-pii-screening')).toBeInTheDocument();
    expect(screen.getByTestId('ocr-pii-badge-EMAIL')).toHaveTextContent('EMAIL: 1');
    expect(screen.getByTestId('ocr-pii-badge-PHONE')).toHaveTextContent('PHONE: 1');

    // Edit extracted text and metadata
    fireEvent.change(screen.getByTestId('ocr-extracted-text'), {
      target: { value: 'Reviewed note: alice.newman@example.com' },
    });
    fireEvent.change(screen.getByLabelText(/note title/i), {
      target: { value: 'Client Contact Note' },
    });
    fireEvent.change(screen.getByLabelText(/collection/i), {
      target: { value: 'Receipts' },
    });
    fireEvent.change(screen.getByLabelText(/tags/i), {
      target: { value: 'ocr, client' },
    });

    fireEvent.click(screen.getByTestId('ocr-save-btn'));

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledTimes(1);
    });

    const [savedFile, savedMeta] = onSave.mock.calls[0] as unknown as [
      File,
      { title: string; collection: string; tags: string[] },
    ];
    expect(savedFile.type).toBe('text/plain');
    expect(savedFile.name).toBe('client-contact-note.txt');
    expect(savedMeta).toEqual({
      title: 'Client Contact Note',
      collection: 'Receipts',
      tags: ['ocr', 'client'],
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('clears extracted text on Discard and handles OCR errors & Escape close', async () => {
    const onClose = vi.fn();
    const recognizeFn: OcrRecognizeFn = vi
      .fn()
      .mockResolvedValueOnce('Temporary secret OCR text')
      .mockRejectedValueOnce(new Error('OCR engine crashed'));

    const { rerender } = render(
      <OcrIntakeModal
        isOpen={true}
        hasActiveKey={true}
        onClose={onClose}
        onSave={vi.fn(async () => false)}
        recognizeFn={recognizeFn}
      />,
    );

    const img1 = new File([new Uint8Array([1, 2])], 'first.png', { type: 'image/png' });
    fireEvent.change(screen.getByTestId('ocr-image-input'), { target: { files: [img1] } });
    await waitFor(() => {
      expect(screen.getByTestId('ocr-extracted-text')).toHaveValue('Temporary secret OCR text');
    });

    // Discard clears text
    fireEvent.click(screen.getByTestId('ocr-discard-btn'));
    expect(screen.getByTestId('ocr-extracted-text')).toHaveValue('');

    // Error handling
    const img2 = new File([new Uint8Array([3, 4])], 'second.png', { type: 'image/png' });
    fireEvent.change(screen.getByTestId('ocr-image-input'), { target: { files: [img2] } });
    await waitFor(() => {
      expect(screen.getByTestId('ocr-error-banner')).toHaveTextContent(/ocr engine crashed/i);
    });

    // Escape closes modal
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);

    rerender(
      <OcrIntakeModal
        isOpen={false}
        hasActiveKey={true}
        onClose={onClose}
        onSave={vi.fn(async () => true)}
        recognizeFn={recognizeFn}
      />,
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('shows error banner when onSave returns false and disables save when vault is locked', async () => {
    const onSave = vi.fn(async () => false);
    const recognizeFn: OcrRecognizeFn = vi.fn(async () => 'Plain non-PII note content');

    const { rerender } = render(
      <OcrIntakeModal
        isOpen={true}
        hasActiveKey={true}
        onClose={vi.fn()}
        onSave={onSave}
        recognizeFn={recognizeFn}
      />,
    );

    const img = new File([new Uint8Array([1, 2, 3])], 'plain.png', { type: 'image/png' });
    fireEvent.change(screen.getByTestId('ocr-image-input'), { target: { files: [img] } });
    await waitFor(() => {
      expect(screen.getByTestId('ocr-pii-screening')).toHaveTextContent(/no sensitive pii detected/i);
    });

    fireEvent.click(screen.getByTestId('ocr-save-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('ocr-error-banner')).toHaveTextContent(/failed to encrypt and save/i);
    });

    rerender(
      <OcrIntakeModal
        isOpen={true}
        hasActiveKey={false}
        onClose={vi.fn()}
        onSave={onSave}
        recognizeFn={recognizeFn}
      />,
    );
    expect(screen.getByTestId('ocr-save-btn')).toBeDisabled();
  });

  it('handles empty file selection, default title/collection on save, and non-Error failures', async () => {
    const onSave = vi
      .fn()
      .mockRejectedValueOnce('save boom')
      .mockResolvedValueOnce(true);
    const recognizeFn: OcrRecognizeFn = vi
      .fn()
      .mockRejectedValueOnce('ocr boom')
      .mockResolvedValueOnce('Text with defaults');

    render(
      <OcrIntakeModal
        isOpen={true}
        hasActiveKey={true}
        onClose={vi.fn()}
        onSave={onSave}
        recognizeFn={recognizeFn}
      />,
    );

    // Empty file list ignored
    fireEvent.change(screen.getByTestId('ocr-image-input'), { target: { files: [] } });
    expect(recognizeFn).not.toHaveBeenCalled();

    // Non-Error OCR rejection
    const img = new File([new Uint8Array([1, 2])], '.png', { type: 'image/png' });
    fireEvent.change(screen.getByTestId('ocr-image-input'), { target: { files: [img] } });
    await waitFor(() => {
      expect(screen.getByTestId('ocr-error-banner')).toHaveTextContent(
        /local ocr processing failed/i,
      );
    });

    // Second run succeeds, then non-Error save failure
    const img2 = new File([new Uint8Array([1, 2])], 'note.png', { type: 'image/png' });
    fireEvent.change(screen.getByTestId('ocr-image-input'), { target: { files: [img2] } });
    await waitFor(() => {
      expect(screen.getByTestId('ocr-extracted-text')).toHaveValue('Text with defaults');
    });

    fireEvent.change(screen.getByLabelText(/note title/i), { target: { value: '   ' } });
    fireEvent.change(screen.getByLabelText(/collection/i), { target: { value: '   ' } });
    fireEvent.click(screen.getByTestId('ocr-save-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('ocr-error-banner')).toHaveTextContent(
        /failed to encrypt and save/i,
      );
    });

    // Retry save succeeds with safe default filename & collection
    fireEvent.click(screen.getByTestId('ocr-save-btn'));
    await waitFor(() => {
      expect(onSave).toHaveBeenCalledTimes(2);
    });
    const [savedFile, savedMeta] = onSave.mock.calls[1] as unknown as [
      File,
      { title: string; collection: string; tags: string[] },
    ];
    expect(savedFile.name).toBe('ocr-scanned-note.txt');
    expect(savedMeta.title).toBe('OCR Scanned Note');
    expect(savedMeta.collection).toBe('Scanned Notes');
  });
});
