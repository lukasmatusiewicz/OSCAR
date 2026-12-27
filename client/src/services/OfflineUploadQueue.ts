import type { EncryptedPayload } from '@oscar/shared';
import { logger } from '../utils/logger';

const DB_NAME = 'oscar_offline_uploads';
const DB_VERSION = 1;
const STORE_NAME = 'pending_uploads';

export interface PendingVaultUpload {
  id: string;
  encryptedMetadata: EncryptedPayload;
  encryptedBytes: Uint8Array;
  createdAt: string;
  retryCount: number;
  lastError?: string;
}

export interface OfflineUploadQueueDependencies {
  indexedDB?: IDBFactory;
}

function getIndexedDB(deps?: OfflineUploadQueueDependencies): IDBFactory | undefined {
  return deps?.indexedDB ?? (typeof indexedDB !== 'undefined' ? indexedDB : undefined);
}

function openQueueDatabase(idb: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = idb.open(DB_NAME, DB_VERSION);
    let settled = false;
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => {
      if (!settled) {
        settled = true;
        resolve(request.result);
      }
    };
    request.onerror = () => {
      if (!settled) {
        settled = true;
        reject(request.error ?? new Error('Failed to open offline upload queue database'));
      }
    };
  });
}

function runWriteTransaction(
  db: IDBDatabase,
  fallbackMessage: string,
  operation: (store: IDBObjectStore) => IDBRequest,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    let settled = false;
    const fail = (err: unknown) => {
      if (!settled) {
        settled = true;
        reject(err instanceof Error ? err : new Error(fallbackMessage));
      }
    };
    tx.oncomplete = () => {
      if (!settled) {
        settled = true;
        resolve();
      }
    };
    tx.onerror = () => fail(tx.error);
    tx.onabort = () => fail(tx.error);

    const req = operation(tx.objectStore(STORE_NAME));
    req.onerror = () => fail(req.error);
  });
}

function runReadTransaction<T>(
  db: IDBDatabase,
  fallbackMessage: string,
  operation: (store: IDBObjectStore) => IDBRequest,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    let settled = false;
    const fail = (err: unknown) => {
      if (!settled) {
        settled = true;
        reject(err instanceof Error ? err : new Error(fallbackMessage));
      }
    };
    tx.onerror = () => fail(tx.error);
    tx.onabort = () => fail(tx.error);

    const req = operation(tx.objectStore(STORE_NAME));
    req.onsuccess = () => {
      if (!settled) {
        settled = true;
        resolve(req.result as T);
      }
    };
    req.onerror = () => fail(req.error);
  });
}

function formatError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Zero-Knowledge Encrypted Offline Upload Queue backed by IndexedDB.
 * Stores ONLY AES-256-GCM encrypted metadata and encrypted document bytes
 * (versioned 0x02 format bound to `oscar-blob-v1|<uid>|<docId>` AAD).
 * Never persists cleartext document content or metadata on disk.
 */
export class OfflineUploadQueue {
  /**
   * Persists an encrypted vault upload entry in IndexedDB.
   * Resolves only after the IndexedDB transaction commits (`tx.oncomplete`).
   */
  public static async enqueue(
    entry: PendingVaultUpload,
    deps?: OfflineUploadQueueDependencies,
  ): Promise<void> {
    const idb = getIndexedDB(deps);
    if (!idb || typeof idb.open !== 'function') {
      const err = new Error('IndexedDB is unavailable; cannot queue encrypted offline upload.');
      logger.error('OfflineUploadQueue', err.message, { id: entry.id });
      throw err;
    }

    let db: IDBDatabase | null = null;
    try {
      db = await openQueueDatabase(idb);
      const record: PendingVaultUpload = {
        id: entry.id,
        encryptedMetadata: entry.encryptedMetadata,
        encryptedBytes: entry.encryptedBytes,
        createdAt: entry.createdAt,
        retryCount: entry.retryCount,
        ...(entry.lastError !== undefined ? { lastError: entry.lastError } : {}),
      };
      await runWriteTransaction(db, 'Failed to write pending upload record', (store) =>
        store.put(record),
      );
      logger.info('OfflineUploadQueue', 'Queued encrypted vault upload for offline sync', {
        id: entry.id,
      });
    } catch (err: unknown) {
      logger.error('OfflineUploadQueue', 'Failed to enqueue encrypted vault upload', {
        id: entry.id,
        error: formatError(err),
      });
      throw err;
    } finally {
      db?.close();
    }
  }

