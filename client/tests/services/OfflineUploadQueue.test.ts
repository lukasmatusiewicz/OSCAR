import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  OfflineUploadQueue,
  toSafeUploadErrorCode,
  type PendingVaultUpload,
} from '../../src/services/OfflineUploadQueue';
import { ClientCryptoService } from '../../src/services/ClientCryptoService';
import { VaultStorageService } from '../../src/services/VaultStorageService';
import { logger } from '../../src/utils/logger';

interface MockIdbOptions {
  deferComplete?: boolean;
  failOn?:
    'open' | 'write-tx' | 'write-abort' | 'write-req' | 'delete-tx' | 'read-req' | 'clear-tx';
}

function createMockIndexedDB(options: MockIdbOptions = {}) {
  const store = new Map<string, PendingVaultUpload>();
  const pendingCommits: Array<() => void> = [];
  let closedCount = 0;

  const makeTx = () => {
    const tx = {
      error: null as DOMException | null,
      oncomplete: null as ((ev: Event) => void) | null,
      onerror: null as ((ev: Event) => void) | null,
      onabort: null as ((ev: Event) => void) | null,
      objectStore: () => ({
        get: (key: string) => {
          const req = {
            result: undefined as unknown,
            error: null as DOMException | null,
            onsuccess: null as ((ev: Event) => void) | null,
            onerror: null as ((ev: Event) => void) | null,
          };
          queueMicrotask(() => {
            if (options.failOn === 'read-req') {
              req.error = new Error('Read failed') as unknown as DOMException;
              req.onerror?.(new Event('error'));
              return;
            }
            req.result = store.get(key);
            req.onsuccess?.(new Event('success'));
          });
          return req;
        },
        getAll: () => {
          const req = {
            result: undefined as unknown,
            error: null as DOMException | null,
            onsuccess: null as ((ev: Event) => void) | null,
            onerror: null as ((ev: Event) => void) | null,
          };
          queueMicrotask(() => {
            if (options.failOn === 'read-req') {
              req.error = new Error('ReadAll failed') as unknown as DOMException;
              req.onerror?.(new Event('error'));
              return;
            }
            req.result = Array.from(store.values());
            req.onsuccess?.(new Event('success'));
          });
          return req;
        },
        put: (value: PendingVaultUpload) => {
          const req = {
            result: undefined as unknown,
            error: null as DOMException | null,
            onsuccess: null as ((ev: Event) => void) | null,
            onerror: null as ((ev: Event) => void) | null,
          };
          queueMicrotask(() => {
            if (options.failOn === 'write-req') {
              req.error = new Error('Put request failed') as unknown as DOMException;
              req.onerror?.(new Event('error'));
              return;
            }
            if (options.failOn === 'write-tx') {
              tx.error = new Error('Write tx error') as unknown as DOMException;
              tx.onerror?.(new Event('error'));
              tx.oncomplete?.(new Event('complete'));
              return;
            }
            if (options.failOn === 'write-abort') {
              tx.error = new Error('Write tx aborted') as unknown as DOMException;
              tx.onabort?.(new Event('abort'));
              return;
            }
            store.set(value.id, value);
            req.result = value.id;
            req.onsuccess?.(new Event('success'));
            if (options.deferComplete) {
              pendingCommits.push(() => tx.oncomplete?.(new Event('complete')));
            } else {
              tx.oncomplete?.(new Event('complete'));
            }
          });
          return req;
        },
        delete: (key: string) => {
          const req = {
            result: undefined as unknown,
            error: null as DOMException | null,
            onsuccess: null as ((ev: Event) => void) | null,
            onerror: null as ((ev: Event) => void) | null,
          };
          queueMicrotask(() => {
            if (options.failOn === 'delete-tx') {
              tx.error = new Error('Delete tx error') as unknown as DOMException;
              tx.onerror?.(new Event('error'));
              return;
            }
            store.delete(key);
            req.onsuccess?.(new Event('success'));
            if (options.deferComplete) {
              pendingCommits.push(() => tx.oncomplete?.(new Event('complete')));
            } else {
              tx.oncomplete?.(new Event('complete'));
            }
          });
          return req;
        },
        clear: () => {
          const req = {
            result: undefined as unknown,
            error: null as DOMException | null,
            onsuccess: null as ((ev: Event) => void) | null,
            onerror: null as ((ev: Event) => void) | null,
          };
          queueMicrotask(() => {
            if (options.failOn === 'clear-tx') {
              tx.error = new Error('Clear tx error') as unknown as DOMException;
              tx.onerror?.(new Event('error'));
              return;
            }
            store.clear();
            req.onsuccess?.(new Event('success'));
            if (options.deferComplete) {
              pendingCommits.push(() => tx.oncomplete?.(new Event('complete')));
            } else {
              tx.oncomplete?.(new Event('complete'));
            }
          });
          return req;
        },
      }),
    };
    return tx;
  };

  const mockDb = {
    objectStoreNames: {
      contains: () => false,
    },
    createObjectStore: vi.fn(() => ({})),
    close: () => {
      closedCount += 1;
    },
    transaction: () => makeTx(),
  };

  const idb = {
    open: () => {
      const req = {
        result: undefined as unknown,
        error: null as DOMException | null,
        onsuccess: null as ((ev: Event) => void) | null,
        onerror: null as ((ev: Event) => void) | null,
        onupgradeneeded: null as ((ev: IDBVersionChangeEvent) => void) | null,
      };
      queueMicrotask(() => {
        if (options.failOn === 'open') {
          req.error = new Error('Open failed') as unknown as DOMException;
          req.onerror?.(new Event('error'));
          return;
        }
        req.result = mockDb;
        req.onupgradeneeded?.(new Event('upgradeneeded') as IDBVersionChangeEvent);
        req.onsuccess?.(new Event('success'));
      });
      return req as unknown as IDBOpenDBRequest;
    },
  } as unknown as IDBFactory;

  return {
    idb,
    store,
    flushCommits: () => {
      while (pendingCommits.length > 0) {
        pendingCommits.shift()?.();
      }
    },
    getClosedCount: () => closedCount,
  };
}

