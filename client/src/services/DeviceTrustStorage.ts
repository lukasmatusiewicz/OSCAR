import {
  AES_GCM_ALGORITHM,
  AES_GCM_IV_BYTES,
  AES_GCM_KEY_BYTES,
  AES_GCM_TAG_BITS,
  TRUST_DEVICE_DEFAULT_TTL_DAYS,
} from '@oscar/shared';
import { logger } from '../utils/logger';

const DB_NAME = 'oscar_vault_trust';
const DB_VERSION = 1;
const STORE_NAME = 'trusted_device';
const RECORD_KEY = 'current';
const MS_PER_DAY = 24 * 60 * 60 * 1000;

interface TrustedDeviceRecord {
  id: string;
  wrappingKey: CryptoKey;
  wrappedDek: ArrayBuffer;
  iv: Uint8Array;
  expiresAt: string;
  ttlDays: number;
}

export interface RestoredTrustedDek {
  dek: Uint8Array;
  expiresAt: string;
  ttlDays: number;
}

export interface DeviceTrustMetadata {
  trusted: boolean;
  expiresAt: string | null;
  ttlDays: number;
}

export interface DeviceTrustDependencies {
  indexedDB?: IDBFactory;
  crypto?: Crypto;
  now?: () => number;
}

function getCrypto(deps?: DeviceTrustDependencies): Crypto | undefined {
  if (deps?.crypto) return deps.crypto;
  return globalThis.crypto || (typeof window !== 'undefined' ? window.crypto : undefined);
}

function getIndexedDB(deps?: DeviceTrustDependencies): IDBFactory | undefined {
  if (deps?.indexedDB) return deps.indexedDB;
  return typeof indexedDB !== 'undefined' ? indexedDB : undefined;
}

function isSupported(deps?: DeviceTrustDependencies): boolean {
  const idb = getIndexedDB(deps);
  const cryptoObj = getCrypto(deps);
  return Boolean(
    idb &&
    typeof idb.open === 'function' &&
    cryptoObj?.subtle &&
    typeof cryptoObj.subtle.generateKey === 'function' &&
    typeof cryptoObj.subtle.encrypt === 'function' &&
    typeof cryptoObj.subtle.decrypt === 'function' &&
    typeof cryptoObj.getRandomValues === 'function',
  );
}

function openTrustDatabase(idb: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = idb.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Failed to open IndexedDB'));
  });
}

function readRecord(db: IDBDatabase): Promise<TrustedDeviceRecord | undefined> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.get(RECORD_KEY);
    req.onsuccess = () => resolve(req.result as TrustedDeviceRecord | undefined);
    req.onerror = () => reject(req.error ?? new Error('Failed to read trusted device record'));
  });
}

function writeRecord(db: IDBDatabase, record: TrustedDeviceRecord): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    let settled = false;
    const settleReject = (err: unknown, fallback: string) => {
      if (settled) return;
      settled = true;
      reject(err instanceof Error ? err : new Error(fallback));
    };
    tx.oncomplete = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    tx.onerror = () => settleReject(tx.error, 'Failed to write trusted device record');
    tx.onabort = () => settleReject(tx.error, 'Write trusted device transaction aborted');

    const store = tx.objectStore(STORE_NAME);
    const req = store.put(record);
    req.onerror = () => settleReject(req.error, 'Failed to write trusted device record');
  });
}

function deleteRecord(db: IDBDatabase): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    let settled = false;
    const settleReject = (err: unknown, fallback: string) => {
      if (settled) return;
      settled = true;
      reject(err instanceof Error ? err : new Error(fallback));
    };
    tx.oncomplete = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    tx.onerror = () => settleReject(tx.error, 'Failed to delete trusted device record');
    tx.onabort = () => settleReject(tx.error, 'Delete trusted device transaction aborted');

    const store = tx.objectStore(STORE_NAME);
    const req = store.delete(RECORD_KEY);
    req.onerror = () => settleReject(req.error, 'Failed to delete trusted device record');
  });
}

function isValidRecordShape(record: unknown): record is TrustedDeviceRecord {
  if (!record || typeof record !== 'object') return false;
  const r = record as Partial<TrustedDeviceRecord>;
  return Boolean(
    r.id === RECORD_KEY &&
    r.wrappingKey &&
    r.wrappedDek &&
    r.iv instanceof Uint8Array &&
    r.iv.byteLength === AES_GCM_IV_BYTES &&
    typeof r.expiresAt === 'string' &&
    typeof r.ttlDays === 'number' &&
    Number.isFinite(r.ttlDays),
  );
}

/**
 * Browser-local IndexedDB storage for optional "Trust This Device" persistence.
 * Wraps the 256-bit DEK with a non-extractable WebCrypto AES-GCM key (`extractable: false`)
 * paired with an `expiresAt` TTL (default 30 days).
 */
