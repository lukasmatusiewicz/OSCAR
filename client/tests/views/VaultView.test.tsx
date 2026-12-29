import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { EncryptedDocumentEntity } from '@oscar/shared';
import { VaultView } from '../../src/views/VaultView';
import { ClientCryptoService } from '../../src/services/ClientCryptoService';
import { gatewayClient } from '../../src/services/GatewayClient';
import {
  OfflineUploadQueue,
  type PendingVaultUpload,
} from '../../src/services/OfflineUploadQueue';
import { VaultStorageService } from '../../src/services/VaultStorageService';

describe('VaultView', () => {
  const createObjectURLMock = vi.fn(() => 'blob:https://oscar.local/vault-preview-1');
  const revokeObjectURLMock = vi.fn();

  beforeEach(() => {
    window.sessionStorage.clear();
    ClientCryptoService.logout();
    ClientCryptoService.initializeSessionKey();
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
    window.sessionStorage.clear();
    ClientCryptoService.logout();
  });

  it('encrypts PDF + metadata, uploads, filters by collection & search, previews in RAM, renames, and deletes', async () => {
    const store: EncryptedDocumentEntity[] = [];
    const blobStore = new Map<string, Uint8Array>();

    vi.spyOn(gatewayClient, 'listVaultDocuments').mockImplementation(async () => [...store]);
    vi.spyOn(gatewayClient, 'createVaultDocument').mockImplementation(async (input) => {
      const entity: EncryptedDocumentEntity = {
        id: input.id ?? 'doc_0123456789abcdef0123',
        encryptedMetadata: input.encryptedMetadata,
        createdAt: '2026-12-21T10:00:00.000Z',
        updatedAt: '2026-12-21T10:00:00.000Z',
      };
      store.unshift(entity);
      return entity;
    });
    vi.spyOn(gatewayClient, 'updateVaultDocument').mockImplementation(async (id, input) => {
      const idx = store.findIndex((d) => d.id === id);
      const updated: EncryptedDocumentEntity = {
        ...store[idx],
        encryptedMetadata: input.encryptedMetadata,
        updatedAt: '2026-12-21T10:05:00.000Z',
      };
      store[idx] = updated;
      return updated;
    });
    vi.spyOn(gatewayClient, 'deleteVaultDocument').mockImplementation(async (id) => {
      const idx = store.findIndex((d) => d.id === id);
      if (idx >= 0) store.splice(idx, 1);
      return true;
    });
    vi.spyOn(VaultStorageService, 'uploadBlob').mockImplementation(async (id, bytes) => {
      blobStore.set(id, bytes);
      return `users/local/vault/blobs/${id}.enc`;
    });
    vi.spyOn(VaultStorageService, 'downloadBlob').mockImplementation(async (id) => {
      return blobStore.get(id)!;
    });
    vi.spyOn(VaultStorageService, 'deleteBlob').mockImplementation(async (id) => {
      blobStore.delete(id);
    });

    render(<VaultView hasActiveKey={true} />);

    await waitFor(() => {
      expect(screen.getByTestId('vault-empty-state')).toBeInTheDocument();
    });

    const pdfBytes = new Uint8Array(2048);
    pdfBytes.set(
      new TextEncoder().encode('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF'),
    );
    const pdfFile = new File([pdfBytes], 'tax-return-2025.pdf', { type: 'application/pdf' });
    Object.defineProperty(pdfFile, 'arrayBuffer', {
      value: async () => pdfBytes.buffer.slice(pdfBytes.byteOffset, pdfBytes.byteOffset + pdfBytes.byteLength),
    });

    fireEvent.change(screen.getByLabelText(/pdf or epub document/i), {
      target: { files: [pdfFile] },
    });
    fireEvent.change(screen.getByLabelText(/^title$/i), {
      target: { value: 'Tax Return 2025' },
    });
    fireEvent.change(screen.getByLabelText(/^collection$/i), {
      target: { value: 'Finance' },
    });
    fireEvent.change(screen.getByLabelText(/tags/i), {
      target: { value: 'tax, 2025' },
    });

    fireEvent.click(screen.getByTestId('vault-upload-btn'));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Tax Return 2025' })).toBeInTheDocument();
    });
    expect(screen.getByText('#tax')).toBeInTheDocument();
    expect(screen.getByText('#2025')).toBeInTheDocument();

    // Filter by Finance collection pill
    fireEvent.click(screen.getByRole('button', { name: 'Finance' }));
    expect(screen.getByRole('heading', { name: 'Tax Return 2025' })).toBeInTheDocument();

    // Filter by General -> hidden
    fireEvent.click(screen.getByRole('button', { name: 'General' }));
    expect(screen.queryByRole('heading', { name: 'Tax Return 2025' })).not.toBeInTheDocument();

    // Reset to All & search
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    fireEvent.change(screen.getByLabelText(/search vault documents/i), {
      target: { value: 'Tax Return' },
    });
    expect(screen.getByRole('heading', { name: 'Tax Return 2025' })).toBeInTheDocument();

    // View (RAM) -> opens PdfViewerModal and revokes URL on close
    fireEvent.click(screen.getByRole('button', { name: /view \(ram\)/i }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toBeInTheDocument();
    await waitFor(() => {
      expect(createObjectURLMock).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(screen.getByTestId('close-pdf-viewer-btn'));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(revokeObjectURLMock).toHaveBeenCalledWith('blob:https://oscar.local/vault-preview-1');

    // Move / Rename
    fireEvent.click(screen.getByRole('button', { name: /move \/ rename/i }));
    fireEvent.change(screen.getByLabelText(/edit document title/i), {
      target: { value: 'Tax Return 2025 (Final)' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Tax Return 2025 (Final)' })).toBeInTheDocument();
    });

    // Delete
    fireEvent.click(screen.getByRole('button', { name: /^delete$/i }));
    await waitFor(() => {
      expect(screen.getByTestId('vault-empty-state')).toBeInTheDocument();
    });
  });

  it('shows locked banner referencing Settings only when hasActiveKey is false', () => {
    ClientCryptoService.logout();
    render(<VaultView hasActiveKey={false} />);
    const banner = screen.getByTestId('vault-locked-banner');
    expect(banner).toBeInTheDocument();
    expect(banner).toHaveTextContent(/Settings/i);
    expect(banner).not.toHaveTextContent(/Privacy Lab/i);
    expect(screen.getByTestId('vault-upload-btn')).toBeDisabled();
  });

  it('renders offline upload queue banner with decrypted title when unlocked, fallback when locked, Retry Sync, and Discard', async () => {
    const docId = 'doc_queue_0123456789abcd';
    const createdAt = '2026-12-23T10:00:00.000Z';
    const encryptedMetadata = await ClientCryptoService.encrypt({
      title: 'Queued Audit PDF',
      collection: 'Audit',
      tags: ['offline'],
      fileName: 'audit.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 512,
      storagePath: VaultStorageService.getBlobPath(docId),
      createdAt,
      updatedAt: createdAt,
    });
    const encryptedBytes = await ClientCryptoService.encryptBytes(
      new TextEncoder().encode('%PDF-1.7'),
      undefined,
      VaultStorageService.getBlobAad(docId),
    );
    const entry: PendingVaultUpload = {
      id: docId,
      encryptedMetadata,
      encryptedBytes,
      createdAt,
      retryCount: 1,
      lastError: 'Network unreachable',
    };

    const queue = new Map<string, PendingVaultUpload>([[docId, entry]]);
    vi.spyOn(OfflineUploadQueue, 'list').mockImplementation(async () => Array.from(queue.values()));
    vi.spyOn(OfflineUploadQueue, 'remove').mockImplementation(async (id) => {
      queue.delete(id);
    });
    vi.spyOn(gatewayClient, 'listVaultDocuments').mockResolvedValue([]);

    const onLineSpy = vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);

    try {
      const { rerender } = render(<VaultView hasActiveKey={true} />);
      await waitFor(() => {
        expect(screen.getByTestId('offline-upload-queue')).toBeInTheDocument();
        expect(screen.getByText('Queued Audit PDF')).toBeInTheDocument();
      });
      expect(screen.getByText(/Retries: 1 • Last error: Network unreachable/i)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /retry sync/i })).toBeEnabled();

      // Click Retry Sync triggers gateway upload
      vi.spyOn(gatewayClient, 'createVaultDocument').mockResolvedValueOnce({
        id: docId,
        encryptedMetadata,
        createdAt,
        updatedAt: createdAt,
      });
      vi.spyOn(VaultStorageService, 'uploadBlob').mockResolvedValueOnce(
        `users/local/vault/blobs/${docId}.enc`,
      );
      fireEvent.click(screen.getByRole('button', { name: /retry sync/i }));
      await waitFor(() => {
        expect(screen.getByTestId('offline-queue-status')).toHaveTextContent(/synced/i);
      });

      // Re-seed entry for locked fallback + Discard assertions
      queue.set(docId, entry);
      rerender(<VaultView hasActiveKey={false} />);
      await waitFor(() => {
        expect(screen.getByText(`Encrypted Upload (${docId})`)).toBeInTheDocument();
      });
      expect(screen.getByRole('button', { name: /retry sync/i })).toBeDisabled();

      // Discard removes entry
      fireEvent.click(screen.getByRole('button', { name: /discard/i }));
      await waitFor(() => {
        expect(screen.queryByTestId(`pending-upload-item-${docId}`)).not.toBeInTheDocument();
      });
    } finally {
      onLineSpy.mockRestore();
    }
  });

  it('handles non-PDF rejection, empty file rejection, upload rollback, undecryptable docs, viewer error, and Vault Lock while viewing', async () => {
    const undecryptableDoc: EncryptedDocumentEntity = {
      id: 'doc_undecryptable_0123456',
      encryptedMetadata: {
        ciphertext: 'AAAA',
        iv: 'AAAAAAAAAAAAAAAA',
        authTag: 'AAAAAAAAAAAAAAAAAAAAAA==',
        keyId: 'v1',
      },
      createdAt: '2026-12-21T10:00:00.000Z',
      updatedAt: '2026-12-21T10:00:00.000Z',
    };

    const validMeta = await ClientCryptoService.encrypt({
      title: 'Contract PDF',
      collection: 'Legal',
      tags: [],
      fileName: 'contract.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 2 * 1024 * 1024,
      storagePath: 'users/local/vault/blobs/doc_valid_0123456789abc.enc',
      createdAt: '2026-12-21T10:00:00.000Z',
      updatedAt: '2026-12-21T10:00:00.000Z',
    });
    const validDoc: EncryptedDocumentEntity = {
      id: 'doc_valid_0123456789abc',
      encryptedMetadata: validMeta,
      createdAt: '2026-12-21T10:00:00.000Z',
      updatedAt: '2026-12-21T10:00:00.000Z',
    };

    vi.spyOn(gatewayClient, 'listVaultDocuments').mockResolvedValueOnce([validDoc, undecryptableDoc]);
    const deleteDocSpy = vi.spyOn(gatewayClient, 'deleteVaultDocument').mockResolvedValue(true);
    vi.spyOn(gatewayClient, 'createVaultDocument').mockResolvedValue({
      ...validDoc,
      id: 'doc_rollback_0123456789',
    });
    vi.spyOn(VaultStorageService, 'uploadBlob').mockRejectedValueOnce(new Error('Blob upload failed'));
    vi.spyOn(VaultStorageService, 'downloadBlob').mockRejectedValueOnce(new Error('Blob missing'));

    const { rerender } = render(<VaultView hasActiveKey={true} />);

    await waitFor(() => {
      expect(screen.getByText('Contract PDF')).toBeInTheDocument();
    });
    expect(screen.getByText(/cannot decrypt metadata with the active key/i)).toBeInTheDocument();

    // Unsupported file rejection (e.g., image/png directly in document uploader)
    const pngFile = new File([new Uint8Array([1, 2, 3])], 'scan.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText(/pdf or epub document/i), { target: { files: [pngFile] } });
    fireEvent.click(screen.getByTestId('vault-upload-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('vault-error-banner')).toHaveTextContent(
        /only pdf and epub/i,
      );
    });

    // Empty PDF file rejection
    const emptyPdf = new File([], 'empty.pdf', { type: 'application/pdf' });
    fireEvent.change(screen.getByLabelText(/pdf or epub document/i), { target: { files: [emptyPdf] } });
    fireEvent.click(screen.getByTestId('vault-upload-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('vault-error-banner')).toHaveTextContent(/empty file/i);
    });

    // Upload failure triggers metadata rollback
    const goodBytes = new Uint8Array(2048);
    goodBytes.set(new TextEncoder().encode('%PDF-1.4'));
    const goodPdf = new File([goodBytes], 'good.pdf', { type: 'application/pdf' });
    Object.defineProperty(goodPdf, 'arrayBuffer', {
      value: async () => goodBytes.buffer.slice(goodBytes.byteOffset, goodBytes.byteOffset + goodBytes.byteLength),
    });
    fireEvent.change(screen.getByLabelText(/pdf or epub document/i), { target: { files: [goodPdf] } });
    fireEvent.click(screen.getByTestId('vault-upload-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('vault-error-banner')).toHaveTextContent(/blob upload failed/i);
    });
    expect(deleteDocSpy).toHaveBeenCalled();

    // Cancel edit mode
    fireEvent.click(screen.getByRole('button', { name: /move \/ rename/i }));
    fireEvent.click(screen.getByRole('button', { name: /^cancel$/i }));
    expect(screen.queryByLabelText(/edit document title/i)).not.toBeInTheDocument();

    // Viewer error when downloadBlob fails, then Vault Lock closes viewer
    fireEvent.click(screen.getByRole('button', { name: /view \(ram\)/i }));
    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });
    await waitFor(() => {
      expect(screen.getByRole('dialog')).toHaveTextContent(/blob missing/i);
    });

    rerender(<VaultView hasActiveKey={false} />);
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(screen.getAllByText(/unlock vault dek to decrypt metadata/i).length).toBeGreaterThanOrEqual(1);
  });

  it('labels EPUB documents clearly and opens RAM download panel with original filename', async () => {
    const epubBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04]);
    const epubDocId = 'doc_epubdoc_0123456789a';
    const encryptedEpubBytes = await ClientCryptoService.encryptBytes(
      epubBytes,
      undefined,
      VaultStorageService.getBlobAad(epubDocId),
    );
    const epubMeta = await ClientCryptoService.encrypt({
      title: 'Security Handbook',
      collection: 'Books',
      tags: ['epub'],
      fileName: 'security-handbook.epub',
      mimeType: 'application/epub+zip',
      sizeBytes: epubBytes.byteLength,
      storagePath: 'users/local/vault/blobs/doc_epubdoc_0123456789a.enc',
      createdAt: '2026-12-21T10:00:00.000Z',
      updatedAt: '2026-12-21T10:00:00.000Z',
    });
    const epubDoc: EncryptedDocumentEntity = {
      id: 'doc_epubdoc_0123456789a',
      encryptedMetadata: epubMeta,
      createdAt: '2026-12-21T10:00:00.000Z',
      updatedAt: '2026-12-21T10:00:00.000Z',
    };

    vi.spyOn(gatewayClient, 'listVaultDocuments').mockResolvedValueOnce([epubDoc]);
    vi.spyOn(VaultStorageService, 'downloadBlob').mockResolvedValueOnce(encryptedEpubBytes);

    render(<VaultView hasActiveKey={true} />);

    await waitFor(() => {
      expect(screen.getByText('Security Handbook')).toBeInTheDocument();
    });
    expect(screen.getByText(/EPUB • security-handbook\.epub/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /view \(ram\)/i }));
    await waitFor(() => {
      expect(screen.getByTestId('epub-download-panel')).toBeInTheDocument();
    });
    expect(screen.getByTestId('epub-download-link')).toHaveAttribute(
      'download',
      'security-handbook.epub',
    );
  });

  it('shows ephemeral-key warning banner when isEphemeralMode is true and navigates to Settings', () => {
    const onNavigateToSettings = vi.fn();
    render(
      <VaultView
        hasActiveKey={true}
        isEphemeralMode={true}
        onNavigateToSettings={onNavigateToSettings}
      />,
    );

    const banner = screen.getByTestId('ephemeral-key-warning');
    expect(banner).toBeInTheDocument();
    expect(banner).toHaveTextContent(/ephemeral session key/i);

    fireEvent.click(screen.getByTestId('ephemeral-go-to-settings-btn'));
    expect(onNavigateToSettings).toHaveBeenCalledTimes(1);
  });

  it('renders accessible 2-column drag-and-drop dropzone with keyboard activation, drag highlight, and selected filename', () => {
    render(<VaultView hasActiveKey={true} />);

    const form = screen.getByTestId('vault-upload-form');
    expect(form).toHaveStyle({
      display: 'grid',
      gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
    });

    const dropzone = screen.getByTestId('vault-dropzone');
    expect(dropzone).toHaveAttribute('role', 'button');
    expect(dropzone).toHaveAttribute('tabindex', '0');
    expect(dropzone).toHaveTextContent('Drop PDF or EPUB file here, or click to browse');
    expect(dropzone).toHaveAttribute('data-drag-active', 'false');

    // Keyboard Enter and Space trigger hidden file input click
    const fileInput = screen.getByLabelText(/pdf or epub document/i) as HTMLInputElement;
    const clickSpy = vi.spyOn(fileInput, 'click').mockImplementation(() => {});

    fireEvent.keyDown(dropzone, { key: 'Enter' });
    expect(clickSpy).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(dropzone, { key: ' ' });
    expect(clickSpy).toHaveBeenCalledTimes(2);

    fireEvent.click(dropzone);
    expect(clickSpy).toHaveBeenCalledTimes(3);

    // Drag over activates highlight, drag leave clears it
    fireEvent.dragEnter(dropzone);
    expect(dropzone).toHaveAttribute('data-drag-active', 'true');
    fireEvent.dragLeave(dropzone, { relatedTarget: null });
    expect(dropzone).toHaveAttribute('data-drag-active', 'false');

    // Dropping a file displays its filename and clears drag state
    fireEvent.dragOver(dropzone);
    expect(dropzone).toHaveAttribute('data-drag-active', 'true');

    const droppedPdf = new File([new Uint8Array([1, 2, 3, 4])], 'dropped-report.pdf', {
      type: 'application/pdf',
    });
    fireEvent.drop(dropzone, {
      dataTransfer: { files: [droppedPdf] },
    });
    expect(dropzone).toHaveAttribute('data-drag-active', 'false');
    expect(screen.getByTestId('vault-dropzone-filename')).toHaveTextContent('dropped-report.pdf');
    expect(screen.getByTestId('vault-upload-btn')).toBeEnabled();
  });
});
