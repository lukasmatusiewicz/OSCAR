import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { EncryptedDocumentEntity } from '@oscar/shared';
import { useVaultDocuments } from '../../src/hooks/useVaultDocuments';
import { ClientCryptoService } from '../../src/services/ClientCryptoService';
import { gatewayClient, GatewayError } from '../../src/services/GatewayClient';
import {
  OfflineUploadQueue,
  type PendingVaultUpload,
} from '../../src/services/OfflineUploadQueue';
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

  it('queues encrypted uploads when offline or on transient network error, auto-flushes on online, and handles manual retry/discard', async () => {
    const queue = new Map<string, PendingVaultUpload>();
    vi.spyOn(OfflineUploadQueue, 'enqueue').mockImplementation(async (entry) => {
      queue.set(entry.id, entry);
    });
    vi.spyOn(OfflineUploadQueue, 'list').mockImplementation(async () => Array.from(queue.values()));
    vi.spyOn(OfflineUploadQueue, 'remove').mockImplementation(async (id) => {
      queue.delete(id);
    });
    vi.spyOn(OfflineUploadQueue, 'updateFailure').mockImplementation(async (id, msg) => {
      const existing = queue.get(id);
      if (!existing) return null;
      const updated = { ...existing, retryCount: existing.retryCount + 1, lastError: msg };
      queue.set(id, updated);
      return updated;
    });

    vi.spyOn(gatewayClient, 'listVaultDocuments').mockResolvedValue([]);

    const onLineSpy = vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);

    try {
      const { result, rerender } = renderHook(({ active }) => useVaultDocuments(active), {
        initialProps: { active: true },
      });

      await waitFor(() => {
        expect(result.current.isLoading).toBe(false);
      });

      const pdfBytes = new TextEncoder().encode('%PDF-1.7 offline-payload');
      const pdfFile = new File([pdfBytes], 'offline-doc.pdf', { type: 'application/pdf' });
      Object.defineProperty(pdfFile, 'arrayBuffer', {
        value: async () =>
          pdfBytes.buffer.slice(pdfBytes.byteOffset, pdfBytes.byteOffset + pdfBytes.byteLength),
      });

      let created: EncryptedDocumentEntity | null = null;
      await act(async () => {
        created = await result.current.uploadDocument({
          file: pdfFile,
          title: 'Offline Contract',
          collection: 'Legal',
        });
      });

      expect(created).toBeNull();
      expect(result.current.pendingUploads).toHaveLength(1);
      expect(result.current.queueStatus).toMatch(/saved offline/i);
      const queuedEntry = result.current.pendingUploads[0];
      expect(queuedEntry.encryptedBytes[0]).toBe(0x02);
      expect(result.current.pendingMetadata[queuedEntry.id]?.title).toBe('Offline Contract');

      // Vault Lock clears decrypted pendingMetadata while keeping encrypted entry queued
      ClientCryptoService.logout();
      rerender({ active: false });
      await waitFor(() => {
        expect(Object.keys(result.current.pendingMetadata)).toHaveLength(0);
      });
      expect(result.current.pendingUploads).toHaveLength(1);

      // Unlock again & simulate coming online; partial failure keeps record queued
      ClientCryptoService.initializeSessionKey();
      onLineSpy.mockReturnValue(true);
      const createSpy = vi
        .spyOn(gatewayClient, 'createVaultDocument')
        .mockRejectedValueOnce(new GatewayError('Already exists', 409));
      const blobSpy = vi
        .spyOn(VaultStorageService, 'uploadBlob')
        .mockRejectedValueOnce(new Error('Temporary storage outage'));

      await act(async () => {
        window.dispatchEvent(new Event('online'));
      });
      await waitFor(() => {
        expect(result.current.pendingUploads[0]?.retryCount).toBe(1);
      });
      expect(result.current.pendingUploads[0]?.lastError).toBe('SYNC_FAILED');
      expect(result.current.pendingUploads[0]?.lastError).not.toContain('Temporary storage outage');

      // Manual retry succeeds -> removes entry strictly after BOTH create & blob upload succeed
      createSpy.mockClear();
      blobSpy.mockClear();
      createSpy.mockResolvedValueOnce({
        id: queuedEntry.id,
        encryptedMetadata: queuedEntry.encryptedMetadata,
        createdAt: queuedEntry.createdAt,
        updatedAt: queuedEntry.createdAt,
      });
      blobSpy.mockResolvedValueOnce(`users/local/vault/blobs/${queuedEntry.id}.enc`);

      let retryOk = false;
      await act(async () => {
        retryOk = await result.current.retryPendingUpload(queuedEntry.id);
      });
      expect(retryOk).toBe(true);
      expect(createSpy).toHaveBeenCalledTimes(1);
      expect(blobSpy).toHaveBeenCalledTimes(1);
      expect(result.current.pendingUploads).toHaveLength(0);

      // Transient network error while navigator.onLine is true also enqueues offline
      vi.spyOn(gatewayClient, 'createVaultDocument').mockRejectedValueOnce(
        new TypeError('Failed to fetch'),
      );
      await act(async () => {
        await result.current.uploadDocument({
          file: pdfFile,
          title: 'Flaky Network Doc',
        });
      });
      expect(result.current.pendingUploads).toHaveLength(1);
      const flakyId = result.current.pendingUploads[0].id;

      // Discard removes entry from queue
      let discarded = false;
      await act(async () => {
        discarded = await result.current.discardPendingUpload(flakyId);
      });
      expect(discarded).toBe(true);
      expect(result.current.pendingUploads).toHaveLength(0);

      // Missing retry, failed retry, successful syncPendingUploads, and failed discard
      await act(async () => {
        expect(await result.current.retryPendingUpload('doc_missing')).toBe(false);
      });

      await act(async () => {
        onLineSpy.mockReturnValue(false);
        await result.current.uploadDocument({ file: pdfFile, title: 'Retry Fail Doc' });
      });
      const retryFailId = result.current.pendingUploads[0].id;
      onLineSpy.mockReturnValue(true);
      vi.spyOn(gatewayClient, 'createVaultDocument').mockRejectedValueOnce(
        new GatewayError('Server error', 500),
      );
      await act(async () => {
        expect(await result.current.retryPendingUpload(retryFailId)).toBe(false);
      });
      expect(result.current.queueStatus).toMatch(/remains encrypted in the offline queue/i);

      vi.spyOn(gatewayClient, 'createVaultDocument').mockResolvedValueOnce({
        id: retryFailId,
        encryptedMetadata: result.current.pendingUploads[0].encryptedMetadata,
        createdAt: result.current.pendingUploads[0].createdAt,
        updatedAt: result.current.pendingUploads[0].createdAt,
      });
      vi.spyOn(VaultStorageService, 'uploadBlob').mockResolvedValueOnce(
        `users/local/vault/blobs/${retryFailId}.enc`,
      );
      await act(async () => {
        const res = await result.current.syncPendingUploads();
        expect(res).toEqual({ synced: 1, failed: 0 });
      });
      expect(result.current.queueStatus).toMatch(/Synced 1 offline upload/i);

      vi.spyOn(OfflineUploadQueue, 'remove').mockRejectedValueOnce(new Error('Remove failed'));
      await act(async () => {
        expect(await result.current.discardPendingUpload('doc_err')).toBe(false);
      });
      expect(result.current.error).toBe('Remove failed');

      // Non-Error discard failure, GatewayError status 0 transient fallback, updateFailure throw, and empty syncPendingUploads
      vi.spyOn(OfflineUploadQueue, 'remove').mockRejectedValueOnce('str-remove-err');
      await act(async () => {
        expect(await result.current.discardPendingUpload('doc_err2')).toBe(false);
      });
      expect(result.current.error).toBe('Failed to discard queued upload.');

      await act(async () => {
        expect(await result.current.syncPendingUploads()).toEqual({ synced: 0, failed: 0 });
      });

      vi.spyOn(gatewayClient, 'createVaultDocument').mockRejectedValueOnce(
        new GatewayError('Network offline', 0),
      );
      await act(async () => {
        await result.current.uploadDocument({ file: pdfFile, title: 'Status 0 Doc' });
      });
      expect(result.current.pendingUploads).toHaveLength(1);
      const status0Id = result.current.pendingUploads[0].id;

      // Sync with non-Error failure and updateFailure throwing
      vi.spyOn(gatewayClient, 'createVaultDocument').mockRejectedValueOnce('raw-sync-err');
      vi.spyOn(OfflineUploadQueue, 'updateFailure').mockRejectedValueOnce(new Error('IDB fail'));
      await act(async () => {
        const res = await result.current.syncPendingUploads();
        expect(res).toEqual({ synced: 0, failed: 1 });
      });
      expect(result.current.queueStatus).toMatch(/1 pending upload failed/i);

      await act(async () => {
        await result.current.discardPendingUpload(status0Id);
      });

      // syncPendingUploads propagates queue read error cleanly
      vi.spyOn(OfflineUploadQueue, 'list').mockRejectedValueOnce(new Error('Queue read fail'));
      await act(async () => {
        await expect(result.current.syncPendingUploads()).rejects.toThrow('Queue read fail');
      });

      // loadPendingQueue handles error gracefully on mount, and auto-syncs when online with pending entries
      vi.spyOn(OfflineUploadQueue, 'list').mockRejectedValueOnce(new Error('Mount queue fail'));
      const mountErrHook = renderHook(() => useVaultDocuments(true));
      await waitFor(() => {
        expect(mountErrHook.result.current.isLoading).toBe(false);
      });
      mountErrHook.unmount();

      // decryptPendingEntries ignores corrupt entry gracefully
      const corruptEntry: PendingVaultUpload = {
        id: 'doc_corrupt_0123456789ab',
        encryptedMetadata: {
          ciphertext: 'AAAA',
          iv: 'AAAAAAAAAAAAAAAA',
          authTag: 'AAAAAAAAAAAAAAAAAAAAAA==',
          keyId: 'v1',
        },
        encryptedBytes: new Uint8Array([0x02, 0x01]),
        createdAt: '2026-12-23T10:00:00.000Z',
        retryCount: 0,
      };
      onLineSpy.mockReturnValue(false);
      vi.spyOn(OfflineUploadQueue, 'list').mockResolvedValueOnce([corruptEntry]);
      const corruptHook = renderHook(() => useVaultDocuments(true));
      await waitFor(() => {
        expect(corruptHook.result.current.pendingUploads).toHaveLength(1);
      });
      expect(corruptHook.result.current.pendingMetadata[corruptEntry.id]).toBeUndefined();
      corruptHook.unmount();

      // Auto-sync on mount when online with 2 queued entries (covers plural synced message + mount auto-flush)
      onLineSpy.mockReturnValue(true);
      const entryA: PendingVaultUpload = { ...corruptEntry, id: 'doc_auto_a_0123456789' };
      const entryB: PendingVaultUpload = { ...corruptEntry, id: 'doc_auto_b_0123456789' };
      vi.spyOn(OfflineUploadQueue, 'list')
        .mockResolvedValueOnce([entryA, entryB])
        .mockResolvedValueOnce([entryA, entryB])
        .mockResolvedValueOnce([]);
      vi.spyOn(gatewayClient, 'createVaultDocument').mockImplementation(async (input) => ({
        id: input.id ?? 'doc_auto_x',
        encryptedMetadata: input.encryptedMetadata,
        createdAt: '2026-12-23T10:00:00.000Z',
        updatedAt: '2026-12-23T10:00:00.000Z',
      }));
      vi.spyOn(VaultStorageService, 'uploadBlob').mockResolvedValue('users/local/vault/blobs/x.enc');
      vi.spyOn(OfflineUploadQueue, 'remove').mockResolvedValue(undefined);
      const autoHook = renderHook(() => useVaultDocuments(true));
      await waitFor(() => {
        expect(autoHook.result.current.queueStatus).toMatch(/Synced 2 offline uploads/i);
      });
      autoHook.unmount();

      // Partial batch failure (1 synced, 1 failed) covers plural failed branch
      vi.spyOn(OfflineUploadQueue, 'list')
        .mockResolvedValueOnce([entryA, entryB])
        .mockResolvedValueOnce([entryB]);
      vi.spyOn(gatewayClient, 'createVaultDocument')
        .mockResolvedValueOnce({
          id: entryA.id,
          encryptedMetadata: entryA.encryptedMetadata,
          createdAt: entryA.createdAt,
          updatedAt: entryA.createdAt,
        })
        .mockRejectedValueOnce(new Error('Second failed'));
      vi.spyOn(VaultStorageService, 'uploadBlob').mockResolvedValueOnce('users/local/vault/blobs/a.enc');
      vi.spyOn(OfflineUploadQueue, 'updateFailure').mockResolvedValueOnce(entryB);
      await act(async () => {
        expect(await result.current.syncPendingUploads()).toEqual({ synced: 1, failed: 1 });
      });
      expect(result.current.queueStatus).toMatch(/Synced 1, 1 pending upload failed/i);

      // Non-Error from loadPendingQueue on mount
      vi.spyOn(OfflineUploadQueue, 'list').mockRejectedValueOnce('raw-queue-err');
      const rawErrHook = renderHook(() => useVaultDocuments(true));
      await waitFor(() => {
        expect(rawErrHook.result.current.isLoading).toBe(false);
      });
      rawErrHook.unmount();

      // Unmount while locked / unlocked with concurrent sync guard & 2 failed entries
      vi.spyOn(OfflineUploadQueue, 'list').mockResolvedValueOnce([entryA, entryB]);
      vi.spyOn(gatewayClient, 'createVaultDocument')
        .mockRejectedValueOnce(new Error('Fail A'))
        .mockRejectedValueOnce(new Error('Fail B'));
      vi.spyOn(OfflineUploadQueue, 'updateFailure').mockResolvedValue(entryA);
      await act(async () => {
        expect(await result.current.syncPendingUploads()).toEqual({ synced: 0, failed: 2 });
      });
      expect(result.current.queueStatus).toMatch(/2 pending uploads failed/i);

      // Non-Error transient failure during offline enqueue (and offline enqueue failure fallback)
      vi.spyOn(gatewayClient, 'createVaultDocument').mockRejectedValueOnce(
        new TypeError('Failed to fetch'),
      );
      vi.spyOn(OfflineUploadQueue, 'enqueue').mockRejectedValueOnce('str-queue-err');
      await act(async () => {
        await result.current.uploadDocument({ file: pdfFile, title: 'Queue Fail Doc' });
      });
      expect(result.current.error).toMatch(/Failed to fetch/i);

      // Concurrent sync / locked sync & retry guards
      ClientCryptoService.logout();
      await act(async () => {
        expect(await result.current.syncPendingUploads()).toEqual({ synced: 0, failed: 0 });
        expect(await result.current.retryPendingUpload('doc_any')).toBe(false);
      });
      ClientCryptoService.initializeSessionKey();

      // Retry with 0 pending entries and unmounted hook coverage
      vi.spyOn(OfflineUploadQueue, 'list').mockImplementation(
        () => new Promise((resolve) => setTimeout(() => resolve([]), 5)),
      );
      const unmountHook = renderHook(() => useVaultDocuments(true));
      unmountHook.unmount();
      await new Promise((r) => setTimeout(r, 15));

      // updateFailure non-Error catch path inside uploadSinglePendingEntry
      vi.spyOn(OfflineUploadQueue, 'list').mockResolvedValueOnce([entryA]);
      vi.spyOn(gatewayClient, 'createVaultDocument').mockRejectedValueOnce(new Error('Sync fail'));
      vi.spyOn(OfflineUploadQueue, 'updateFailure').mockRejectedValueOnce('str-upd-err');
      await act(async () => {
        expect(await result.current.syncPendingUploads()).toEqual({ synced: 0, failed: 1 });
      });

      // Double-click single-flight guard on syncPendingUploads
      let releaseList!: (val: PendingVaultUpload[]) => void;
      vi.spyOn(OfflineUploadQueue, 'list').mockImplementationOnce(
        () => new Promise((resolve) => { releaseList = resolve; }),
      );
      let firstPromise!: Promise<{ synced: number; failed: number }>;
      await act(async () => {
        firstPromise = result.current.syncPendingUploads();
        expect(await result.current.syncPendingUploads()).toEqual({ synced: 0, failed: 0 });
        releaseList([]);
        expect(await firstPromise).toEqual({ synced: 0, failed: 0 });
      });
    } finally {
      onLineSpy.mockRestore();
    }
  });

  it('auto-dismisses sync success banner after 5000ms when pendingUploads is empty and clears timeout on unmount', async () => {
    const docId = 'doc_autodismiss_01234567';
    const createdAt = '2026-12-29T10:00:00.000Z';
    const encryptedMetadata = await ClientCryptoService.encrypt({
      title: 'Synced Doc',
      collection: 'General',
      tags: [],
      fileName: 'synced.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 100,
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
      retryCount: 0,
    };

    const queue = new Map<string, PendingVaultUpload>([[docId, entry]]);
    vi.spyOn(OfflineUploadQueue, 'list').mockImplementation(async () => Array.from(queue.values()));
    vi.spyOn(OfflineUploadQueue, 'remove').mockImplementation(async (id) => {
      queue.delete(id);
    });
    vi.spyOn(gatewayClient, 'listVaultDocuments').mockResolvedValue([]);
    vi.spyOn(gatewayClient, 'createVaultDocument').mockResolvedValue({
      id: docId,
      encryptedMetadata,
      createdAt,
      updatedAt: createdAt,
    });
    vi.spyOn(VaultStorageService, 'uploadBlob').mockResolvedValue(
      `users/local/vault/blobs/${docId}.enc`,
    );

    const onLineSpy = vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
    vi.useFakeTimers();
    const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout');
    try {
      const { result, unmount } = renderHook(() => useVaultDocuments(true));

      // Wait for initial offline mount load, then flip online and run syncPendingUploads deterministically
      onLineSpy.mockReturnValue(true);
      await act(async () => {
        await result.current.syncPendingUploads();
      });

      expect(result.current.pendingUploads).toHaveLength(0);
      expect(result.current.queueStatus).toMatch(/Synced 1 offline upload/i);

      // Still visible right before 5000ms
      act(() => {
        vi.advanceTimersByTime(4999);
      });
      expect(result.current.queueStatus).toMatch(/Synced 1 offline upload/i);

      // Dismissed at 5000ms
      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(result.current.queueStatus).toBeNull();

      // Re-seed and test clearTimeout cleanup on unmount while timer is active
      queue.set(docId, entry);
      await act(async () => {
        await result.current.retryPendingUpload(docId);
      });
      expect(result.current.queueStatus).toBe('Synced queued upload to encrypted vault.');

      clearTimeoutSpy.mockClear();
      unmount();
      expect(clearTimeoutSpy).toHaveBeenCalled();
    } finally {
      clearTimeoutSpy.mockRestore();
      vi.useRealTimers();
      onLineSpy.mockRestore();
    }
  });
});
