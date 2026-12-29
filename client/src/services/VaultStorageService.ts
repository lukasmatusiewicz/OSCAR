import { getApp, getApps } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { deleteObject, getBytes, getStorage, ref, uploadBytesResumable } from 'firebase/storage';
import { gatewayClient } from './GatewayClient';
import { logger } from '../utils/logger';

function getConfiguredBucket(): string | undefined {
  if (typeof import.meta === 'undefined') {
    return undefined;
  }
  const raw = import.meta.env?.VITE_FIREBASE_STORAGE_BUCKET;
  return typeof raw === 'string' && raw.trim().length > 0 ? raw.trim() : undefined;
}

/**
 * Returns true when VITE_FIREBASE_STORAGE_BUCKET is configured and a Firebase App is initialized.
 */
export function isFirebaseStorageConfigured(): boolean {
  return Boolean(getConfiguredBucket()) && getApps().length > 0;
}

function getAuthenticatedUid(): string | null {
  if (getApps().length === 0) {
    return null;
  }
  try {
    return getAuth(getApp()).currentUser?.uid ?? null;
  } catch {
    return null;
  }
}

function isFirebaseAppInitialized(): boolean {
  return getApps().length > 0;
}

function resolveUidOrThrow(context: string, localFallback: string): string {
  if (isFirebaseStorageConfigured() || isFirebaseAppInitialized()) {
    const uid = getAuthenticatedUid();
    if (!uid) {
      throw new Error(`Authenticated Firebase user is required for ${context}.`);
    }
    return uid;
  }
  return localFallback;
}

/**
 * Vault binary blob storage abstraction (v1.5c).
 * Uses direct resumable Firebase Cloud Storage transfers (`users/{uid}/vault/blobs/{docId}.enc`)
 * when configured, and falls back cleanly to GatewayClient (`/api/vault/documents/:id/blob`)
 * in local dev / Playwright E2E environments.
 */
export class VaultStorageService {
  /**
   * Computes the canonical encrypted blob storage path for a document.
   * Fails closed when Firebase is configured/initialized and no user is authenticated.
   */
  public static getBlobPath(docId: string): string {
    const uid = resolveUidOrThrow('vault storage path', 'local');
    return `users/${uid}/vault/blobs/${docId}.enc`;
  }

  /**
   * Computes AES-256-GCM Additional Authenticated Data (AAD) binding an encrypted blob
   * to the active user UID and document ID (`oscar-blob-v1|<uid>|<docId>`).
   * Fails closed when Firebase is configured/initialized and no user is authenticated.
   * Falls back to `'local-dev-user'` only in local dev / E2E environments without Firebase Auth.
   */
  public static getBlobAad(docId: string): Uint8Array {
    const uid = resolveUidOrThrow('blob AAD', 'local-dev-user');
    return new TextEncoder().encode(`oscar-blob-v1|${uid}|${docId}`);
  }

  /**
   * Uploads encrypted binary bytes for a document.
   * Returns the storage path used.
   */
  public static async uploadBlob(
    docId: string,
    encryptedBytes: Uint8Array,
    onProgress?: (progress: number) => void,
  ): Promise<string> {
    if (isFirebaseStorageConfigured()) {
      const uid = getAuthenticatedUid();
      if (!uid) {
        throw new Error('Authenticated Firebase user is required for Cloud Storage upload.');
      }
      const storagePath = `users/${uid}/vault/blobs/${docId}.enc`;
      const storage = getStorage(getApp());
      const storageRef = ref(storage, storagePath);
      const uploadTask = uploadBytesResumable(storageRef, encryptedBytes, {
        contentType: 'application/octet-stream',
      });

      await new Promise<void>((resolve, reject) => {
        uploadTask.on(
          'state_changed',
          (snapshot) => {
            if (onProgress && snapshot.totalBytes > 0) {
              onProgress(snapshot.bytesTransferred / snapshot.totalBytes);
            }
          },
          (error) => {
            reject(error);
          },
          () => {
            onProgress?.(1);
            resolve();
          },
        );
      });

      logger.info('VaultStorageService', `Uploaded encrypted blob to Cloud Storage for ${docId}`);
      return storagePath;
    }

    await gatewayClient.uploadVaultDocumentBlob(docId, encryptedBytes);
    onProgress?.(1);
    logger.info('VaultStorageService', `Uploaded encrypted blob via gateway fallback for ${docId}`);
    return this.getBlobPath(docId);
  }

  /**
   * Downloads encrypted binary bytes for a document.
   */
  public static async downloadBlob(docId: string): Promise<Uint8Array> {
    if (isFirebaseStorageConfigured()) {
      const uid = getAuthenticatedUid();
      if (!uid) {
        throw new Error('Authenticated Firebase user is required for Cloud Storage download.');
      }
      const storage = getStorage(getApp());
      const storageRef = ref(storage, `users/${uid}/vault/blobs/${docId}.enc`);
      const buffer = await getBytes(storageRef);
      return new Uint8Array(buffer);
    }

    return await gatewayClient.downloadVaultDocumentBlob(docId);
  }

  /**
   * Deletes encrypted binary bytes for a document.
   */
  public static async deleteBlob(docId: string): Promise<void> {
    if (isFirebaseStorageConfigured()) {
      const uid = getAuthenticatedUid();
      if (!uid) {
        throw new Error('Authenticated Firebase user is required for Cloud Storage delete.');
      }
      const storage = getStorage(getApp());
      const storageRef = ref(storage, `users/${uid}/vault/blobs/${docId}.enc`);
      await deleteObject(storageRef);
      return;
    }

    await gatewayClient.deleteVaultDocumentBlob(docId);
  }
}
