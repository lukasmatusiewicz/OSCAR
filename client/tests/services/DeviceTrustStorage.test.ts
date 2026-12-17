import { describe, it, expect, beforeEach } from 'vitest';
import { TRUST_DEVICE_DEFAULT_TTL_DAYS } from '@oscar/shared';
import { DeviceTrustStorage } from '../../src/services/DeviceTrustStorage';
import { ClientCryptoService } from '../../src/services/ClientCryptoService';

/**
 * Lightweight in-memory IDBFactory mock for deterministic IndexedDB unit testing in jsdom.
 */
function createMockIndexedDB(): {
  idb: IDBFactory;
  store: Map<string, unknown>;
} {
  const store = new Map<string, unknown>();

  const makeRequest = <T>(executor: (req: { result: T; error: DOMException | null }) => void) => {
    const req = {
      result: undefined as unknown as T,
      error: null as DOMException | null,
      onsuccess: null as ((ev: Event) => void) | null,
      onerror: null as ((ev: Event) => void) | null,
      onupgradeneeded: null as ((ev: IDBVersionChangeEvent) => void) | null,
    };
    queueMicrotask(() => {
      try {
        executor(req);
        req.onsuccess?.(new Event('success'));
      } catch (err) {
        req.error = err as DOMException;
        req.onerror?.(new Event('error'));
      }
    });
    return req;
  };

  const mockDb = {
    objectStoreNames: {
      contains: () => store.size > 0,
    },
    createObjectStore: () => ({}),
    close: () => {},
    transaction: () => ({
      objectStore: () => ({
        get: (key: string) =>
          makeRequest((req) => {
            req.result = store.get(key);
          }),
        put: (value: { id: string }) =>
          makeRequest((req) => {
            store.set(value.id, value);
            req.result = value.id;
          }),
        delete: (key: string) =>
          makeRequest((req) => {
            store.delete(key);
            req.result = undefined;
          }),
      }),
    }),
  };

  const idb = {
    open: () => {
      const req = makeRequest((r) => {
        r.result = mockDb;
      });
      queueMicrotask(() => {
        req.onupgradeneeded?.(new Event('upgradeneeded') as IDBVersionChangeEvent);
      });
      return req as unknown as IDBOpenDBRequest;
    },
  } as unknown as IDBFactory;

  return { idb, store };
}

