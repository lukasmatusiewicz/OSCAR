import { getApp, getApps } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { DocumentIndexSchema, type DocumentIndex } from '@oscar/shared';
import { ClientCryptoService } from './ClientCryptoService';

const DB_NAME = 'oscar_doc_index';
const DB_VERSION = 1;
const STORE_NAME = 'encrypted_indexes';

interface EncryptedIndexRecord {
  docId: string;
  encryptedBytes: Uint8Array;
  updatedAt: string;
}

export interface DocumentIndexCacheDependencies {
  indexedDB?: IDBFactory;
  uid?: string;
}

function getIndexedDB(deps?: DocumentIndexCacheDependencies): IDBFactory | undefined {
  return deps?.indexedDB ?? (typeof indexedDB !== 'undefined' ? indexedDB : undefined);
}

function getAuthenticatedUid(deps?: DocumentIndexCacheDependencies): string {
  if (deps?.uid) {
    return deps.uid;
  }
  if (getApps().length === 0) {
    return 'local-dev-user';
  }
  let uid: string | undefined;
  try {
    uid = getAuth(getApp()).currentUser?.uid;
  } catch (err) {
    throw new Error('Authenticated Firebase user is required for document index access.', {
      cause: err,
    });
  }
  if (!uid) {
    throw new Error('Authenticated Firebase user is required for document index access.');
  }
  return uid;
}

function openIndexDatabase(idb: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = idb.open(DB_NAME, DB_VERSION);
    let settled = false;
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'docId' });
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
        reject(request.error ?? new Error('Failed to open encrypted document index database'));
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

/**
 * Encrypted local IndexedDB cache for parsed document search chunks.
 * Stores ONLY AES-256-GCM 0x02 AAD-bound ciphertext (`oscar-index-v1|<uid>|<docId>`).
 * Zero cleartext chunk text is ever written to disk.
 */
export class DocumentIndexCache {
  public static getIndexAad(docId: string, deps?: DocumentIndexCacheDependencies): Uint8Array {
    const uid = getAuthenticatedUid(deps);
    return new TextEncoder().encode(`oscar-index-v1|${uid}|${docId}`);
  }

  public static async get(
    docId: string,
    deps?: DocumentIndexCacheDependencies,
  ): Promise<DocumentIndex | null> {
    const idb = getIndexedDB(deps);
    if (!idb || typeof idb.open !== 'function') {
      return null;
    }

    let db: IDBDatabase | null = null;
    try {
      db = await openIndexDatabase(idb);
      const record = await runReadTransaction<EncryptedIndexRecord | undefined>(
        db,
        'Failed to read encrypted document index',
        (store) => store.get(docId),
      );
      if (!record) {
        return null;
      }

      const aad = this.getIndexAad(docId, deps);
      const decryptedBytes = await ClientCryptoService.decryptBytes(
        record.encryptedBytes,
        undefined,
        aad,
      );
      const parsed = JSON.parse(new TextDecoder().decode(decryptedBytes)) as unknown;
      return DocumentIndexSchema.parse(parsed);
    } finally {
      db?.close();
    }
  }

  public static async put(
    index: DocumentIndex,
    deps?: DocumentIndexCacheDependencies,
  ): Promise<void> {
    const validated = DocumentIndexSchema.parse(index);
    const idb = getIndexedDB(deps);
    if (!idb || typeof idb.open !== 'function') {
      throw new Error('IndexedDB is unavailable; cannot cache encrypted document index.');
    }

    const jsonBytes = new TextEncoder().encode(JSON.stringify(validated));
    const aad = this.getIndexAad(validated.docId, deps);
    const encryptedBytes = await ClientCryptoService.encryptBytes(jsonBytes, undefined, aad);

    let db: IDBDatabase | null = null;
    try {
      db = await openIndexDatabase(idb);
      const record: EncryptedIndexRecord = {
        docId: validated.docId,
        encryptedBytes,
        updatedAt: validated.updatedAt,
      };
      await runWriteTransaction(db, 'Failed to write encrypted document index', (store) =>
        store.put(record),
      );
    } finally {
      db?.close();
    }
  }

  public static async remove(docId: string, deps?: DocumentIndexCacheDependencies): Promise<void> {
    const idb = getIndexedDB(deps);
    if (!idb || typeof idb.open !== 'function') {
      return;
    }

    let db: IDBDatabase | null = null;
    try {
      db = await openIndexDatabase(idb);
      await runWriteTransaction(db, 'Failed to remove encrypted document index', (store) =>
        store.delete(docId),
      );
    } finally {
      db?.close();
    }
  }

  public static async listDocIds(deps?: DocumentIndexCacheDependencies): Promise<string[]> {
    const idb = getIndexedDB(deps);
    if (!idb || typeof idb.open !== 'function') {
      return [];
    }

    let db: IDBDatabase | null = null;
    try {
      db = await openIndexDatabase(idb);
      const records =
        (await runReadTransaction<EncryptedIndexRecord[] | undefined>(
          db,
          'Failed to list encrypted document indexes',
          (store) => store.getAll(),
        )) ?? [];
      return records.map((r) => r.docId);
    } finally {
      db?.close();
    }
  }

  public static async clear(deps?: DocumentIndexCacheDependencies): Promise<void> {
    const idb = getIndexedDB(deps);
    if (!idb || typeof idb.open !== 'function') {
      return;
    }

    let db: IDBDatabase | null = null;
    try {
      db = await openIndexDatabase(idb);
      await runWriteTransaction(db, 'Failed to clear encrypted document index cache', (store) =>
        store.clear(),
      );
    } finally {
      db?.close();
    }
  }
}
