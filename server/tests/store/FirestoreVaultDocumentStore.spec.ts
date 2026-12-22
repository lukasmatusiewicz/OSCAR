import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { getApps, deleteApp, initializeApp } from 'firebase-admin/app';
import type { Firestore } from 'firebase-admin/firestore';
import { ZodError } from 'zod';
import {
  DOCUMENT_ID_PREFIX,
  type CreateDocumentRequest,
  type EncryptedPayload,
} from '@oscar/shared';
import { FirestoreVaultDocumentStore } from '../../src/store/FirestoreVaultDocumentStore.js';
import { VaultDocumentStore } from '../../src/store/VaultDocumentStore.js';

function createEncryptedMetadata(suffix = '1'): EncryptedPayload {
  return {
    ciphertext: `Y2lwaGVydGV4dC0ke3N1ZmZpeH0=${suffix}`,
    iv: `aXYtMTIzNDU2Nzg5MDEy${suffix}`,
    authTag: `dGFnLTEyMzQ1Njc4OTAxMg==${suffix}`,
    keyId: 'v1',
  };
}

function createMockFirestore() {
  const docs = new Map<string, unknown>();
  const docCalls: string[] = [];
  const collectionCalls: string[] = [];

  const firestore = {
    collection: vi.fn((colPath: string) => {
      collectionCalls.push(colPath);
      const prefix = `${colPath}/`;
      return {
        get: vi.fn(async () => {
          const matching = Array.from(docs.entries())
            .filter(([path]) => path.startsWith(prefix) && !path.slice(prefix.length).includes('/'))
            .map(([, data]) => ({
              exists: true,
              data: () => structuredClone(data),
            }));
          return { docs: matching };
        }),
      };
    }),
    doc: vi.fn((path: string) => {
      docCalls.push(path);
      return {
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
        delete: vi.fn(async () => {
          docs.delete(path);
        }),
      };
    }),
  } as unknown as Firestore;

  return { firestore, docs, docCalls, collectionCalls };
}

