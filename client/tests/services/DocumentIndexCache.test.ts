import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { DocumentIndex } from '@oscar/shared';
import { ClientCryptoService } from '../../src/services/ClientCryptoService';
import { DocumentIndexCache } from '../../src/services/DocumentIndexCache';

const mockGetApps = vi.fn(() => [] as unknown[]);
const mockGetApp = vi.fn(() => ({}));
const mockGetAuth = vi.fn(() => ({ currentUser: null as { uid: string } | null }));

vi.mock('firebase/app', () => ({
  getApps: () => mockGetApps(),
  getApp: () => mockGetApp(),
}));

vi.mock('firebase/auth', () => ({
  getAuth: () => mockGetAuth(),
}));

const DOC_ID = 'doc_abcdef1234567890';
const OTHER_DOC_ID = 'doc_0987654321fedcba';

function createMockIndexedDB(
  options: { deferComplete?: boolean; failWrite?: boolean; failAbort?: boolean } = {},
) {
  const store = new Map<string, { docId: string; encryptedBytes: Uint8Array; updatedAt: string }>();
  const pendingCommits: Array<() => void> = [];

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
            req.result = Array.from(store.values());
            req.onsuccess?.(new Event('success'));
          });
          return req;
        },
        put: (value: { docId: string; encryptedBytes: Uint8Array; updatedAt: string }) => {
          const req = {
            result: undefined as unknown,
            error: null as DOMException | null,
            onsuccess: null as ((ev: Event) => void) | null,
            onerror: null as ((ev: Event) => void) | null,
          };
          queueMicrotask(() => {
            if (options.failWrite) {
              tx.error = new Error('Write tx failed') as unknown as DOMException;
              tx.onerror?.(new Event('error'));
              return;
            }
            if (options.failAbort) {
              tx.error = new Error('Write tx aborted') as unknown as DOMException;
              tx.onabort?.(new Event('abort'));
              return;
            }
            store.set(value.docId, value);
            req.result = value.docId;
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
            store.delete(key);
            req.onsuccess?.(new Event('success'));
            tx.oncomplete?.(new Event('complete'));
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
            store.clear();
            req.onsuccess?.(new Event('success'));
            tx.oncomplete?.(new Event('complete'));
          });
          return req;
        },
      }),
    };
    return tx;
  };

  const indexedDB = {
    open: () => {
      const db = {
        objectStoreNames: { contains: () => true },
        createObjectStore: () => undefined,
        transaction: () => makeTx(),
        close: () => undefined,
      };
      const req = {
        result: db,
        error: null as DOMException | null,
        onupgradeneeded: null as (() => void) | null,
        onsuccess: null as (() => void) | null,
        onerror: null as (() => void) | null,
      };
      queueMicrotask(() => {
        req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    },
  } as unknown as IDBFactory;

  return {
    indexedDB,
    store,
    flushCommits: () => {
      while (pendingCommits.length > 0) {
        pendingCommits.shift()?.();
      }
    },
  };
}

function makeSampleIndex(docId = DOC_ID): DocumentIndex {
  return {
    docId,
    version: 1,
    updatedAt: '2026-12-27T12:00:00.000Z',
    chunks: [
      {
        id: `${docId}:ch0:p0`,
        docId,
        documentTitle: 'Secret Contract',
        chapterTitle: 'Terms',
        paragraphIndex: 0,
        text: 'SUPER_SECRET_PLAINTEXT_MARKER confidential salary clause',
        hasImages: false,
      },
    ],
  };
}

describe('DocumentIndexCache', () => {
  beforeEach(() => {
    ClientCryptoService.initializeSessionKey();
  });

  it('stores ONLY 0x02 AAD-bound AES-256-GCM ciphertext with zero cleartext on disk', async () => {
    const mock = createMockIndexedDB();
    const index = makeSampleIndex();
    await DocumentIndexCache.put(index, { indexedDB: mock.indexedDB, uid: 'user-123' });

    const rawRecord = mock.store.get(DOC_ID);
    expect(rawRecord).toBeDefined();
    expect(rawRecord?.encryptedBytes[0]).toBe(0x02);

    const decodedRaw = new TextDecoder('utf-8', { fatal: false }).decode(rawRecord?.encryptedBytes);
    expect(decodedRaw).not.toContain('SUPER_SECRET_PLAINTEXT_MARKER');
    expect(decodedRaw).not.toContain('Secret Contract');

    const loaded = await DocumentIndexCache.get(DOC_ID, {
      indexedDB: mock.indexedDB,
      uid: 'user-123',
    });
    expect(loaded).toEqual(index);
  });

  it('rejects decryption when UID or docId AAD does not match', async () => {
    const mock = createMockIndexedDB();
    await DocumentIndexCache.put(makeSampleIndex(DOC_ID), {
      indexedDB: mock.indexedDB,
      uid: 'user-alpha',
    });

    await expect(
      DocumentIndexCache.get(DOC_ID, { indexedDB: mock.indexedDB, uid: 'user-beta' }),
    ).rejects.toThrow();

    // Tamper record under a different docId key
    const original = mock.store.get(DOC_ID)!;
    mock.store.set(OTHER_DOC_ID, { ...original, docId: OTHER_DOC_ID });

    await expect(
      DocumentIndexCache.get(OTHER_DOC_ID, { indexedDB: mock.indexedDB, uid: 'user-alpha' }),
    ).rejects.toThrow();
  });

  it('waits for tx.oncomplete before resolving put()', async () => {
    const mock = createMockIndexedDB({ deferComplete: true });
    let resolved = false;
    const promise = DocumentIndexCache.put(makeSampleIndex(), {
      indexedDB: mock.indexedDB,
      uid: 'user-1',
    }).then(() => {
      resolved = true;
    });

    await new Promise((r) => setTimeout(r, 10));
    expect(resolved).toBe(false);

    mock.flushCommits();
    await promise;
    expect(resolved).toBe(true);
  });

  it('propagates transaction errors and aborts', async () => {
    const errMock = createMockIndexedDB({ failWrite: true });
    await expect(
      DocumentIndexCache.put(makeSampleIndex(), { indexedDB: errMock.indexedDB, uid: 'user-1' }),
    ).rejects.toThrow('Write tx failed');

    const abortMock = createMockIndexedDB({ failAbort: true });
    await expect(
      DocumentIndexCache.put(makeSampleIndex(), { indexedDB: abortMock.indexedDB, uid: 'user-1' }),
    ).rejects.toThrow('Write tx aborted');
  });

  it('supports listDocIds, remove, and clear', async () => {
    const mock = createMockIndexedDB();
    await DocumentIndexCache.put(makeSampleIndex(DOC_ID), {
      indexedDB: mock.indexedDB,
      uid: 'user-1',
    });
    await DocumentIndexCache.put(makeSampleIndex(OTHER_DOC_ID), {
      indexedDB: mock.indexedDB,
      uid: 'user-1',
    });

    expect((await DocumentIndexCache.listDocIds({ indexedDB: mock.indexedDB })).sort()).toEqual(
      [DOC_ID, OTHER_DOC_ID].sort(),
    );

    await DocumentIndexCache.remove(DOC_ID, { indexedDB: mock.indexedDB });
    expect(
      await DocumentIndexCache.get(DOC_ID, { indexedDB: mock.indexedDB, uid: 'user-1' }),
    ).toBeNull();

    await DocumentIndexCache.clear({ indexedDB: mock.indexedDB });
    expect(await DocumentIndexCache.listDocIds({ indexedDB: mock.indexedDB })).toEqual([]);
  });

  it('handles unavailable IndexedDB gracefully on reads/deletes/clear and rejects on put', async () => {
    const originalIdb = globalThis.indexedDB;
    Object.defineProperty(globalThis, 'indexedDB', {
      value: undefined,
      configurable: true,
      writable: true,
    });
    try {
      expect(await DocumentIndexCache.get(DOC_ID)).toBeNull();
      expect(await DocumentIndexCache.listDocIds()).toEqual([]);
      await expect(DocumentIndexCache.remove(DOC_ID)).resolves.toBeUndefined();
      await expect(DocumentIndexCache.clear()).resolves.toBeUndefined();
      await expect(DocumentIndexCache.put(makeSampleIndex())).rejects.toThrow(
        'IndexedDB is unavailable',
      );
    } finally {
      Object.defineProperty(globalThis, 'indexedDB', {
        value: originalIdb,
        configurable: true,
        writable: true,
      });
    }
  });

  it('rejects when database open or read transaction fails', async () => {
    const openFailIdb = {
      open: () => {
        const req = {
          result: undefined,
          error: new Error('Open DB failed'),
          onupgradeneeded: null as (() => void) | null,
          onsuccess: null as (() => void) | null,
          onerror: null as (() => void) | null,
        };
        queueMicrotask(() => req.onerror?.());
        return req;
      },
    } as unknown as IDBFactory;

    await expect(DocumentIndexCache.get(DOC_ID, { indexedDB: openFailIdb })).rejects.toThrow(
      'Open DB failed',
    );

    const readFailIdb = {
      open: () => {
        const db = {
          objectStoreNames: { contains: () => false },
          createObjectStore: () => undefined,
          transaction: () => ({
            error: null,
            oncomplete: null,
            onerror: null,
            onabort: null,
            objectStore: () => ({
              get: () => {
                const req = {
                  result: undefined,
                  error: new Error('Read failed'),
                  onsuccess: null as (() => void) | null,
                  onerror: null as (() => void) | null,
                };
                queueMicrotask(() => req.onerror?.());
                return req;
              },
            }),
          }),
          close: () => undefined,
        };
        const req = {
          result: db,
          error: null,
          onupgradeneeded: null as (() => void) | null,
          onsuccess: null as (() => void) | null,
          onerror: null as (() => void) | null,
        };
        queueMicrotask(() => {
          req.onupgradeneeded?.();
          req.onsuccess?.();
        });
        return req;
      },
    } as unknown as IDBFactory;

    await expect(DocumentIndexCache.get(DOC_ID, { indexedDB: readFailIdb })).rejects.toThrow(
      'Read failed',
    );
  });

  it('round-trips with default local-dev-user UID when deps.uid is omitted', async () => {
    const mock = createMockIndexedDB();
    const index = makeSampleIndex();
    await DocumentIndexCache.put(index, { indexedDB: mock.indexedDB });
    const loaded = await DocumentIndexCache.get(DOC_ID, { indexedDB: mock.indexedDB });
    expect(loaded).toEqual(index);
  });

  it('uses fallback error messages when IDB error objects are null', async () => {
    const nullOpenErrIdb = {
      open: () => {
        const req = {
          result: undefined,
          error: null,
          onupgradeneeded: null as (() => void) | null,
          onsuccess: null as (() => void) | null,
          onerror: null as (() => void) | null,
        };
        queueMicrotask(() => req.onerror?.());
        return req;
      },
    } as unknown as IDBFactory;

    await expect(DocumentIndexCache.get(DOC_ID, { indexedDB: nullOpenErrIdb })).rejects.toThrow(
      'Failed to open encrypted document index database',
    );

    const nullTxErrIdb = {
      open: () => {
        const db = {
          objectStoreNames: { contains: () => true },
          createObjectStore: () => undefined,
          transaction: () => {
            const tx = {
              error: null,
              oncomplete: null as ((ev: Event) => void) | null,
              onerror: null as ((ev: Event) => void) | null,
              onabort: null as ((ev: Event) => void) | null,
              objectStore: () => ({
                put: () => {
                  const req = {
                    result: undefined,
                    error: null,
                    onsuccess: null as ((ev: Event) => void) | null,
                    onerror: null as ((ev: Event) => void) | null,
                  };
                  queueMicrotask(() => tx.onerror?.(new Event('error')));
                  return req;
                },
                get: () => {
                  const req = {
                    result: undefined,
                    error: null,
                    onsuccess: null as ((ev: Event) => void) | null,
                    onerror: null as ((ev: Event) => void) | null,
                  };
                  queueMicrotask(() => tx.onabort?.(new Event('abort')));
                  return req;
                },
              }),
            };
            return tx;
          },
          close: () => undefined,
        };
        const req = {
          result: db,
          error: null,
          onupgradeneeded: null as (() => void) | null,
          onsuccess: null as (() => void) | null,
          onerror: null as (() => void) | null,
        };
        queueMicrotask(() => req.onsuccess?.());
        return req;
      },
    } as unknown as IDBFactory;

    await expect(
      DocumentIndexCache.put(makeSampleIndex(), { indexedDB: nullTxErrIdb }),
    ).rejects.toThrow('Failed to write encrypted document index');
    await expect(DocumentIndexCache.get(DOC_ID, { indexedDB: nullTxErrIdb })).rejects.toThrow(
      'Failed to read encrypted document index',
    );

    const writeReqErrIdb = {
      open: () => {
        const db = {
          objectStoreNames: { contains: () => true },
          createObjectStore: () => undefined,
          transaction: () => ({
            error: null,
            oncomplete: null,
            onerror: null,
            onabort: null,
            objectStore: () => ({
              put: () => {
                const req = {
                  result: undefined,
                  error: new Error('Put request failed'),
                  onsuccess: null as ((ev: Event) => void) | null,
                  onerror: null as ((ev: Event) => void) | null,
                };
                queueMicrotask(() => req.onerror?.(new Event('error')));
                return req;
              },
            }),
          }),
          close: () => undefined,
        };
        const req = {
          result: db,
          error: null,
          onupgradeneeded: null as (() => void) | null,
          onsuccess: null as (() => void) | null,
          onerror: null as (() => void) | null,
        };
        queueMicrotask(() => req.onsuccess?.());
        return req;
      },
    } as unknown as IDBFactory;

    await expect(
      DocumentIndexCache.put(makeSampleIndex(), { indexedDB: writeReqErrIdb }),
    ).rejects.toThrow('Put request failed');
  });

  it('returns empty list when getAll returns undefined', async () => {
    const undefAllIdb = {
      open: () => {
        const db = {
          objectStoreNames: { contains: () => true },
          createObjectStore: () => undefined,
          transaction: () => ({
            error: null,
            oncomplete: null,
            onerror: null,
            onabort: null,
            objectStore: () => ({
              getAll: () => {
                const req = {
                  result: undefined,
                  error: null,
                  onsuccess: null as ((ev: Event) => void) | null,
                  onerror: null as ((ev: Event) => void) | null,
                };
                queueMicrotask(() => req.onsuccess?.(new Event('success')));
                return req;
              },
            }),
          }),
          close: () => undefined,
        };
        const req = {
          result: db,
          error: null,
          onupgradeneeded: null as (() => void) | null,
          onsuccess: null as (() => void) | null,
          onerror: null as (() => void) | null,
        };
        queueMicrotask(() => req.onsuccess?.());
        return req;
      },
    } as unknown as IDBFactory;

    expect(await DocumentIndexCache.listDocIds({ indexedDB: undefAllIdb })).toEqual([]);
  });

  it('uses Firebase Auth UID when initialized and fails closed when unauthenticated or getAuth throws', () => {
    mockGetApps.mockReturnValue([{}]);
    mockGetAuth.mockReturnValue({ currentUser: { uid: 'fb-uid-99' } });

    expect(new TextDecoder().decode(DocumentIndexCache.getIndexAad(DOC_ID))).toBe(
      `oscar-index-v1|fb-uid-99|${DOC_ID}`,
    );

    mockGetAuth.mockReturnValue({ currentUser: null });
    expect(() => DocumentIndexCache.getIndexAad(DOC_ID)).toThrow(
      /authenticated firebase user is required/i,
    );

    mockGetAuth.mockImplementation(() => {
      throw new Error('Auth not ready');
    });
    expect(() => DocumentIndexCache.getIndexAad(DOC_ID)).toThrow(
      /authenticated firebase user is required/i,
    );

    mockGetApps.mockReturnValue([]);
    mockGetAuth.mockReturnValue({ currentUser: null });
    expect(new TextDecoder().decode(DocumentIndexCache.getIndexAad(DOC_ID))).toBe(
      `oscar-index-v1|local-dev-user|${DOC_ID}`,
    );
  });

  it('encrypts and round-trips embeddings + embeddingModelId with zero plaintext vectors on disk', async () => {
    const mock = createMockIndexedDB();
    const indexWithEmbeddings: DocumentIndex = {
      ...makeSampleIndex(),
      embeddings: [[0.123456, -0.654321, 0.987654]],
      embeddingModelId: 'Xenova/multilingual-e5-small',
    };

    await DocumentIndexCache.put(indexWithEmbeddings, {
      indexedDB: mock.indexedDB,
      uid: 'user-embed',
    });

    const rawRecord = mock.store.get(DOC_ID);
    expect(rawRecord).toBeDefined();
    expect(rawRecord?.encryptedBytes[0]).toBe(0x02);

    const decodedRaw = new TextDecoder('utf-8', { fatal: false }).decode(rawRecord?.encryptedBytes);
    expect(decodedRaw).not.toContain('multilingual-e5-small');
    expect(decodedRaw).not.toContain('0.123456');
    expect(decodedRaw).not.toContain('SUPER_SECRET_PLAINTEXT_MARKER');

    const loaded = await DocumentIndexCache.get(DOC_ID, {
      indexedDB: mock.indexedDB,
      uid: 'user-embed',
    });
    expect(loaded).toEqual(indexWithEmbeddings);
  });

  it('remains backwards compatible when reading legacy cached index without embeddings', async () => {
    const mock = createMockIndexedDB();
    const legacyIndex = makeSampleIndex();
    await DocumentIndexCache.put(legacyIndex, {
      indexedDB: mock.indexedDB,
      uid: 'user-legacy',
    });

    const loaded = await DocumentIndexCache.get(DOC_ID, {
      indexedDB: mock.indexedDB,
      uid: 'user-legacy',
    });
    expect(loaded).toEqual(legacyIndex);
    expect(loaded?.embeddings).toBeUndefined();
    expect(loaded?.embeddingModelId).toBeUndefined();
  });
});
