import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { EncryptedDocumentEntity } from '@oscar/shared';
import { useVaultDocuments } from '../../src/hooks/useVaultDocuments';
import { ClientCryptoService } from '../../src/services/ClientCryptoService';
import { gatewayClient, GatewayError } from '../../src/services/GatewayClient';
import { VaultStorageService } from '../../src/services/VaultStorageService';

describe('useVaultDocuments', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    ClientCryptoService.logout();
    ClientCryptoService.initializeSessionKey();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.sessionStorage.clear();
    ClientCryptoService.logout();
  });

  it('handles refreshDocuments error, locked upload/decrypt guards, update/delete errors, and search filtering', async () => {
    vi.spyOn(gatewayClient, 'listVaultDocuments').mockRejectedValueOnce(new Error('Network down'));

    const { result } = renderHook(() => useVaultDocuments(true));

    await waitFor(() => {
      expect(result.current.error).toBe('Network down');
    });

    // Search miss & collection filter
    const meta = await ClientCryptoService.encrypt({
      title: 'Passport',
      collection: 'Identity',
      tags: ['id'],
      fileName: 'passport.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 10,
      storagePath: 'users/local/vault/blobs/doc_pass_0123456789ab.enc',
      createdAt: '2026-12-21T10:00:00.000Z',
      updatedAt: '2026-12-21T10:00:00.000Z',
    });
    const doc: EncryptedDocumentEntity = {
      id: 'doc_pass_0123456789ab',
      encryptedMetadata: meta,
      createdAt: '2026-12-21T10:00:00.000Z',
      updatedAt: '2026-12-21T10:00:00.000Z',
    };
    vi.spyOn(gatewayClient, 'listVaultDocuments').mockResolvedValueOnce([doc]);

    await act(async () => {
      await result.current.refreshDocuments();
    });
    expect(result.current.filteredDocuments).toHaveLength(1);

    act(() => {
      result.current.setSearchQuery('nonexistent-query');
    });
    expect(result.current.filteredDocuments).toHaveLength(0);

    act(() => {
      result.current.setSearchQuery('');
    });
    expect(result.current.filteredDocuments).toHaveLength(1);

    // updateDocumentMetadata failure & missing doc
    vi.spyOn(gatewayClient, 'updateVaultDocument').mockRejectedValueOnce(new Error('Update failed'));
    let ok = true;
    await act(async () => {
      ok = await result.current.updateDocumentMetadata(doc.id, { title: 'New' });
    });
    expect(ok).toBe(false);
    expect(result.current.error).toBe('Update failed');

    await act(async () => {
      ok = await result.current.updateDocumentMetadata('doc_missing_0123456789', { title: 'X' });
    });
    expect(ok).toBe(false);

    // deleteDocument failure
    vi.spyOn(VaultStorageService, 'deleteBlob').mockResolvedValueOnce(undefined);
    vi.spyOn(gatewayClient, 'deleteVaultDocument').mockRejectedValueOnce(new Error('Delete failed'));
    await act(async () => {
      ok = await result.current.deleteDocument(doc.id);
    });
    expect(ok).toBe(false);
    expect(result.current.error).toBe('Delete failed');

    // Locked guards
    ClientCryptoService.logout();
    const pdfFile = new File([new Uint8Array([1, 2, 3])], 'a.pdf', { type: 'application/pdf' });
    let uploaded: EncryptedDocumentEntity | null = doc;
    await act(async () => {
      uploaded = await result.current.uploadDocument({ file: pdfFile });
    });
    expect(uploaded).toBeNull();
    expect(result.current.error).toMatch(/active vault dek required/i);

    await expect(result.current.decryptDocumentBytes(doc.id)).rejects.toThrow(/vault is locked/i);
  });

  it('defaults title and collection when omitted, and clears undecryptableIds on deleteDocument', async () => {
    const badDoc: EncryptedDocumentEntity = {
      id: 'doc_bad_0123456789abcdef',
      encryptedMetadata: {
        ciphertext: 'AAAA',
        iv: 'AAAAAAAAAAAAAAAA',
        authTag: 'AAAAAAAAAAAAAAAAAAAAAA==',
        keyId: 'v1',
      },
      createdAt: '2026-12-21T10:00:00.000Z',
      updatedAt: '2026-12-21T10:00:00.000Z',
    };
    vi.spyOn(gatewayClient, 'listVaultDocuments').mockResolvedValueOnce([badDoc]);
    vi.spyOn(VaultStorageService, 'deleteBlob').mockResolvedValue(undefined);
    vi.spyOn(gatewayClient, 'deleteVaultDocument').mockResolvedValue(true);

    const { result } = renderHook(() => useVaultDocuments(true));
    await waitFor(() => {
      expect(result.current.undecryptableIds[badDoc.id]).toBe(true);
    });

    await act(async () => {
      await result.current.deleteDocument(badDoc.id);
    });
    expect(result.current.undecryptableIds[badDoc.id]).toBeUndefined();

    // Upload with omitted title/collection/tags
    const pdfBytes = new TextEncoder().encode('%PDF-1.4');
    const pdfFile = new File([pdfBytes], 'statement.pdf', { type: '' });
    Object.defineProperty(pdfFile, 'arrayBuffer', {
      value: async () => pdfBytes.buffer.slice(pdfBytes.byteOffset, pdfBytes.byteOffset + pdfBytes.byteLength),
    });

    vi.spyOn(gatewayClient, 'createVaultDocument').mockImplementation(async (input) => ({
      id: input.id ?? 'doc_stmt_0123456789abcd',
      encryptedMetadata: input.encryptedMetadata,
      createdAt: '2026-12-21T10:00:00.000Z',
      updatedAt: '2026-12-21T10:00:00.000Z',
    }));
    vi.spyOn(VaultStorageService, 'uploadBlob').mockResolvedValueOnce('users/local/vault/blobs/x.enc');

    let created: EncryptedDocumentEntity | null = null;
    await act(async () => {
      created = await result.current.uploadDocument({ file: pdfFile });
    });
    expect(created).not.toBeNull();
    expect(result.current.decryptedMetadata[created!.id].title).toBe('statement');
    expect(result.current.decryptedMetadata[created!.id].collection).toBe('General');

    // Update with empty title/collection preserves existing title and defaults collection to General
    vi.spyOn(gatewayClient, 'updateVaultDocument').mockImplementation(async (id, input) => ({
      id,
      encryptedMetadata: input.encryptedMetadata,
      createdAt: '2026-12-21T10:00:00.000Z',
      updatedAt: '2026-12-21T10:05:00.000Z',
    }));
    let updated = false;
    await act(async () => {
      updated = await result.current.updateDocumentMetadata(created!.id, {
        title: '   ',
        collection: '   ',
        tags: ['a', ' ', 'b'],
      });
    });
    expect(updated).toBe(true);
    expect(result.current.decryptedMetadata[created!.id].title).toBe('statement');
    expect(result.current.decryptedMetadata[created!.id].collection).toBe('General');
    expect(result.current.decryptedMetadata[created!.id].tags).toEqual(['a', 'b']);

    // Transition hasActiveKey -> false clears decryptedMetadata
    const { rerender } = renderHook(({ active }) => useVaultDocuments(active), {
      initialProps: { active: true },
    });
    rerender({ active: false });

    // Non-Error rejections & locked refreshDocuments
    ClientCryptoService.logout();
    await act(async () => {
      await result.current.refreshDocuments();
    });

    ClientCryptoService.initializeSessionKey();
    vi.spyOn(gatewayClient, 'listVaultDocuments').mockRejectedValueOnce('str-err');
    await act(async () => {
      await result.current.refreshDocuments();
    });
    expect(result.current.error).toBe('Failed to load vault documents.');

    vi.spyOn(gatewayClient, 'updateVaultDocument').mockRejectedValueOnce('str-err');
    await act(async () => {
      await result.current.updateDocumentMetadata(created!.id, { title: 'Y' });
    });
    expect(result.current.error).toBe('Failed to update document metadata.');

    vi.spyOn(gatewayClient, 'deleteVaultDocument').mockRejectedValueOnce('str-err');
    await act(async () => {
      await result.current.deleteDocument(created!.id);
    });
    expect(result.current.error).toBe('Failed to delete document.');

    // Upload with '.pdf' filename -> 'Untitled Document' & non-Error upload failure
    const unnamedPdf = new File([pdfBytes], '.pdf', { type: 'application/pdf' });
    Object.defineProperty(unnamedPdf, 'arrayBuffer', {
      value: async () => pdfBytes.buffer.slice(pdfBytes.byteOffset, pdfBytes.byteOffset + pdfBytes.byteLength),
    });
    vi.spyOn(gatewayClient, 'createVaultDocument').mockImplementationOnce(async (input) => ({
      id: input.id ?? 'doc_untitled_0123456789',
      encryptedMetadata: input.encryptedMetadata,
      createdAt: '2026-12-21T10:00:00.000Z',
      updatedAt: '2026-12-21T10:00:00.000Z',
    }));
    vi.spyOn(VaultStorageService, 'uploadBlob').mockResolvedValueOnce('users/local/vault/blobs/u.enc');
    let untitled: EncryptedDocumentEntity | null = null;
    await act(async () => {
      untitled = await result.current.uploadDocument({ file: unnamedPdf });
    });
    expect(result.current.decryptedMetadata[untitled!.id].title).toBe('Untitled Document');

    vi.spyOn(gatewayClient, 'createVaultDocument').mockRejectedValueOnce('str-upload-err');
    await act(async () => {
      await result.current.uploadDocument({ file: pdfFile });
    });
    expect(result.current.error).toBe('Failed to upload encrypted document.');

    // Accepts EPUB with .epub extension fallback and preserves mimeType
    const epubBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04]);
    const epubFile = new File([epubBytes], 'handbook.epub', { type: '' });
    Object.defineProperty(epubFile, 'arrayBuffer', {
      value: async () =>
        epubBytes.buffer.slice(epubBytes.byteOffset, epubBytes.byteOffset + epubBytes.byteLength),
    });
    vi.spyOn(gatewayClient, 'createVaultDocument').mockImplementationOnce(async (input) => ({
      id: input.id ?? 'doc_epub_0123456789abcdef',
      encryptedMetadata: input.encryptedMetadata,
      createdAt: '2026-12-21T10:00:00.000Z',
      updatedAt: '2026-12-21T10:00:00.000Z',
    }));
    vi.spyOn(VaultStorageService, 'uploadBlob').mockResolvedValueOnce(
      'users/local/vault/blobs/epub.enc',
    );
    let epubDoc: EncryptedDocumentEntity | null = null;
    await act(async () => {
      epubDoc = await result.current.uploadDocument({
        file: epubFile,
        collection: 'Books',
        tags: ['epub'],
      });
    });
    expect(epubDoc).not.toBeNull();
    expect(result.current.decryptedMetadata[epubDoc!.id].mimeType).toBe('application/epub+zip');
    expect(result.current.decryptedMetadata[epubDoc!.id].title).toBe('handbook');

    // Rejects legacy text/plain files
    const txtFile = new File([new Uint8Array([65, 66])], 'note.txt', { type: 'text/plain' });
    let rejectedTxt: EncryptedDocumentEntity | null = epubDoc;
    await act(async () => {
      rejectedTxt = await result.current.uploadDocument({ file: txtFile });
    });
    expect(rejectedTxt).toBeNull();
    expect(result.current.error).toMatch(/only pdf and epub/i);
  });

  it('ignores 404/object-not-found on blob delete but surfaces unexpected deletion errors', async () => {
    const docId = 'doc_deltest_0123456789abcd';
    vi.spyOn(gatewayClient, 'listVaultDocuments').mockResolvedValueOnce([]);
    const { result } = renderHook(() => useVaultDocuments(true));

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    // 404 on blob delete is tolerated and metadata deletion proceeds
    vi.spyOn(VaultStorageService, 'deleteBlob').mockRejectedValueOnce(
      new GatewayError('Blob not found', 404),
    );
    const deleteDocSpy = vi.spyOn(gatewayClient, 'deleteVaultDocument').mockResolvedValueOnce(true);
    let ok = false;
    await act(async () => {
      ok = await result.current.deleteDocument(docId);
    });
    expect(ok).toBe(true);
    expect(deleteDocSpy).toHaveBeenCalledWith(docId);

    // Non-404 blob delete error aborts and surfaces the error cleanly
    deleteDocSpy.mockClear();
    vi.spyOn(VaultStorageService, 'deleteBlob').mockRejectedValueOnce(
      new Error('Cloud Storage unavailable'),
    );
    await act(async () => {
      ok = await result.current.deleteDocument(docId);
    });
    expect(ok).toBe(false);
    expect(result.current.error).toBe('Cloud Storage unavailable');
    expect(deleteDocSpy).not.toHaveBeenCalled();

    // storage/object-not-found Firebase error is also tolerated
    vi.spyOn(VaultStorageService, 'deleteBlob').mockRejectedValueOnce(
      Object.assign(new Error('No such object'), { code: 'storage/object-not-found' }),
    );
    vi.spyOn(gatewayClient, 'deleteVaultDocument').mockResolvedValueOnce(true);
    await act(async () => {
      ok = await result.current.deleteDocument(docId);
    });
    expect(ok).toBe(true);
  });

  it('encrypts uploaded blobs with AAD and decrypts them with matching docId AAD', async () => {
    const pdfBytes = new TextEncoder().encode('%PDF-1.7 aad-hook-test');
    const pdfFile = new File([pdfBytes], 'secret.pdf', { type: 'application/pdf' });
    Object.defineProperty(pdfFile, 'arrayBuffer', {
      value: async () =>
        pdfBytes.buffer.slice(pdfBytes.byteOffset, pdfBytes.byteOffset + pdfBytes.byteLength),
    });

    vi.spyOn(gatewayClient, 'listVaultDocuments').mockResolvedValueOnce([]);
    const { result } = renderHook(() => useVaultDocuments(true));
    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    let storedEncrypted: Uint8Array = new Uint8Array();
    vi.spyOn(gatewayClient, 'createVaultDocument').mockImplementationOnce(async (input) => ({
      id: input.id ?? 'doc_aad_0123456789abcdef',
      encryptedMetadata: input.encryptedMetadata,
      createdAt: '2026-12-21T10:00:00.000Z',
      updatedAt: '2026-12-21T10:00:00.000Z',
    }));
    vi.spyOn(VaultStorageService, 'uploadBlob').mockImplementationOnce(async (_id, bytes) => {
      storedEncrypted = bytes;
      return 'users/local/vault/blobs/aad.enc';
    });

    let created: EncryptedDocumentEntity | null = null;
    await act(async () => {
      created = await result.current.uploadDocument({ file: pdfFile });
    });
    expect(created).not.toBeNull();
    expect(storedEncrypted[0]).toBe(0x02);

    vi.spyOn(VaultStorageService, 'downloadBlob').mockResolvedValueOnce(storedEncrypted);
    const decrypted = await result.current.decryptDocumentBytes(created!.id);
    expect(Array.from(decrypted)).toEqual(Array.from(pdfBytes));
  });
});