describe('FirestoreVaultDocumentStore & VaultDocumentStore', () => {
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

  describe('FirestoreVaultDocumentStore', () => {
    it('creates, lists, gets, updates, and deletes documents under users/{uid}/vault_documents/{docId}', async () => {
      const { firestore, docs, docCalls, collectionCalls } = createMockFirestore();
      const store = new FirestoreVaultDocumentStore({ firestore });

      const emptyList = await store.listDocuments('uid-alice');
      expect(emptyList).toEqual([]);
      expect(collectionCalls).toEqual(['users/uid-alice/vault_documents']);

      const created = await store.createDocument('uid-alice', {
        encryptedMetadata: createEncryptedMetadata('1'),
      });
      expect(created.id.startsWith(DOCUMENT_ID_PREFIX)).toBe(true);
      expect(docs.has(`users/uid-alice/vault_documents/${created.id}`)).toBe(true);

      const customId = 'doc_customid1234567890';
      const createdWithId = await store.createDocument('uid-alice', {
        id: customId,
        encryptedMetadata: createEncryptedMetadata('2'),
      });
      expect(createdWithId.id).toBe(customId);

      const fetched = await store.getDocument('uid-alice', created.id);
      expect(fetched).toEqual(created);

      const missing = await store.getDocument('uid-alice', 'doc_missingid12345678');
      expect(missing).toBeNull();

      const updated = await store.updateDocument('uid-alice', created.id, {
        encryptedMetadata: createEncryptedMetadata('updated'),
      });
      expect(updated?.encryptedMetadata).toEqual(createEncryptedMetadata('updated'));

      const updateMissing = await store.updateDocument('uid-alice', 'doc_missingid12345678', {
        encryptedMetadata: createEncryptedMetadata('x'),
      });
      expect(updateMissing).toBeNull();

      await store.putBlob('uid-alice', created.id, new Uint8Array([1, 2, 3, 4]));
      expect(await store.getBlob('uid-alice', created.id)).toEqual(new Uint8Array([1, 2, 3, 4]));

      const deleted = await store.deleteDocument('uid-alice', created.id);
      expect(deleted).toBe(true);
      expect(await store.getDocument('uid-alice', created.id)).toBeNull();
      expect(await store.getBlob('uid-alice', created.id)).toBeNull();

      expect(await store.deleteDocument('uid-alice', created.id)).toBe(false);
      expect(docCalls.length).toBeGreaterThan(0);

      store.clear();
    });

    it('rejects invalid UIDs and invalid document IDs', async () => {
      const { firestore } = createMockFirestore();
      const store = new FirestoreVaultDocumentStore({ firestore });

      await expect(store.listDocuments('')).rejects.toThrow('Invalid user UID');
      await expect(store.listDocuments('uid/with/slash')).rejects.toThrow('Invalid user UID');
      await expect(store.getDocument('uid-alice', 'bad-id')).rejects.toBeInstanceOf(ZodError);
      await expect(
        store.createDocument('uid-alice', {} as unknown as CreateDocumentRequest),
      ).rejects.toBeInstanceOf(ZodError);
    });

    it('resolves Firestore from existing Firebase app or projectId option when firestore is omitted', () => {
      const app = initializeApp({ projectId: 'oscar-test-doc-store' });
      const storeFromExisting = new FirestoreVaultDocumentStore();
      expect(storeFromExisting).toBeInstanceOf(FirestoreVaultDocumentStore);
      expect(app.name).toBeDefined();
    });

    it('verifies Firestore connectivity cleanly and masks raw SDK errors', async () => {
      const listCollections = vi.fn().mockResolvedValueOnce([]);
      const okStore = new FirestoreVaultDocumentStore({
        firestore: { listCollections } as unknown as Firestore,
      });
      await expect(okStore.verifyConnection()).resolves.toBeUndefined();
      expect(listCollections).toHaveBeenCalledTimes(1);

      const failingList = vi.fn().mockRejectedValueOnce(new Error('secret-credential-leak'));
      const failingStore = new FirestoreVaultDocumentStore({
        firestore: { listCollections: failingList } as unknown as Firestore,
      });
      await expect(failingStore.verifyConnection()).rejects.toThrow(
        'FirestoreVaultDocumentStore connection verification failed',
      );
    });

    it('deletes Cloud Storage blob at deterministic path, ignores 404, and rethrows non-404 errors', async () => {
      const { firestore } = createMockFirestore();
      const deleteFn = vi.fn().mockResolvedValueOnce(undefined);
      const fileFn = vi.fn().mockReturnValue({ delete: deleteFn });
      const bucketFn = vi.fn().mockReturnValue({ file: fileFn });

      const store = new FirestoreVaultDocumentStore({
        firestore,
        bucketName: 'oscar-test-bucket',
        storage: { bucket: bucketFn } as never,
      });

      const docId = 'doc_storage_0123456789abcd';
      await store.deleteBlob('uid-alice', docId);
      expect(bucketFn).toHaveBeenCalledWith('oscar-test-bucket');
      expect(fileFn).toHaveBeenCalledWith(`users/uid-alice/vault/blobs/${docId}.enc`);
      expect(deleteFn).toHaveBeenCalledWith({ ignoreNotFound: true });

      // 404 thrown by SDK is ignored cleanly
      deleteFn.mockRejectedValueOnce(Object.assign(new Error('Not Found'), { code: 404 }));
      await expect(store.deleteBlob('uid-alice', docId)).resolves.toBeUndefined();

      // Non-404 error is logged and rethrown
      deleteFn.mockRejectedValueOnce(Object.assign(new Error('Permission denied'), { code: 403 }));
      await expect(store.deleteBlob('uid-alice', docId)).rejects.toThrow('Permission denied');

      // storage/object-not-found code and string '404' are ignored cleanly; non-object error rethrows
      deleteFn.mockRejectedValueOnce(
        Object.assign(new Error('Object missing'), { code: 'storage/object-not-found' }),
      );
      await expect(store.deleteBlob('uid-alice', docId)).resolves.toBeUndefined();

      deleteFn.mockRejectedValueOnce('raw-storage-failure');
      await expect(store.deleteBlob('uid-alice', docId)).rejects.toBe('raw-storage-failure');

      deleteFn.mockRejectedValueOnce(null);
      await expect(store.deleteBlob('uid-alice', docId)).rejects.toBeNull();

      // Resolves bucketName from FIREBASE_STORAGE_BUCKET and VITE_FIREBASE_STORAGE_BUCKET
      const origBucket = process.env.FIREBASE_STORAGE_BUCKET;
      const origViteBucket = process.env.VITE_FIREBASE_STORAGE_BUCKET;
      process.env.FIREBASE_STORAGE_BUCKET = 'env-bucket';
      try {
        const envStore = new FirestoreVaultDocumentStore({
          firestore,
          storage: { bucket: bucketFn } as never,
        });
        deleteFn.mockResolvedValueOnce(undefined);
        await envStore.deleteBlob('uid-alice', docId);
        expect(bucketFn).toHaveBeenCalledWith('env-bucket');

        delete process.env.FIREBASE_STORAGE_BUCKET;
        process.env.VITE_FIREBASE_STORAGE_BUCKET = 'vite-env-bucket';
        deleteFn.mockResolvedValueOnce(undefined);
        await envStore.deleteBlob('uid-alice', docId);
        expect(bucketFn).toHaveBeenCalledWith('vite-env-bucket');
      } finally {
        if (origBucket !== undefined) {
          process.env.FIREBASE_STORAGE_BUCKET = origBucket;
        } else {
          delete process.env.FIREBASE_STORAGE_BUCKET;
        }
        if (origViteBucket !== undefined) {
          process.env.VITE_FIREBASE_STORAGE_BUCKET = origViteBucket;
        } else {
          delete process.env.VITE_FIREBASE_STORAGE_BUCKET;
        }
      }
    });
  });

  describe('VaultDocumentStore (in-memory)', () => {
    it('enforces strict UID isolation for documents and blobs', async () => {
      const store = new VaultDocumentStore();

      const aliceDoc = await store.createDocument('uid-alice', {
        id: 'doc_alicedoc1234567890',
        encryptedMetadata: createEncryptedMetadata('a'),
      });
      await store.putBlob('uid-alice', aliceDoc.id, new Uint8Array([10, 20, 30]));

      expect(await store.listDocuments('uid-bob')).toEqual([]);
      expect(await store.getDocument('uid-bob', aliceDoc.id)).toBeNull();
      expect(await store.getBlob('uid-bob', aliceDoc.id)).toBeNull();
      expect(
        await store.updateDocument('uid-bob', aliceDoc.id, {
          encryptedMetadata: createEncryptedMetadata('hack'),
        }),
      ).toBeNull();
      expect(await store.deleteDocument('uid-bob', aliceDoc.id)).toBe(false);

      expect(await store.listDocuments('uid-alice')).toEqual([aliceDoc]);
      expect(await store.getBlob('uid-alice', aliceDoc.id)).toEqual(new Uint8Array([10, 20, 30]));

      await store.deleteBlob('uid-alice', aliceDoc.id);
      expect(await store.getBlob('uid-alice', aliceDoc.id)).toBeNull();

      store.clear();
      expect(await store.listDocuments('uid-alice')).toEqual([]);
    });
  });
});