describe('DeviceTrustStorage', () => {
  let mockIdb: ReturnType<typeof createMockIndexedDB>;
  let dek: Uint8Array;

  beforeEach(() => {
    mockIdb = createMockIndexedDB();
    dek = ClientCryptoService.generateKey();
  });

  it('wraps DEK with a non-extractable CryptoKey and restores it before TTL expires', async () => {
    expect(await DeviceTrustStorage.restoreTrustedDek({ indexedDB: mockIdb.idb })).toBeNull();
    expect((await DeviceTrustStorage.getTrustMetadata({ indexedDB: mockIdb.idb })).trusted).toBe(
      false,
    );

    const now = Date.UTC(2026, 11, 1, 12, 0, 0);
    const trustResult = await DeviceTrustStorage.trustDevice(dek, undefined, {
      indexedDB: mockIdb.idb,
      crypto: globalThis.crypto,
      now: () => now,
    });

    expect(trustResult).not.toBeNull();
    expect(trustResult?.ttlDays).toBe(TRUST_DEVICE_DEFAULT_TTL_DAYS);

    const stored = mockIdb.store.get('current') as { wrappingKey: CryptoKey };
    expect(stored.wrappingKey.extractable).toBe(false);

    const meta = await DeviceTrustStorage.getTrustMetadata({
      indexedDB: mockIdb.idb,
      now: () => now + 1000,
    });
    expect(meta.trusted).toBe(true);
    expect(meta.ttlDays).toBe(30);
    expect(meta.expiresAt).toBe(trustResult?.expiresAt);

    const restored = await DeviceTrustStorage.restoreTrustedDek({
      indexedDB: mockIdb.idb,
      now: () => now + 5 * 24 * 60 * 60 * 1000,
    });
    expect(restored).not.toBeNull();
    expect(restored?.dek).toEqual(dek);
    expect(restored?.ttlDays).toBe(30);
  });

  it('auto-purges expired records on restoreTrustedDek and getTrustMetadata', async () => {
    const now = Date.UTC(2026, 11, 1, 0, 0, 0);
    await DeviceTrustStorage.trustDevice(dek, 7, {
      indexedDB: mockIdb.idb,
      now: () => now,
    });

    const afterExpiry = now + 8 * 24 * 60 * 60 * 1000;
    const restored = await DeviceTrustStorage.restoreTrustedDek({
      indexedDB: mockIdb.idb,
      now: () => afterExpiry,
    });
    expect(restored).toBeNull();
    expect(mockIdb.store.has('current')).toBe(false);

    // Re-trust and test getTrustMetadata expiry purge
    await DeviceTrustStorage.trustDevice(dek, 1, {
      indexedDB: mockIdb.idb,
      now: () => now,
    });
    const meta = await DeviceTrustStorage.getTrustMetadata({
      indexedDB: mockIdb.idb,
      now: () => now + 2 * 24 * 60 * 60 * 1000,
    });
    expect(meta.trusted).toBe(false);
    expect(meta.expiresAt).toBeNull();
    expect(mockIdb.store.has('current')).toBe(false);
  });

  it('auto-purges corrupted records', async () => {
    mockIdb.store.set('current', { id: 'current', corrupted: true });
    const restored = await DeviceTrustStorage.restoreTrustedDek({ indexedDB: mockIdb.idb });
    expect(restored).toBeNull();
    expect(mockIdb.store.has('current')).toBe(false);
  });

  it('clears trust when ttlDays <= 0 or forgetDevice is called', async () => {
    await DeviceTrustStorage.trustDevice(dek, 30, { indexedDB: mockIdb.idb });
    expect(mockIdb.store.has('current')).toBe(true);

    const cleared = await DeviceTrustStorage.trustDevice(dek, 0, { indexedDB: mockIdb.idb });
    expect(cleared).toBeNull();
    expect(mockIdb.store.has('current')).toBe(false);

    await DeviceTrustStorage.trustDevice(dek, 15, { indexedDB: mockIdb.idb });
    expect(mockIdb.store.has('current')).toBe(true);
    await DeviceTrustStorage.forgetDevice({ indexedDB: mockIdb.idb });
    expect(mockIdb.store.has('current')).toBe(false);
  });

  it('throws on invalid DEK length and degrades safely when IndexedDB is unavailable', async () => {
    await expect(
      DeviceTrustStorage.trustDevice(new Uint8Array(16), 30, { indexedDB: mockIdb.idb }),
    ).rejects.toThrow(/Invalid DEK length/i);

    // jsdom has no global indexedDB by default
    expect(await DeviceTrustStorage.trustDevice(dek, 30)).toBeNull();
    expect(await DeviceTrustStorage.restoreTrustedDek()).toBeNull();
    const meta = await DeviceTrustStorage.getTrustMetadata();
    expect(meta).toEqual({
      trusted: false,
      expiresAt: null,
      ttlDays: TRUST_DEVICE_DEFAULT_TTL_DAYS,
    });
    await expect(DeviceTrustStorage.forgetDevice()).resolves.toBeUndefined();
  });

  it('auto-purges when wrappedDek decryption fails or IndexedDB throws errors', async () => {
    await DeviceTrustStorage.trustDevice(dek, 30, { indexedDB: mockIdb.idb });
    const record = mockIdb.store.get('current') as { wrappedDek: ArrayBuffer };
    // Tamper with wrappedDek ciphertext to trigger AES-GCM auth tag failure
    const tampered = new Uint8Array(record.wrappedDek);
    tampered[0] ^= 0xff;
    record.wrappedDek = tampered.buffer;

    expect(await DeviceTrustStorage.restoreTrustedDek({ indexedDB: mockIdb.idb })).toBeNull();
    expect(mockIdb.store.has('current')).toBe(false);

    // Corrupted record in getTrustMetadata
    mockIdb.store.set('current', { id: 'current', invalid: true });
    const meta = await DeviceTrustStorage.getTrustMetadata({ indexedDB: mockIdb.idb });
    expect(meta.trusted).toBe(false);
    expect(mockIdb.store.has('current')).toBe(false);

    // Failing IDBFactory
    const failingIdb = {
      open: () => {
        const req = {
          error: new Error('IDB blocked'),
          onsuccess: null as (() => void) | null,
          onerror: null as (() => void) | null,
        };
        queueMicrotask(() => req.onerror?.());
        return req as unknown as IDBOpenDBRequest;
      },
    } as unknown as IDBFactory;

    expect(await DeviceTrustStorage.trustDevice(dek, 30, { indexedDB: failingIdb })).toBeNull();
    expect(await DeviceTrustStorage.restoreTrustedDek({ indexedDB: failingIdb })).toBeNull();
    expect((await DeviceTrustStorage.getTrustMetadata({ indexedDB: failingIdb })).trusted).toBe(false);
    await expect(DeviceTrustStorage.forgetDevice({ indexedDB: failingIdb })).resolves.toBeUndefined();

    // Decrypted DEK all-zeros triggers purge
    const zeroDek = new Uint8Array(32);
    await DeviceTrustStorage.trustDevice(zeroDek, 30, { indexedDB: mockIdb.idb });
    expect(await DeviceTrustStorage.restoreTrustedDek({ indexedDB: mockIdb.idb })).toBeNull();
    expect(mockIdb.store.has('current')).toBe(false);
  });
});
