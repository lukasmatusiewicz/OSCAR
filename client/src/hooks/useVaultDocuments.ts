import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DOCUMENT_ID_PREFIX,
  DocumentMetadataPayload,
  DocumentMetadataPayloadSchema,
  EncryptedDocumentEntity,
  generateEntityId,
  SUPPORTED_VAULT_MIME_TYPES,
  type SupportedVaultMimeType,
} from '@oscar/shared';
import { ClientCryptoService } from '../services/ClientCryptoService';
import { gatewayClient, GatewayError } from '../services/GatewayClient';
import { OfflineUploadQueue, type PendingVaultUpload } from '../services/OfflineUploadQueue';
import { DocumentIndexCache } from '../services/DocumentIndexCache';
import { VaultStorageService } from '../services/VaultStorageService';
import { logger } from '../utils/logger';

export interface UploadVaultDocumentInput {
  file: File;
  title?: string;
  collection?: string;
  tags?: string[];
}

export interface UpdateVaultDocumentInput {
  title?: string;
  collection?: string;
  tags?: string[];
}

function isNotFoundBlobError(err: unknown): boolean {
  if (err instanceof GatewayError && err.status === 404) {
    return true;
  }
  if (typeof err === 'object' && err !== null) {
    const code = (err as { code?: unknown }).code;
    if (code === 'storage/object-not-found') {
      return true;
    }
  }
  return false;
}

function isBrowserOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

function isTransientNetworkError(err: unknown): boolean {
  if (err instanceof GatewayError) {
    return err.status === 0;
  }
  if (err instanceof TypeError) {
    return true;
  }
  if (err instanceof Error) {
    return /failed to fetch|network(?: error| request failed| down)?|load failed|err_internet_disconnected|offline/i.test(
      err.message,
    );
  }
  return false;
}

function isConflictError(err: unknown): boolean {
  return err instanceof GatewayError && err.status === 409;
}

/**
 * React hook for managing the Confidential Document Vault (v1.5c).
 * Handles client-side encryption/decryption of document metadata and PDF binaries,
 * zero-knowledge encrypted offline upload queueing, collection/search filtering,
 * and Vault Lock memory clearing.
 */
