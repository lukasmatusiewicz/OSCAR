import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { getApps, deleteApp, initializeApp } from 'firebase-admin/app';
import type { Firestore } from 'firebase-admin/firestore';
import { ZodError } from 'zod';
import { PBKDF2_MIN_ITERATIONS, type VaultKeyBundle } from '@oscar/shared';
import {
  FirestoreVaultKeyStore,
} from '../../src/store/FirestoreVaultKeyStore.js';
import { VaultKeyConflictError, VaultKeyStore } from '../../src/store/VaultKeyStore.js';

function createValidBundle(): VaultKeyBundle {
  return {
    version: 1,
    slots: [
      {
        id: 'slot-prf-1',
        type: 'webauthn-prf',
        label: 'Primary Security Key',
        credentialId: 'Y3JlZC1pZC0x',
        prfSalt: 'cHJmLXNhbHQtMQ==',
        wrappedDek: 'd3JhcHBlZC1kZWstMQ==',
        iv: 'aXYtMTIzNDU2Nzg5MDEy',
        createdAt: '2026-12-17T07:00:00.000Z',
      },
      {
        id: 'slot-pbkdf2-1',
        type: 'pbkdf2-recovery',
        label: 'Recovery Passphrase',
        salt: 'cmVjb3Zlcnktc2FsdA==',
        iterations: PBKDF2_MIN_ITERATIONS,
        wrappedDek: 'd3JhcHBlZC1kZWstMg==',
        iv: 'aXYtMjIzNDU2Nzg5MDEy',
        createdAt: '2026-12-17T07:05:00.000Z',
      },
    ],
    updatedAt: '2026-12-17T07:05:00.000Z',
  };
}

function createMockFirestore() {
  const docs = new Map<string, unknown>();
  const docCalls: string[] = [];

  const firestore = {
    doc: vi.fn((path: string) => {
      docCalls.push(path);
      return {
        _path: path,
        get: vi.fn(async () => {
          const data = docs.get(path);
          return {
            exists: data !== undefined,
            data: () => (data !== undefined ? structuredClone(data) : undefined),
          };
        }),
        set: vi.fn(async (data: unknown) => {
          docs.set(path, structuredClone(data));
        }),
      };
    }),
    runTransaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => {
      const tx = {
        get: vi.fn(async (ref: { _path: string }) => {
          const data = docs.get(ref._path);
          return {
            exists: data !== undefined,
            data: () => (data !== undefined ? structuredClone(data) : undefined),
          };
        }),
        set: vi.fn((ref: { _path: string }, data: unknown) => {
          docs.set(ref._path, structuredClone(data));
        }),
      };
      return await fn(tx);
    }),
  } as unknown as Firestore;

  return { firestore, docs, docCalls };
}