export class DeviceTrustStorage {
  /**
   * Wraps and persists the DEK under a non-extractable CryptoKey in IndexedDB.
   * If `ttlDays <= 0`, clears any existing trust record and returns null.
   */
  public static async trustDevice(
    dek: Uint8Array,
    ttlDays = TRUST_DEVICE_DEFAULT_TTL_DAYS,
    deps?: DeviceTrustDependencies,
  ): Promise<{ expiresAt: string; ttlDays: number } | null> {
    if (!(dek instanceof Uint8Array) || dek.byteLength !== AES_GCM_KEY_BYTES) {
      throw new Error(`Invalid DEK length: expected ${AES_GCM_KEY_BYTES} bytes`);
    }

    if (!Number.isFinite(ttlDays) || ttlDays <= 0) {
      await this.forgetDevice(deps);
      return null;
    }

    if (!isSupported(deps)) {
      return null;
    }

    const idb = getIndexedDB(deps)!;
    const cryptoObj = getCrypto(deps)!;
    const nowMs = deps?.now ? deps.now() : Date.now();
    const normalizedTtl = Math.floor(ttlDays);
    const expiresAt = new Date(nowMs + normalizedTtl * MS_PER_DAY).toISOString();

    let db: IDBDatabase | null = null;
    try {
      const wrappingKey = await cryptoObj.subtle.generateKey(
        { name: AES_GCM_ALGORITHM, length: 256 },
        false,
        ['encrypt', 'decrypt'],
      );

      const iv = cryptoObj.getRandomValues(new Uint8Array(AES_GCM_IV_BYTES));
      const wrappedDek = await cryptoObj.subtle.encrypt(
        {
          name: AES_GCM_ALGORITHM,
          iv: iv as unknown as BufferSource,
          tagLength: AES_GCM_TAG_BITS,
        },
        wrappingKey,
        dek as unknown as BufferSource,
      );

      db = await openTrustDatabase(idb);
      await writeRecord(db, {
        id: RECORD_KEY,
        wrappingKey,
        wrappedDek,
        iv,
        expiresAt,
        ttlDays: normalizedTtl,
      });

      logger.info('DeviceTrustStorage', 'Persisted trusted device wrapping key', {
        ttlDays: normalizedTtl,
        expiresAt,
      });
      return { expiresAt, ttlDays: normalizedTtl };
    } catch (err: unknown) {
      logger.warn('DeviceTrustStorage', 'Failed to persist trusted device record', {
        error: err instanceof Error ? err.message : 'Unknown error',
      });
      return null;
    } finally {
      db?.close();
    }
  }

  /**
   * Restores the DEK from IndexedDB if trusted and unexpired.
   * Auto-purges expired or corrupted records and returns null.
   */
  public static async restoreTrustedDek(
    deps?: DeviceTrustDependencies,
  ): Promise<RestoredTrustedDek | null> {
    if (!isSupported(deps)) {
      return null;
    }

    const idb = getIndexedDB(deps)!;
    const cryptoObj = getCrypto(deps)!;
    const nowMs = deps?.now ? deps.now() : Date.now();

    let db: IDBDatabase | null = null;
    try {
      db = await openTrustDatabase(idb);
      const record = await readRecord(db);
      if (!record) {
        return null;
      }

      if (!isValidRecordShape(record)) {
        await deleteRecord(db);
        return null;
      }

      const expiresMs = Date.parse(record.expiresAt);
      if (Number.isNaN(expiresMs) || nowMs > expiresMs) {
        await deleteRecord(db);
        logger.info('DeviceTrustStorage', 'Purged expired trusted device record');
        return null;
      }

      const decryptedBuffer = await cryptoObj.subtle.decrypt(
        {
          name: AES_GCM_ALGORITHM,
          iv: record.iv as unknown as BufferSource,
          tagLength: AES_GCM_TAG_BITS,
        },
        record.wrappingKey,
        record.wrappedDek as BufferSource,
      );

      const dek = new Uint8Array(decryptedBuffer);
      if (dek.byteLength !== AES_GCM_KEY_BYTES || !dek.some((b) => b !== 0)) {
        await deleteRecord(db);
        return null;
      }

      return {
        dek,
        expiresAt: record.expiresAt,
        ttlDays: record.ttlDays,
      };
    } catch {
      if (db) {
        try {
          await deleteRecord(db);
        } catch {
          // Ignore cleanup errors on corrupted database
        }
      }
      return null;
    } finally {
      db?.close();
    }
  }

  /**
   * Returns current device trust metadata without unwrapping the DEK.
   * Auto-purges expired or corrupted records.
   */
  public static async getTrustMetadata(
    deps?: DeviceTrustDependencies,
  ): Promise<DeviceTrustMetadata> {
    const fallback: DeviceTrustMetadata = {
      trusted: false,
      expiresAt: null,
      ttlDays: TRUST_DEVICE_DEFAULT_TTL_DAYS,
    };

    if (!isSupported(deps)) {
      return fallback;
    }

    const idb = getIndexedDB(deps)!;
    const nowMs = deps?.now ? deps.now() : Date.now();
    let db: IDBDatabase | null = null;
    try {
      db = await openTrustDatabase(idb);
      const record = await readRecord(db);
      if (!record) {
        return fallback;
      }

      if (!isValidRecordShape(record)) {
        await deleteRecord(db);
        return fallback;
      }

      const expiresMs = Date.parse(record.expiresAt);
      if (Number.isNaN(expiresMs) || nowMs > expiresMs) {
        await deleteRecord(db);
        return fallback;
      }

      return {
        trusted: true,
        expiresAt: record.expiresAt,
        ttlDays: record.ttlDays,
      };
    } catch {
      return fallback;
    } finally {
      db?.close();
    }
  }

  /**
   * Removes any persisted trusted device record from IndexedDB.
   * Returns `true` when cleared (or when IndexedDB is unsupported so nothing is persisted),
   * and `false` if opening or deleting from IndexedDB fails.
   */
  public static async forgetDevice(deps?: DeviceTrustDependencies): Promise<boolean> {
    if (!isSupported(deps)) {
      return true;
    }

    const idb = getIndexedDB(deps)!;
    let db: IDBDatabase | null = null;
    try {
      db = await openTrustDatabase(idb);
      await deleteRecord(db);
      logger.info('DeviceTrustStorage', 'Cleared trusted device record from IndexedDB');
      return true;
    } catch (err: unknown) {
      logger.warn('DeviceTrustStorage', 'Failed to clear trusted device record from IndexedDB', {
        error: err instanceof Error ? err.message : 'Unknown error',
      });
      return false;
    } finally {
      db?.close();
    }
  }
}