  /**
   * Lists all queued encrypted uploads ordered oldest-first by `createdAt`.
   */
  public static async list(deps?: OfflineUploadQueueDependencies): Promise<PendingVaultUpload[]> {
    const idb = getIndexedDB(deps);
    if (!idb || typeof idb.open !== 'function') {
      logger.warn('OfflineUploadQueue', 'IndexedDB is unavailable; returning empty offline queue');
      return [];
    }

    let db: IDBDatabase | null = null;
    try {
      db = await openQueueDatabase(idb);
      const records =
        (await runReadTransaction<PendingVaultUpload[] | undefined>(
          db,
          'Failed to list pending upload records',
          (store) => store.getAll(),
        )) ?? [];
      return [...records].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    } catch (err: unknown) {
      logger.warn('OfflineUploadQueue', 'Failed to list offline upload queue', {
        error: formatError(err),
      });
      throw err;
    } finally {
      db?.close();
    }
  }

  /**
   * Removes a queued upload by document ID after both metadata and blob sync succeed.
   * Resolves only after `tx.oncomplete`.
   */
  public static async remove(id: string, deps?: OfflineUploadQueueDependencies): Promise<void> {
    const idb = getIndexedDB(deps);
    if (!idb || typeof idb.open !== 'function') {
      logger.warn('OfflineUploadQueue', 'IndexedDB is unavailable; cannot remove queued upload', {
        id,
      });
      return;
    }

    let db: IDBDatabase | null = null;
    try {
      db = await openQueueDatabase(idb);
      await runWriteTransaction(db, 'Failed to delete pending upload record', (store) =>
        store.delete(id),
      );
      logger.info('OfflineUploadQueue', 'Removed synced upload from offline queue', { id });
    } catch (err: unknown) {
      logger.warn('OfflineUploadQueue', 'Failed to remove upload from offline queue', {
        id,
        error: formatError(err),
      });
      throw err;
    } finally {
      db?.close();
    }
  }

  /**
   * Increments `retryCount` and stores the latest sync failure message for a queued upload.
   * Resolves only after `tx.oncomplete`.
   */
  public static async updateFailure(
    id: string,
    message: string,
    deps?: OfflineUploadQueueDependencies,
  ): Promise<PendingVaultUpload | null> {
    const idb = getIndexedDB(deps);
    if (!idb || typeof idb.open !== 'function') {
      logger.warn(
        'OfflineUploadQueue',
        'IndexedDB is unavailable; cannot update failure state for queued upload',
        { id },
      );
      return null;
    }

    let db: IDBDatabase | null = null;
    try {
      db = await openQueueDatabase(idb);
      const existing = await runReadTransaction<PendingVaultUpload | undefined>(
        db,
        'Failed to read pending upload record',
        (store) => store.get(id),
      );
      if (!existing) {
        logger.warn('OfflineUploadQueue', 'Attempted to update missing queued upload', { id });
        return null;
      }
      const updated: PendingVaultUpload = {
        ...existing,
        retryCount: existing.retryCount + 1,
        lastError: message,
      };
      await runWriteTransaction(db, 'Failed to write pending upload record', (store) =>
        store.put(updated),
      );
      logger.warn('OfflineUploadQueue', 'Updated failure status for queued upload', {
        id,
        retryCount: updated.retryCount,
        lastError: message,
      });
      return updated;
    } catch (err: unknown) {
      logger.error('OfflineUploadQueue', 'Failed to update failure status for queued upload', {
        id,
        error: formatError(err),
      });
      throw err;
    } finally {
      db?.close();
    }
  }

  /**
   * Clears all entries from the offline upload queue.
   * Resolves only after `tx.oncomplete`.
   */
  public static async clear(deps?: OfflineUploadQueueDependencies): Promise<void> {
    const idb = getIndexedDB(deps);
    if (!idb || typeof idb.open !== 'function') {
      logger.warn('OfflineUploadQueue', 'IndexedDB is unavailable; cannot clear offline queue');
      return;
    }

    let db: IDBDatabase | null = null;
    try {
      db = await openQueueDatabase(idb);
      await runWriteTransaction(db, 'Failed to clear offline upload queue', (store) =>
        store.clear(),
      );
      logger.info('OfflineUploadQueue', 'Cleared offline upload queue');
    } catch (err: unknown) {
      logger.error('OfflineUploadQueue', 'Failed to clear offline upload queue', {
        error: formatError(err),
      });
      throw err;
    } finally {
      db?.close();
    }
  }
}