describe('OfflineUploadQueue', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    ClientCryptoService.logout();
    ClientCryptoService.initializeSessionKey();
  });

  async function buildEncryptedEntry(id: string, createdAt: string): Promise<PendingVaultUpload> {
    const plainBytes = new TextEncoder().encode('%PDF-1.7 SUPER-SECRET-CONTENT');
    const encryptedBytes = await ClientCryptoService.encryptBytes(
      plainBytes,
      undefined,
      VaultStorageService.getBlobAad(id),
    );
    const encryptedMetadata = await ClientCryptoService.encrypt({
      title: `Secret Doc ${id}`,
      collection: 'Legal',
      tags: ['confidential'],
      fileName: 'secret-doc.pdf',
      mimeType: 'application/pdf',
      sizeBytes: plainBytes.byteLength,
      storagePath: VaultStorageService.getBlobPath(id),
      createdAt,
      updatedAt: createdAt,
    });
    return {
      id,
      encryptedMetadata,
      encryptedBytes,
      createdAt,
      retryCount: 0,
    };
  }

  it('enqueues zero-cleartext entries, lists oldest-first, updates failure state, removes, and clears', async () => {
    const mock = createMockIndexedDB();
    const entryNew = await buildEncryptedEntry(
      'doc_new_0123456789abcd',
      '2026-12-23T12:00:00.000Z',
    );
    const entryOld = await buildEncryptedEntry(
      'doc_old_0123456789abcd',
      '2026-12-23T10:00:00.000Z',
    );

    await OfflineUploadQueue.enqueue(entryNew, { indexedDB: mock.idb });
    await OfflineUploadQueue.enqueue(entryOld, { indexedDB: mock.idb });

    // Zero cleartext at rest verification
    const rawStored = mock.store.get(entryOld.id)!;
    expect(rawStored.encryptedBytes[0]).toBe(0x02);
    const rawString = JSON.stringify({
      ...rawStored,
      encryptedBytes: Array.from(rawStored.encryptedBytes),
    });
    expect(rawString).not.toContain('SUPER-SECRET-CONTENT');
    expect(rawString).not.toContain('Secret Doc');
    expect(rawString).not.toContain('secret-doc.pdf');

    // Oldest-first sorting
    const listed = await OfflineUploadQueue.list({ indexedDB: mock.idb });
    expect(listed.map((e) => e.id)).toEqual([entryOld.id, entryNew.id]);

    // updateFailure increments retryCount and stores a safe short error code (never raw message)
    const updated = await OfflineUploadQueue.updateFailure(
      entryOld.id,
      'Network timeout for secret-file.pdf token=abc',
      {
        indexedDB: mock.idb,
      },
    );
    expect(updated?.retryCount).toBe(1);
    expect(updated?.lastError).toBe('TIMEOUT');
    expect(updated?.lastError).not.toContain('secret-file.pdf');
    expect(updated?.lastError).not.toContain('token=abc');

    // updateFailure on missing entry returns null and logs warning
    const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const missing = await OfflineUploadQueue.updateFailure('doc_missing', 'Err', {
      indexedDB: mock.idb,
    });
    expect(missing).toBeNull();
    expect(warnSpy).toHaveBeenCalled();

    // remove deletes single entry
    await OfflineUploadQueue.remove(entryOld.id, { indexedDB: mock.idb });
    expect((await OfflineUploadQueue.list({ indexedDB: mock.idb })).map((e) => e.id)).toEqual([
      entryNew.id,
    ]);

    // clear removes remaining entries
    await OfflineUploadQueue.clear({ indexedDB: mock.idb });
    expect(await OfflineUploadQueue.list({ indexedDB: mock.idb })).toEqual([]);
    expect(mock.getClosedCount()).toBeGreaterThanOrEqual(7);
  });

  it('waits strictly for tx.oncomplete before resolving enqueue, remove, and clear', async () => {
    const mock = createMockIndexedDB({ deferComplete: true });
    const entry = await buildEncryptedEntry('doc_tx_0123456789abcdef', '2026-12-23T11:00:00.000Z');

    let resolved = false;
    const enqueuePromise = OfflineUploadQueue.enqueue(entry, { indexedDB: mock.idb }).then(() => {
      resolved = true;
    });

    await new Promise((r) => setTimeout(r, 10));
    expect(resolved).toBe(false);
    mock.flushCommits();
    await enqueuePromise;
    expect(resolved).toBe(true);

    let removeResolved = false;
    const removePromise = OfflineUploadQueue.remove(entry.id, { indexedDB: mock.idb }).then(() => {
      removeResolved = true;
    });
    await new Promise((r) => setTimeout(r, 10));
    expect(removeResolved).toBe(false);
    mock.flushCommits();
    await removePromise;
    expect(removeResolved).toBe(true);

    let clearResolved = false;
    const clearPromise = OfflineUploadQueue.clear({ indexedDB: mock.idb }).then(() => {
      clearResolved = true;
    });
    await new Promise((r) => setTimeout(r, 10));
    expect(clearResolved).toBe(false);
    mock.flushCommits();
    await clearPromise;
    expect(clearResolved).toBe(true);
  });

  it('rejects cleanly on open/tx/abort/req errors and always closes db', async () => {
    const entry = await buildEncryptedEntry('doc_err_0123456789abcd', '2026-12-23T11:00:00.000Z');
    const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
    const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);

    const openFail = createMockIndexedDB({ failOn: 'open' });
    await expect(OfflineUploadQueue.enqueue(entry, { indexedDB: openFail.idb })).rejects.toThrow(
      /Open failed/i,
    );

    const writeTxFail = createMockIndexedDB({ failOn: 'write-tx' });
    await expect(OfflineUploadQueue.enqueue(entry, { indexedDB: writeTxFail.idb })).rejects.toThrow(
      /Write tx error/i,
    );
    expect(writeTxFail.getClosedCount()).toBe(1);

    const writeAbort = createMockIndexedDB({ failOn: 'write-abort' });
    await expect(OfflineUploadQueue.enqueue(entry, { indexedDB: writeAbort.idb })).rejects.toThrow(
      /Write tx aborted/i,
    );
    expect(writeAbort.getClosedCount()).toBe(1);

    const writeReqFail = createMockIndexedDB({ failOn: 'write-req' });
    await expect(
      OfflineUploadQueue.enqueue(entry, { indexedDB: writeReqFail.idb }),
    ).rejects.toThrow(/Put request failed/i);
    expect(writeReqFail.getClosedCount()).toBe(1);

    const readFail = createMockIndexedDB({ failOn: 'read-req' });
    await expect(OfflineUploadQueue.list({ indexedDB: readFail.idb })).rejects.toThrow(
      /ReadAll failed/i,
    );
    expect(readFail.getClosedCount()).toBe(1);

    const deleteFail = createMockIndexedDB({ failOn: 'delete-tx' });
    await expect(
      OfflineUploadQueue.remove(entry.id, { indexedDB: deleteFail.idb }),
    ).rejects.toThrow(/Delete tx error/i);
    expect(deleteFail.getClosedCount()).toBe(1);

    const clearFail = createMockIndexedDB({ failOn: 'clear-tx' });
    await expect(OfflineUploadQueue.clear({ indexedDB: clearFail.idb })).rejects.toThrow(
      /Clear tx error/i,
    );
    expect(clearFail.getClosedCount()).toBe(1);

    const updateFailOpen = createMockIndexedDB({ failOn: 'open' });
    await expect(
      OfflineUploadQueue.updateFailure(entry.id, 'err', { indexedDB: updateFailOpen.idb }),
    ).rejects.toThrow(/Open failed/i);

    // Enqueue with explicit raw lastError sanitizes it to a safe code (never storing raw text)
    const withErr = createMockIndexedDB();
    await OfflineUploadQueue.enqueue(
      { ...entry, lastError: 'Initial failure with sensitive details' },
      { indexedDB: withErr.idb },
    );
    expect(withErr.store.get(entry.id)?.lastError).toBe('SYNC_FAILED');
    expect(withErr.store.get(entry.id)?.lastError).not.toContain('sensitive details');

    // Enqueue with an already-safe error code preserves it
    const withSafeCode = createMockIndexedDB();
    await OfflineUploadQueue.enqueue(
      { ...entry, lastError: 'NETWORK_ERROR' },
      { indexedDB: withSafeCode.idb },
    );
    expect(withSafeCode.store.get(entry.id)?.lastError).toBe('NETWORK_ERROR');

    // Read transaction tx.onerror / tx.onabort and null error fallbacks
    const makeCustomIdb = (
      mode:
        | 'open-null'
        | 'open-double'
        | 'read-tx-err'
        | 'read-tx-abort'
        | 'read-req-null'
        | 'getall-undef'
        | 'write-null'
        | 'write-req-null'
        | 'write-double',
    ) => {
      const db = {
        objectStoreNames: { contains: () => true },
        createObjectStore: vi.fn(),
        close: vi.fn(),
        transaction: () => {
          const tx = {
            error: null as DOMException | null,
            oncomplete: null as ((ev: Event) => void) | null,
            onerror: null as ((ev: Event) => void) | null,
            onabort: null as ((ev: Event) => void) | null,
            objectStore: () => ({
              getAll: () => {
                const req = {
                  result: undefined as unknown,
                  error: null as DOMException | null,
                  onsuccess: null as ((ev: Event) => void) | null,
                  onerror: null as ((ev: Event) => void) | null,
                };
                queueMicrotask(() => {
                  if (mode === 'read-tx-err') {
                    tx.onerror?.(new Event('error'));
                    req.onsuccess?.(new Event('success'));
                  } else if (mode === 'read-tx-abort') {
                    tx.onabort?.(new Event('abort'));
                    req.onerror?.(new Event('error'));
                  } else if (mode === 'read-req-null') {
                    req.onerror?.(new Event('error'));
                  } else {
                    req.onsuccess?.(new Event('success'));
                    tx.onerror?.(new Event('error'));
                  }
                });
                return req;
              },
              put: () => {
                const req = {
                  result: undefined as unknown,
                  error: null as DOMException | null,
                  onsuccess: null as ((ev: Event) => void) | null,
                  onerror: null as ((ev: Event) => void) | null,
                };
                queueMicrotask(() => {
                  if (mode === 'write-null') {
                    tx.onerror?.(new Event('error'));
                    tx.oncomplete?.(new Event('complete'));
                  } else if (mode === 'write-req-null') {
                    req.onerror?.(new Event('error'));
                  } else if (mode === 'write-double') {
                    tx.oncomplete?.(new Event('complete'));
                    tx.onerror?.(new Event('error'));
                  } else {
                    tx.oncomplete?.(new Event('complete'));
                  }
                });
                return req;
              },
            }),
          };
          return tx;
        },
      };
      return {
        open: () => {
          const req = {
            result: undefined as unknown,
            error: null as DOMException | null,
            onsuccess: null as ((ev: Event) => void) | null,
            onerror: null as ((ev: Event) => void) | null,
            onupgradeneeded: null as ((ev: IDBVersionChangeEvent) => void) | null,
          };
          queueMicrotask(() => {
            if (mode === 'open-null') {
              req.onerror?.(new Event('error'));
              req.onsuccess?.(new Event('success'));
            } else if (mode === 'open-double') {
              req.result = db;
              req.onsuccess?.(new Event('success'));
              req.onerror?.(new Event('error'));
            } else {
              req.result = db;
              req.onsuccess?.(new Event('success'));
            }
          });
          return req as unknown as IDBOpenDBRequest;
        },
      } as unknown as IDBFactory;
    };

    await expect(
      OfflineUploadQueue.list({ indexedDB: makeCustomIdb('open-null') }),
    ).rejects.toThrow(/Failed to open offline upload queue database/i);
    expect(await OfflineUploadQueue.list({ indexedDB: makeCustomIdb('open-double') })).toEqual([]);
    await expect(
      OfflineUploadQueue.list({ indexedDB: makeCustomIdb('read-tx-err') }),
    ).rejects.toThrow(/Failed to list pending upload records/i);
    await expect(
      OfflineUploadQueue.list({ indexedDB: makeCustomIdb('read-tx-abort') }),
    ).rejects.toThrow(/Failed to list pending upload records/i);
    await expect(
      OfflineUploadQueue.list({ indexedDB: makeCustomIdb('read-req-null') }),
    ).rejects.toThrow(/Failed to list pending upload records/i);
    expect(await OfflineUploadQueue.list({ indexedDB: makeCustomIdb('getall-undef') })).toEqual([]);
    await expect(
      OfflineUploadQueue.enqueue(entry, { indexedDB: makeCustomIdb('write-null') }),
    ).rejects.toThrow(/Failed to write pending upload record/i);
    await expect(
      OfflineUploadQueue.enqueue(entry, { indexedDB: makeCustomIdb('write-req-null') }),
    ).rejects.toThrow(/Failed to write pending upload record/i);
    await expect(
      OfflineUploadQueue.enqueue(entry, { indexedDB: makeCustomIdb('write-double') }),
    ).resolves.toBeUndefined();

    expect(errorSpy).toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalled();
  });

  it('maps arbitrary errors to safe short upload error codes without leaking raw messages', () => {
    expect(toSafeUploadErrorCode('NETWORK_ERROR')).toBe('NETWORK_ERROR');
    expect(toSafeUploadErrorCode('AUTH_ERROR')).toBe('AUTH_ERROR');
    expect(toSafeUploadErrorCode('TIMEOUT')).toBe('TIMEOUT');
    expect(toSafeUploadErrorCode('QUOTA_EXCEEDED')).toBe('QUOTA_EXCEEDED');
    expect(toSafeUploadErrorCode('HTTP_4XX')).toBe('HTTP_4XX');
    expect(toSafeUploadErrorCode('HTTP_5XX')).toBe('HTTP_5XX');
    expect(toSafeUploadErrorCode('SYNC_FAILED')).toBe('SYNC_FAILED');

    expect(toSafeUploadErrorCode({ status: 0 })).toBe('NETWORK_ERROR');
    expect(toSafeUploadErrorCode({ status: 401 })).toBe('AUTH_ERROR');
    expect(toSafeUploadErrorCode({ status: 403 })).toBe('AUTH_ERROR');
    expect(toSafeUploadErrorCode({ status: 408 })).toBe('TIMEOUT');
    expect(toSafeUploadErrorCode({ status: 504 })).toBe('TIMEOUT');
    expect(toSafeUploadErrorCode({ status: 422 })).toBe('HTTP_4XX');
    expect(toSafeUploadErrorCode({ status: 503 })).toBe('HTTP_5XX');

    const quotaErr = new Error('Storage limit exceeded');
    quotaErr.name = 'QuotaExceededError';
    expect(toSafeUploadErrorCode(quotaErr)).toBe('QUOTA_EXCEEDED');
    expect(toSafeUploadErrorCode({ code: 'QuotaExceededError' })).toBe('QUOTA_EXCEEDED');
    expect(toSafeUploadErrorCode(new Error('IDB quota hit'))).toBe('QUOTA_EXCEEDED');

    const abortErr = new Error('aborted');
    abortErr.name = 'AbortError';
    expect(toSafeUploadErrorCode(abortErr)).toBe('TIMEOUT');
    expect(toSafeUploadErrorCode(new TypeError('Failed to fetch'))).toBe('NETWORK_ERROR');
    expect(toSafeUploadErrorCode(new Error('Invalid bearer token'))).toBe('AUTH_ERROR');
    expect(toSafeUploadErrorCode(new Error('Server responded 502'))).toBe('HTTP_5XX');
    expect(toSafeUploadErrorCode(new Error('Bad payload 400'))).toBe('HTTP_4XX');
    expect(toSafeUploadErrorCode(new Error('Unexpected private path /secret/doc.pdf'))).toBe(
      'SYNC_FAILED',
    );
    expect(toSafeUploadErrorCode(42)).toBe('SYNC_FAILED');
    expect(toSafeUploadErrorCode({ code: 'network-down' })).toBe('NETWORK_ERROR');
  });

  it('reports clearly when IndexedDB is unavailable', async () => {
    const entry = await buildEncryptedEntry('doc_noidb_0123456789ab', '2026-12-23T11:00:00.000Z');
    const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
    const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);

    const saved = globalThis.indexedDB;
    Object.defineProperty(globalThis, 'indexedDB', { value: undefined, configurable: true });
    try {
      await expect(OfflineUploadQueue.enqueue(entry)).rejects.toThrow(/IndexedDB is unavailable/i);
      expect(await OfflineUploadQueue.list()).toEqual([]);
      expect(await OfflineUploadQueue.updateFailure(entry.id, 'err')).toBeNull();
      await OfflineUploadQueue.remove(entry.id);
      await OfflineUploadQueue.clear();
      expect(errorSpy).toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalled();
    } finally {
      Object.defineProperty(globalThis, 'indexedDB', { value: saved, configurable: true });
    }
  });
});