describe('FirestoreVaultKeyStore & VaultKeyStore', () => {
  const originalProjectId = process.env.FIREBASE_PROJECT_ID;

  beforeEach(() => {
    delete process.env.FIREBASE_PROJECT_ID;
  });

  afterEach(async () => {
    if (originalProjectId !== undefined) {
      process.env.FIREBASE_PROJECT_ID = originalProjectId;
    } else {
      delete process.env.FIREBASE_PROJECT_ID;
    }
    for (const app of getApps()) {
      await deleteApp(app);
    }
    vi.restoreAllMocks();
  });

  describe('FirestoreVaultKeyStore', () => {
    it('returns null when users/{uid}/vault/keyBundle does not exist', async () => {
      const { firestore, docCalls } = createMockFirestore();
      const store = new FirestoreVaultKeyStore({ firestore });

      const result = await store.getKeyBundle('uid-123');

      expect(result).toBeNull();
      expect(docCalls).toEqual(['users/uid-123/vault/keyBundle']);
    });

    it('writes and reads a validated VaultKeyBundle at users/{uid}/vault/keyBundle', async () => {
      const { firestore, docs, docCalls } = createMockFirestore();
      const store = new FirestoreVaultKeyStore({ firestore });
      const bundle = createValidBundle();

      const saved = await store.saveKeyBundle('uid-alice', bundle);
      const loaded = await store.getKeyBundle('uid-alice');

      expect(saved).toEqual(bundle);
      expect(loaded).toEqual(bundle);
      expect(docCalls).toEqual([
        'users/uid-alice/vault/keyBundle',
        'users/uid-alice/vault/keyBundle',
      ]);
      expect(docs.get('users/uid-alice/vault/keyBundle')).toEqual(bundle);
    });

    it('rejects invalid VaultKeyBundle on save via Zod validation', async () => {
      const { firestore, docs } = createMockFirestore();
      const store = new FirestoreVaultKeyStore({ firestore });
      const invalidBundle = {
        ...createValidBundle(),
        slots: [],
      } as unknown as VaultKeyBundle;

      await expect(store.saveKeyBundle('uid-alice', invalidBundle)).rejects.toBeInstanceOf(
        ZodError,
      );
      expect(docs.size).toBe(0);
    });

    it('rejects corrupted stored document on read via Zod validation', async () => {
      const { firestore, docs } = createMockFirestore();
      docs.set('users/uid-corrupt/vault/keyBundle', { version: 1, slots: [] });
      const store = new FirestoreVaultKeyStore({ firestore });

      await expect(store.getKeyBundle('uid-corrupt')).rejects.toBeInstanceOf(ZodError);
    });

    it('rejects empty or slash-containing UIDs to prevent path traversal', async () => {
      const { firestore } = createMockFirestore();
      const store = new FirestoreVaultKeyStore({ firestore });
      const bundle = createValidBundle();

      await expect(store.getKeyBundle('   ')).rejects.toThrow(
        'Invalid user UID for vault key bundle path',
      );
      await expect(store.saveKeyBundle('uid/other', bundle)).rejects.toThrow(
        'Invalid user UID for vault key bundle path',
      );
    });

    it('initializes Firestore using existing Firebase App, projectId, or default app', async () => {
      process.env.FIREBASE_PROJECT_ID = 'oscar-test-project';
      const storeFromProjectId = new FirestoreVaultKeyStore();
      expect(storeFromProjectId).toBeInstanceOf(FirestoreVaultKeyStore);
      expect(getApps()).toHaveLength(1);

      const storeFromExistingApp = new FirestoreVaultKeyStore();
      expect(storeFromExistingApp).toBeInstanceOf(FirestoreVaultKeyStore);

      for (const app of getApps()) {
        await deleteApp(app);
      }
      delete process.env.FIREBASE_PROJECT_ID;

      const storeDefault = new FirestoreVaultKeyStore();
      expect(storeDefault).toBeInstanceOf(FirestoreVaultKeyStore);
      expect(getApps()).toHaveLength(1);

      for (const app of getApps()) {
        await deleteApp(app);
      }

      initializeApp({ projectId: 'explicit-app' });
      const storeReused = new FirestoreVaultKeyStore();
      expect(storeReused).toBeInstanceOf(FirestoreVaultKeyStore);
    });

    it('verifies Firestore connectivity cleanly and masks raw SDK errors', async () => {
      const listCollections = vi.fn().mockResolvedValueOnce([]);
      const okStore = new FirestoreVaultKeyStore({
        firestore: { listCollections } as unknown as Firestore,
      });
      await expect(okStore.verifyConnection()).resolves.toBeUndefined();
      expect(listCollections).toHaveBeenCalledTimes(1);

      const failingList = vi.fn().mockRejectedValueOnce(new Error('secret-credential-leak'));
      const failingStore = new FirestoreVaultKeyStore({
        firestore: { listCollections: failingList } as unknown as Firestore,
      });
      await expect(failingStore.verifyConnection()).rejects.toThrow(
        'FirestoreVaultKeyStore connection verification failed',
      );
    });

    it('enforces optimistic concurrency via runTransaction when expectedUpdatedAt is provided', async () => {
      const { firestore } = createMockFirestore();
      const store = new FirestoreVaultKeyStore({ firestore });
      const bundleV1 = createValidBundle();
      const bundleV2: VaultKeyBundle = {
        ...bundleV1,
        updatedAt: '2026-12-17T08:00:00.000Z',
      };

      // Initial create succeeds when expectedUpdatedAt is null
      await expect(store.saveKeyBundle('uid-occ', bundleV1, null)).resolves.toEqual(bundleV1);

      // Stale expectedUpdatedAt (null after creation) throws VaultKeyConflictError
      await expect(store.saveKeyBundle('uid-occ', bundleV2, null)).rejects.toBeInstanceOf(
        VaultKeyConflictError,
      );

      // Matching expectedUpdatedAt succeeds
      await expect(
        store.saveKeyBundle('uid-occ', bundleV2, bundleV1.updatedAt),
      ).resolves.toEqual(bundleV2);
      expect(await store.getKeyBundle('uid-occ')).toEqual(bundleV2);
    });
  });

  describe('VaultKeyStore (in-memory)', () => {
    it('isolates bundles by UID, clones defensively, and supports clear()', async () => {
      const store = new VaultKeyStore();
      const bundleA = createValidBundle();

      expect(await store.getKeyBundle('uid-a')).toBeNull();
      await store.saveKeyBundle('uid-a', bundleA);

      expect(await store.getKeyBundle('uid-a')).toEqual(bundleA);
      expect(await store.getKeyBundle('uid-b')).toBeNull();

      store.clear();
      expect(await store.getKeyBundle('uid-a')).toBeNull();
    });

    it('enforces optimistic concurrency when expectedUpdatedAt is provided', async () => {
      const store = new VaultKeyStore();
      const bundleV1 = createValidBundle();
      const bundleV2: VaultKeyBundle = {
        ...bundleV1,
        updatedAt: '2026-12-17T09:00:00.000Z',
      };

      await expect(store.saveKeyBundle('uid-occ', bundleV1, null)).resolves.toEqual(bundleV1);
      await expect(store.saveKeyBundle('uid-occ', bundleV2, null)).rejects.toBeInstanceOf(
        VaultKeyConflictError,
      );
      await expect(
        store.saveKeyBundle('uid-occ', bundleV2, bundleV1.updatedAt),
      ).resolves.toEqual(bundleV2);
    });
  });
});