export function useVaultDocuments(hasActiveKey: boolean) {
  const [documents, setDocuments] = useState<EncryptedDocumentEntity[]>([]);
  const [decryptedMetadata, setDecryptedMetadata] = useState<
    Record<string, DocumentMetadataPayload>
  >({});
  const [undecryptableIds, setUndecryptableIds] = useState<Record<string, boolean>>({});
  const [pendingUploads, setPendingUploads] = useState<PendingVaultUpload[]>([]);
  const [pendingMetadata, setPendingMetadata] = useState<Record<string, DocumentMetadataPayload>>(
    {},
  );
  const [isSyncingQueue, setIsSyncingQueue] = useState<boolean>(false);
  const [queueStatus, setQueueStatus] = useState<string | null>(null);
  const [selectedCollection, setSelectedCollection] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isUploading, setIsUploading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const isMountedRef = useRef(true);
  const isSyncingRef = useRef(false);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const decryptPendingEntries = useCallback(async (entries: PendingVaultUpload[]) => {
    const nextPendingMeta: Record<string, DocumentMetadataPayload> = {};
    for (const entry of entries) {
      try {
        const raw = await ClientCryptoService.decrypt<unknown>(entry.encryptedMetadata);
        nextPendingMeta[entry.id] = DocumentMetadataPayloadSchema.parse(raw);
      } catch {
        // Keep entry queued even if encrypted with a different key; UI shows fallback label.
      }
    }

    if (isMountedRef.current) {
      setPendingMetadata(nextPendingMeta);
    }
  }, []);

  const loadPendingQueue = useCallback(async (): Promise<PendingVaultUpload[]> => {
    try {
      const entries = await OfflineUploadQueue.list();
      if (isMountedRef.current) {
        setPendingUploads(entries);
      }
      if (ClientCryptoService.hasSessionKey()) {
        await decryptPendingEntries(entries);
      } else if (isMountedRef.current) {
        setPendingMetadata({});
      }
      return entries;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to load offline upload queue.';
      logger.warn('useVaultDocuments', `loadPendingQueue failed: ${msg}`);
      return [];
    }
  }, [decryptPendingEntries]);

  const decryptDocuments = useCallback(async (docs: EncryptedDocumentEntity[]) => {
    if (!ClientCryptoService.hasSessionKey()) {
      if (isMountedRef.current) {
        setDecryptedMetadata({});
        setUndecryptableIds({});
      }
      return;
    }

    const nextDecrypted: Record<string, DocumentMetadataPayload> = {};
    const nextUndecryptable: Record<string, boolean> = {};

    for (const doc of docs) {
      try {
        const raw = await ClientCryptoService.decrypt<unknown>(doc.encryptedMetadata);
        nextDecrypted[doc.id] = DocumentMetadataPayloadSchema.parse(raw);
      } catch {
        nextUndecryptable[doc.id] = true;
      }
    }

    if (isMountedRef.current) {
      setDecryptedMetadata(nextDecrypted);
      setUndecryptableIds(nextUndecryptable);
    }
  }, []);

  const refreshDocuments = useCallback(async () => {
    if (!ClientCryptoService.hasSessionKey()) {
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      const docs = await gatewayClient.listVaultDocuments();
      if (!isMountedRef.current) return;
      setDocuments(docs);
      await decryptDocuments(docs);
    } catch (err: unknown) {
      if (isMountedRef.current) {
        const msg = err instanceof Error ? err.message : 'Failed to load vault documents.';
        logger.warn('useVaultDocuments', `refreshDocuments failed: ${msg}`);
        setError(msg);
      }
    } finally {
      if (isMountedRef.current) {
        setIsLoading(false);
      }
    }
  }, [decryptDocuments]);

  const uploadSinglePendingEntry = useCallback(
    async (entry: PendingVaultUpload): Promise<boolean> => {
      try {
        try {
          await gatewayClient.createVaultDocument({
            id: entry.id,
            encryptedMetadata: entry.encryptedMetadata,
          });
        } catch (metaErr: unknown) {
          if (!isConflictError(metaErr)) {
            throw metaErr;
          }
        }
        await VaultStorageService.uploadBlob(entry.id, entry.encryptedBytes);
        // Remove strictly after BOTH metadata creation and encrypted blob upload succeed.
        await OfflineUploadQueue.remove(entry.id);
        return true;
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Failed to sync queued upload.';
        logger.warn('useVaultDocuments', `Pending upload sync failed for ${entry.id}: ${msg}`);
        try {
          await OfflineUploadQueue.updateFailure(entry.id, msg);
        } catch (queueErr: unknown) {
          logger.warn(
            'useVaultDocuments',
            `Failed to persist retry failure for ${entry.id}: ${
              queueErr instanceof Error ? queueErr.message : String(queueErr)
            }`,
          );
        }
        return false;
      }
    },
    [],
  );

  const syncPendingUploads = useCallback(async (): Promise<{ synced: number; failed: number }> => {
    if (isSyncingRef.current || !ClientCryptoService.hasSessionKey() || isBrowserOffline()) {
      return { synced: 0, failed: 0 };
    }

    isSyncingRef.current = true;
    if (isMountedRef.current) {
      setIsSyncingQueue(true);
    }

    let synced = 0;
    let failed = 0;
    try {
      const entries = await OfflineUploadQueue.list();
      if (entries.length === 0) {
        if (isMountedRef.current) {
          setPendingUploads([]);
          setPendingMetadata({});
        }
        return { synced: 0, failed: 0 };
      }

      for (const entry of entries) {
        const ok = await uploadSinglePendingEntry(entry);
        if (ok) {
          synced += 1;
        } else {
          failed += 1;
        }
      }

      await loadPendingQueue();
      if (synced > 0) {
        await refreshDocuments();
      }
      if (isMountedRef.current) {
        if (failed === 0 && synced > 0) {
          setQueueStatus(
            `Synced ${synced} offline upload${synced === 1 ? '' : 's'} to encrypted vault.`,
          );
        } else if (failed > 0) {
          setQueueStatus(
            `Synced ${synced}, ${failed} pending upload${failed === 1 ? '' : 's'} failed — will retry when online.`,
          );
        }
      }
      return { synced, failed };
    } finally {
      isSyncingRef.current = false;
      if (isMountedRef.current) {
        setIsSyncingQueue(false);
      }
    }
  }, [loadPendingQueue, refreshDocuments, uploadSinglePendingEntry]);

  const retryPendingUpload = useCallback(
    async (id: string): Promise<boolean> => {
      if (isSyncingRef.current || !ClientCryptoService.hasSessionKey()) {
        return false;
      }

      isSyncingRef.current = true;
      if (isMountedRef.current) {
        setIsSyncingQueue(true);
        setError(null);
      }

      try {
        const entries = await OfflineUploadQueue.list();
        const target = entries.find((entry) => entry.id === id);
        if (!target) {
          await loadPendingQueue();
          return false;
        }
        const ok = await uploadSinglePendingEntry(target);
        await loadPendingQueue();
        if (ok) {
          await refreshDocuments();
          if (isMountedRef.current) {
            setQueueStatus('Synced queued upload to encrypted vault.');
          }
        } else if (isMountedRef.current) {
          setQueueStatus('Sync failed — upload remains encrypted in the offline queue.');
        }
        return ok;
      } finally {
        isSyncingRef.current = false;
        if (isMountedRef.current) {
          setIsSyncingQueue(false);
        }
      }
    },
    [loadPendingQueue, refreshDocuments, uploadSinglePendingEntry],
  );

  const discardPendingUpload = useCallback(async (id: string): Promise<boolean> => {
    try {
      await OfflineUploadQueue.remove(id);
      if (isMountedRef.current) {
        setPendingUploads((prev) => prev.filter((entry) => entry.id !== id));
        setPendingMetadata((prev) => {
          if (!prev[id]) return prev;
          const next = { ...prev };
          delete next[id];
          return next;
        });
        setQueueStatus('Discarded queued offline upload.');
      }
      return true;
    } catch (err: unknown) {
      if (isMountedRef.current) {
        const msg = err instanceof Error ? err.message : 'Failed to discard queued upload.';
        setError(msg);
      }
      return false;
    }
  }, []);

  useEffect(() => {
    if (hasActiveKey) {
      void refreshDocuments();
      void loadPendingQueue().then((entries) => {
        if (entries.length > 0 && !isBrowserOffline()) {
          void syncPendingUploads();
        }
      });
    } else {
      setDecryptedMetadata({});
      setUndecryptableIds({});
      setPendingMetadata({});
      void loadPendingQueue();
    }
  }, [hasActiveKey, refreshDocuments, loadPendingQueue, syncPendingUploads]);

  useEffect(() => {
    if (
      pendingUploads.length !== 0 ||
      !queueStatus ||
      !/^Synced\s+(queued upload|\d+\s+offline upload)/i.test(queueStatus)
    ) {
      return undefined;
    }

    const timerId = setTimeout(() => {
      if (isMountedRef.current) {
        setQueueStatus(null);
      }
    }, 5000);

    return () => {
      clearTimeout(timerId);
    };
  }, [pendingUploads.length, queueStatus]);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return undefined;
    }
    const handleOnline = () => {
      if (ClientCryptoService.hasSessionKey()) {
        void syncPendingUploads();
      }
    };
    window.addEventListener('online', handleOnline);
    return () => {
      window.removeEventListener('online', handleOnline);
    };
  }, [syncPendingUploads]);

  const uploadDocument = useCallback(
    async (input: UploadVaultDocumentInput): Promise<EncryptedDocumentEntity | null> => {
      if (!ClientCryptoService.hasSessionKey()) {
        setError('Active Vault DEK required to encrypt and upload documents.');
        return null;
      }

      const { file } = input;
      const lowerName = file.name.toLowerCase();
      let resolvedMimeType: SupportedVaultMimeType | null = null;
      if (SUPPORTED_VAULT_MIME_TYPES.includes(file.type as SupportedVaultMimeType)) {
        resolvedMimeType = file.type as SupportedVaultMimeType;
      } else if (lowerName.endsWith('.pdf')) {
        resolvedMimeType = 'application/pdf';
      } else if (lowerName.endsWith('.epub')) {
        resolvedMimeType = 'application/epub+zip';
      }
      if (!resolvedMimeType) {
        setError('Only PDF and EPUB (.epub) documents are supported in the Confidential Vault.');
        return null;
      }
      if (file.size <= 0) {
        setError('Cannot upload an empty file.');
        return null;
      }

      setIsUploading(true);
      setError(null);
      const docId = generateEntityId(DOCUMENT_ID_PREFIX);
      let metadataCreated = false;
      let encryptedMetadataForQueue: PendingVaultUpload['encryptedMetadata'] | null = null;
      let encryptedBytesForQueue: Uint8Array | null = null;
      let metadataForQueue: DocumentMetadataPayload | null = null;
      let createdAtIso = new Date().toISOString();

      try {
        const plainBuffer = await file.arrayBuffer();
        const plainBytes = new Uint8Array(plainBuffer);
        const aad = VaultStorageService.getBlobAad(docId);
        const encryptedBytes = await ClientCryptoService.encryptBytes(plainBytes, undefined, aad);
        encryptedBytesForQueue = encryptedBytes;

        createdAtIso = new Date().toISOString();
        const storagePath = VaultStorageService.getBlobPath(docId);
        const cleanTitle =
          input.title?.trim() ||
          file.name.replace(/\.(pdf|epub)$/i, '').trim() ||
          'Untitled Document';
        const cleanCollection = input.collection?.trim() || 'General';
        const cleanTags = (input.tags ?? [])
          .map((t) => t.trim())
          .filter((t) => t.length > 0)
          .slice(0, 20);

        const metadata: DocumentMetadataPayload = DocumentMetadataPayloadSchema.parse({
          title: cleanTitle,
          collection: cleanCollection,
          tags: cleanTags,
          fileName: file.name,
          mimeType: resolvedMimeType,
          sizeBytes: plainBytes.byteLength,
          storagePath,
          createdAt: createdAtIso,
          updatedAt: createdAtIso,
        });
        metadataForQueue = metadata;

        const encryptedMetadata = await ClientCryptoService.encrypt(metadata);
        encryptedMetadataForQueue = encryptedMetadata;

        if (isBrowserOffline()) {
          const entry: PendingVaultUpload = {
            id: docId,
            encryptedMetadata,
            encryptedBytes,
            createdAt: createdAtIso,
            retryCount: 0,
          };
          await OfflineUploadQueue.enqueue(entry);
          if (isMountedRef.current) {
            setPendingUploads((prev) => [...prev, entry]);
            setPendingMetadata((prev) => ({ ...prev, [entry.id]: metadata }));
            setQueueStatus('Saved offline — encrypted and queued for sync.');
          }
          return null;
        }

        const created = await gatewayClient.createVaultDocument({
          id: docId,
          encryptedMetadata,
        });
        metadataCreated = true;

        await VaultStorageService.uploadBlob(docId, encryptedBytes);

        if (isMountedRef.current) {
          setDocuments((prev) => [created, ...prev]);
          setDecryptedMetadata((prev) => ({ ...prev, [created.id]: metadata }));
        }
        return created;
      } catch (err: unknown) {
        if (encryptedMetadataForQueue && encryptedBytesForQueue && isTransientNetworkError(err)) {
          const entry: PendingVaultUpload = {
            id: docId,
            encryptedMetadata: encryptedMetadataForQueue,
            encryptedBytes: encryptedBytesForQueue,
            createdAt: createdAtIso,
            retryCount: 0,
            lastError: err instanceof Error ? err.message : 'Network unavailable',
          };
          try {
            await OfflineUploadQueue.enqueue(entry);
            if (isMountedRef.current) {
              setPendingUploads((prev) => [...prev, entry]);
              if (metadataForQueue) {
                setPendingMetadata((prev) => ({ ...prev, [entry.id]: metadataForQueue! }));
              }
              setQueueStatus('Saved offline — encrypted and queued for sync.');
            }
            return null;
          } catch (queueErr: unknown) {
            logger.warn(
              'useVaultDocuments',
              `Failed to queue offline upload after network error: ${
                queueErr instanceof Error ? queueErr.message : String(queueErr)
              }`,
            );
          }
        }
        if (metadataCreated) {
          await gatewayClient.deleteVaultDocument(docId).catch(() => undefined);
        }
        if (isMountedRef.current) {
          const msg = err instanceof Error ? err.message : 'Failed to upload encrypted document.';
          logger.warn('useVaultDocuments', `uploadDocument failed: ${msg}`);
          setError(msg);
        }
        return null;
      } finally {
        if (isMountedRef.current) {
          setIsUploading(false);
        }
      }
    },
    [],
  );

  const updateDocumentMetadata = useCallback(
    async (docId: string, updates: UpdateVaultDocumentInput): Promise<boolean> => {
      const existing = decryptedMetadata[docId];
      if (!existing || !ClientCryptoService.hasSessionKey()) {
        return false;
      }

      setError(null);
      try {
        const nextMetadata = DocumentMetadataPayloadSchema.parse({
          ...existing,
          title:
            updates.title !== undefined ? updates.title.trim() || existing.title : existing.title,
          collection:
            updates.collection !== undefined
              ? updates.collection.trim() || 'General'
              : existing.collection,
          tags:
            updates.tags !== undefined
              ? updates.tags
                  .map((t) => t.trim())
                  .filter((t) => t.length > 0)
                  .slice(0, 20)
              : existing.tags,
          updatedAt: new Date().toISOString(),
        });

        const encryptedMetadata = await ClientCryptoService.encrypt(nextMetadata);
        const updated = await gatewayClient.updateVaultDocument(docId, { encryptedMetadata });

        if (isMountedRef.current) {
          setDocuments((prev) => prev.map((d) => (d.id === docId ? updated : d)));
          setDecryptedMetadata((prev) => ({ ...prev, [docId]: nextMetadata }));
        }
        return true;
      } catch (err: unknown) {
        if (isMountedRef.current) {
          setError(err instanceof Error ? err.message : 'Failed to update document metadata.');
        }
        return false;
      }
    },
    [decryptedMetadata],
  );

  const deleteDocument = useCallback(async (docId: string): Promise<boolean> => {
    setError(null);
    try {
      try {
        await VaultStorageService.deleteBlob(docId);
      } catch (blobErr: unknown) {
        if (isNotFoundBlobError(blobErr)) {
          logger.warn(
            'useVaultDocuments',
            `Encrypted blob not found during deletion for ${docId}; continuing metadata deletion`,
          );
        } else {
          logger.warn(
            'useVaultDocuments',
            `Encrypted blob deletion failed for ${docId}: ${
              blobErr instanceof Error ? blobErr.message : String(blobErr)
            }`,
          );
          throw blobErr;
        }
      }
      await gatewayClient.deleteVaultDocument(docId);
      try {
        await DocumentIndexCache.remove(docId);
      } catch (cacheErr: unknown) {
        logger.warn(
          'useVaultDocuments',
          `Failed to remove encrypted index cache for ${docId}: ${
            cacheErr instanceof Error ? cacheErr.message : String(cacheErr)
          }`,
        );
      }
      if (isMountedRef.current) {
        setDocuments((prev) => prev.filter((d) => d.id !== docId));
        setDecryptedMetadata((prev) => {
          const next = { ...prev };
          delete next[docId];
          return next;
        });
        setUndecryptableIds((prev) => {
          if (!prev[docId]) return prev;
          const next = { ...prev };
          delete next[docId];
          return next;
        });
      }
      return true;
    } catch (err: unknown) {
      if (isMountedRef.current) {
        setError(err instanceof Error ? err.message : 'Failed to delete document.');
      }
      return false;
    }
  }, []);

  const decryptDocumentBytes = useCallback(async (docId: string): Promise<Uint8Array> => {
    if (!ClientCryptoService.hasSessionKey()) {
      throw new Error('Vault is locked. Unlock your DEK to view documents.');
    }
    const encryptedBytes = await VaultStorageService.downloadBlob(docId);
    const aad = VaultStorageService.getBlobAad(docId);
    return await ClientCryptoService.decryptBytes(encryptedBytes, undefined, aad);
  }, []);

  const collections = useMemo(() => {
    const set = new Set<string>(['General']);
    for (const meta of Object.values(decryptedMetadata)) {
      if (meta.collection) {
        set.add(meta.collection);
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [decryptedMetadata]);

  const filteredDocuments = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return documents.filter((doc) => {
      const meta = decryptedMetadata[doc.id];
      if (!meta) {
        return selectedCollection === 'ALL' && query.length === 0;
      }
      if (selectedCollection !== 'ALL' && meta.collection !== selectedCollection) {
        return false;
      }
      if (!query) {
        return true;
      }
      const haystack = [meta.title, meta.fileName, meta.collection, ...meta.tags]
        .join(' ')
        .toLowerCase();
      return haystack.includes(query);
    });
  }, [documents, decryptedMetadata, selectedCollection, searchQuery]);

  return {
    documents,
    filteredDocuments,
    decryptedMetadata,
    undecryptableIds,
    collections,
    selectedCollection,
    setSelectedCollection,
    searchQuery,
    setSearchQuery,
    isLoading,
    isUploading,
    error,
    pendingUploads,
    pendingMetadata,
    isSyncingQueue,
    queueStatus,
    refreshDocuments,
    uploadDocument,
    updateDocumentMetadata,
    deleteDocument,
    decryptDocumentBytes,
    syncPendingUploads,
    retryPendingUpload,
    discardPendingUpload,
  };
}
