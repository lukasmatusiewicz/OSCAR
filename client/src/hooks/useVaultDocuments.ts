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

/**
 * React hook for managing the Confidential Document Vault (v1.5c).
 * Handles client-side encryption/decryption of document metadata and PDF binaries,
 * collection/search filtering, and Vault Lock memory clearing.
 */
export function useVaultDocuments(hasActiveKey: boolean) {
  const [documents, setDocuments] = useState<EncryptedDocumentEntity[]>([]);
  const [decryptedMetadata, setDecryptedMetadata] = useState<
    Record<string, DocumentMetadataPayload>
  >({});
  const [undecryptableIds, setUndecryptableIds] = useState<Record<string, boolean>>({});
  const [selectedCollection, setSelectedCollection] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isUploading, setIsUploading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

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

  useEffect(() => {
    if (hasActiveKey) {
      void refreshDocuments();
    } else {
      setDecryptedMetadata({});
      setUndecryptableIds({});
    }
  }, [hasActiveKey, refreshDocuments]);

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

      try {
        const plainBuffer = await file.arrayBuffer();
        const plainBytes = new Uint8Array(plainBuffer);
        const aad = VaultStorageService.getBlobAad(docId);
        const encryptedBytes = await ClientCryptoService.encryptBytes(plainBytes, undefined, aad);

        const nowIso = new Date().toISOString();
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
          createdAt: nowIso,
          updatedAt: nowIso,
        });

        const encryptedMetadata = await ClientCryptoService.encrypt(metadata);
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
    refreshDocuments,
    uploadDocument,
    updateDocumentMetadata,
    deleteDocument,
    decryptDocumentBytes,
  };
}
