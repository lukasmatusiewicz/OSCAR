import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import http from 'node:http';
import { Socket } from 'node:net';
import express, { type Express } from 'express';
import type {
  EncryptedDocumentEntity,
  EncryptedPayload,
} from '@oscar/shared';
import { createApp } from '../../src/app.js';
import { errorHandler } from '../../src/middleware/errorHandler.js';
import { LOCAL_DEV_USER_UID } from '../../src/middleware/firebaseAuth.js';
import { createVaultDocumentsRouter } from '../../src/routes/vaultDocuments.js';
import { VaultDocumentStore } from '../../src/store/VaultDocumentStore.js';
import { VaultKeyStore } from '../../src/store/VaultKeyStore.js';
import { TaskStore } from '../../src/store/TaskStore.js';
import { inProcessApp } from '../helpers/inProcessApp.js';

function createEncryptedMetadata(suffix = '1'): EncryptedPayload {
  return {
    ciphertext: `Y2lwaGVydGV4dA==${suffix}`,
    iv: `aXYtMTIzNDU2Nzg5MDEy${suffix}`,
    authTag: `dGFnLTEyMzQ1Njc4OTAxMg==${suffix}`,
    keyId: 'v1',
  };
}

function dispatchRaw(
  app: Express,
  method: 'GET' | 'PUT' | 'DELETE',
  url: string,
  body?: Buffer,
  headers: Record<string, string> = {},
): Promise<{ status: number; headers: Record<string, unknown>; body: Buffer }> {
  return new Promise((resolve, reject) => {
    try {
      const socket = new Socket();
      Object.defineProperty(socket, 'remoteAddress', { value: '127.0.0.1', configurable: true });
      const req = new http.IncomingMessage(socket);
      req.method = method;
      req.url = url;
      req.headers = { ...headers };
      if (body !== undefined) {
        req.headers['content-length'] = String(body.byteLength);
      }

      const res = new http.ServerResponse(req);
      const chunks: Buffer[] = [];
      res.write = function (chunk: unknown): boolean {
        if (chunk) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
        }
        return true;
      };
      res.end = function (chunk?: unknown): http.ServerResponse {
        if (chunk) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
        }
        this.emit('finish');
        resolve({
          status: res.statusCode,
          headers: res.getHeaders(),
          body: Buffer.concat(chunks),
        });
        return this;
      };

      app(req, res);
      if (body !== undefined && body.byteLength > 0) {
        req.push(body);
      }
      req.push(null);
    } catch (err: unknown) {
      reject(err);
    }
  });
}

describe('Vault Documents Routes (/api/vault/documents)', () => {
  const originalNodeEnv = process.env.NODE_ENV;
  const originalAllowedUid = process.env.ALLOWED_USER_UID;
  const originalProjectId = process.env.FIREBASE_PROJECT_ID;

  beforeEach(() => {
    process.env.NODE_ENV = 'test';
    delete process.env.ALLOWED_USER_UID;
    delete process.env.FIREBASE_PROJECT_ID;
  });

  afterEach(() => {
    if (originalNodeEnv !== undefined) {
      process.env.NODE_ENV = originalNodeEnv;
    } else {
      delete process.env.NODE_ENV;
    }
    if (originalAllowedUid !== undefined) {
      process.env.ALLOWED_USER_UID = originalAllowedUid;
    } else {
      delete process.env.ALLOWED_USER_UID;
    }
    if (originalProjectId !== undefined) {
      process.env.FIREBASE_PROJECT_ID = originalProjectId;
    } else {
      delete process.env.FIREBASE_PROJECT_ID;
    }
    vi.restoreAllMocks();
  });

  describe('Metadata CRUD & Local Dev Fallback', () => {
    it('supports GET, POST, PATCH, and DELETE scoped to LOCAL_DEV_USER_UID', async () => {
      const vaultDocumentStore = new VaultDocumentStore();
      const app = createApp({ taskStore: new TaskStore(), vaultDocumentStore });
      const client = inProcessApp(app);

      const initial = await client.get<{ documents: EncryptedDocumentEntity[] }>(
        '/api/vault/documents',
      );
      expect(initial.status).toBe(200);
      expect(initial.body).toEqual({ documents: [] });

      const createRes = await client
        .post<{ document: EncryptedDocumentEntity }>('/api/vault/documents')
        .send({ encryptedMetadata: createEncryptedMetadata('1') });
      expect(createRes.status).toBe(201);
      expect(createRes.body.document.id).toMatch(/^doc_/);

      const docId = createRes.body.document.id;
      expect(await vaultDocumentStore.getDocument(LOCAL_DEV_USER_UID, docId)).toEqual(
        createRes.body.document,
      );

      const listRes = await client.get<{ documents: EncryptedDocumentEntity[] }>(
        '/api/vault/documents',
      );
      expect(listRes.status).toBe(200);
      expect(listRes.body.documents).toHaveLength(1);

      const patchRes = await client
        .patch<{ document: EncryptedDocumentEntity }>(`/api/vault/documents/${docId}`)
        .send({ encryptedMetadata: createEncryptedMetadata('2') });
      expect(patchRes.status).toBe(200);
      expect(patchRes.body.document.encryptedMetadata).toEqual(createEncryptedMetadata('2'));

      const deleteRes = await client.delete<{ deleted: boolean; id: string }>(
        `/api/vault/documents/${docId}`,
      );
      expect(deleteRes.status).toBe(200);
      expect(deleteRes.body).toEqual({ deleted: true, id: docId });

      const afterDelete = await client.get<{ documents: EncryptedDocumentEntity[] }>(
        '/api/vault/documents',
      );
      expect(afterDelete.status).toBe(200);
      expect(afterDelete.body.documents).toEqual([]);
    });
  });

  describe('Validation & 404 Guards', () => {
    it('returns 400 for invalid :id on all /:id and /:id/blob routes', async () => {
      const app = createApp({
        taskStore: new TaskStore(),
        vaultDocumentStore: new VaultDocumentStore(),
      });
      const client = inProcessApp(app);

      const patchBad = await client
        .patch('/api/vault/documents/invalid-id')
        .send({ encryptedMetadata: createEncryptedMetadata() });
      expect(patchBad.status).toBe(400);

      const delBad = await client.delete('/api/vault/documents/invalid-id');
      expect(delBad.status).toBe(400);

      const putBlobBad = await client
        .put('/api/vault/documents/invalid-id/blob')
        .set('Content-Type', 'application/octet-stream')
        .send(Buffer.from([1, 2, 3]));
      expect(putBlobBad.status).toBe(400);

      const getBlobBad = await client.get('/api/vault/documents/invalid-id/blob');
      expect(getBlobBad.status).toBe(400);

      const delBlobBad = await client.delete('/api/vault/documents/invalid-id/blob');
      expect(delBlobBad.status).toBe(400);
    });

    it('returns 404 when patching or deleting a non-existent document', async () => {
      const app = createApp({
        taskStore: new TaskStore(),
        vaultDocumentStore: new VaultDocumentStore(),
      });
      const client = inProcessApp(app);
      const missingId = 'doc_missing1234567890';

      const patchRes = await client
        .patch(`/api/vault/documents/${missingId}`)
        .send({ encryptedMetadata: createEncryptedMetadata() });
      expect(patchRes.status).toBe(404);

      const delRes = await client.delete(`/api/vault/documents/${missingId}`);
      expect(delRes.status).toBe(404);
    });
  });

  describe('Binary Blob Fallback (/api/vault/documents/:id/blob)', () => {
    it('returns 404 on PUT .../blob if document metadata does not exist and does not store blob', async () => {
      const vaultDocumentStore = new VaultDocumentStore();
      const app = createApp({ taskStore: new TaskStore(), vaultDocumentStore });
      const client = inProcessApp(app);
      const missingId = 'doc_missing1234567890';

      const res = await client
        .put(`/api/vault/documents/${missingId}/blob`)
        .set('Content-Type', 'application/octet-stream')
        .send(Buffer.from([1, 2, 3, 4]));

      expect(res.status).toBe(404);
      expect(await vaultDocumentStore.getBlob(LOCAL_DEV_USER_UID, missingId)).toBeNull();
    });

    it('returns 400 on PUT .../blob when payload is empty or wrong content-type', async () => {
      const vaultDocumentStore = new VaultDocumentStore();
      const app = createApp({ taskStore: new TaskStore(), vaultDocumentStore });
      const client = inProcessApp(app);

      const created = await client
        .post<{ document: EncryptedDocumentEntity }>('/api/vault/documents')
        .send({ encryptedMetadata: createEncryptedMetadata() });
      const docId = created.body.document.id;

      const emptyRes = await dispatchRaw(
        app,
        'PUT',
        `/api/vault/documents/${docId}/blob`,
        Buffer.alloc(0),
        { 'content-type': 'application/octet-stream' },
      );
      expect(emptyRes.status).toBe(400);

      const jsonRes = await client
        .put(`/api/vault/documents/${docId}/blob`)
        .send({ not: 'binary' });
      expect(jsonRes.status).toBe(400);
    });

    it('uploads, downloads, and deletes encrypted binary blob when metadata exists', async () => {
      const vaultDocumentStore = new VaultDocumentStore();
      const app = createApp({ taskStore: new TaskStore(), vaultDocumentStore });
      const client = inProcessApp(app);

      const created = await client
        .post<{ document: EncryptedDocumentEntity }>('/api/vault/documents')
        .send({ encryptedMetadata: createEncryptedMetadata() });
      const docId = created.body.document.id;

      const payload = Buffer.from([0xde, 0xad, 0xbe, 0xef, 0x01, 0x02]);
      const putRes = await dispatchRaw(
        app,
        'PUT',
        `/api/vault/documents/${docId}/blob`,
        payload,
        { 'content-type': 'application/octet-stream' },
      );
      expect(putRes.status).toBe(200);
      expect(JSON.parse(putRes.body.toString('utf8'))).toEqual({
        id: docId,
        sizeBytes: payload.byteLength,
      });

      const getRes = await dispatchRaw(app, 'GET', `/api/vault/documents/${docId}/blob`);
      expect(getRes.status).toBe(200);
      expect(String(getRes.headers['content-type'])).toContain('application/octet-stream');
      expect(getRes.body).toEqual(payload);

      const delBlobRes = await client.delete<{ deleted: boolean; id: string }>(
        `/api/vault/documents/${docId}/blob`,
      );
      expect(delBlobRes.status).toBe(200);
      expect(delBlobRes.body).toEqual({ deleted: true, id: docId });

      const getAfterDel = await client.get(`/api/vault/documents/${docId}/blob`);
      expect(getAfterDel.status).toBe(404);
    });

    it('returns 404 on GET .../blob when document metadata does not exist', async () => {
      const app = createApp({
        taskStore: new TaskStore(),
        vaultDocumentStore: new VaultDocumentStore(),
      });
      const res = await inProcessApp(app).get('/api/vault/documents/doc_missing1234567890/blob');
      expect(res.status).toBe(404);
    });
  });

  describe('Auth, Rate Limit & UID Isolation', () => {
    it('enforces 401/403 and rate limiting prior to authMiddleware', async () => {
      process.env.NODE_ENV = 'production';
      process.env.ALLOWED_USER_UID = 'uid-allowed';

      const verifyIdToken = vi.fn(async (token: string) => {
        if (token === 'valid-allowed') {
          return { uid: 'uid-allowed' };
        }
        if (token === 'valid-other') {
          return { uid: 'uid-other' };
        }
        throw new Error('Invalid token');
      });

      const app = createApp({
        corsOrigin: 'https://oscar.example.com',
        taskStore: new TaskStore(),
        vaultKeyStore: new VaultKeyStore(),
        vaultDocumentStore: new VaultDocumentStore(),
        verifyIdToken,
        rateLimit: { windowMs: 60_000, limit: 2 },
      });
      const client = inProcessApp(app);

      const unauth = await client.get('/api/vault/documents');
      expect(unauth.status).toBe(401);

      const forbidden = await client
        .get('/api/vault/documents')
        .set('Authorization', 'Bearer valid-other');
      expect(forbidden.status).toBe(403);

      const limited = await client.get('/api/vault/documents');
      expect(limited.status).toBe(429);
    });

    it('disables /api/vault/documents/:id/blob routes in production', async () => {
      process.env.NODE_ENV = 'production';
      process.env.ALLOWED_USER_UID = 'uid-allowed';

      const verifyIdToken = vi.fn(async () => ({ uid: 'uid-allowed' }));
      const app = createApp({
        corsOrigin: 'https://oscar.example.com',
        taskStore: new TaskStore(),
        vaultKeyStore: new VaultKeyStore(),
        vaultDocumentStore: new VaultDocumentStore(),
        verifyIdToken,
      });
      const client = inProcessApp(app);

      const putBlob = await client
        .put('/api/vault/documents/doc_missing1234567890/blob')
        .set('Authorization', 'Bearer valid-allowed')
        .set('Content-Type', 'application/octet-stream')
        .send(Buffer.from([1, 2, 3]));
      expect(putBlob.status).toBe(404);

      const getBlob = await client
        .get('/api/vault/documents/doc_missing1234567890/blob')
        .set('Authorization', 'Bearer valid-allowed');
      expect(getBlob.status).toBe(404);

      const delBlob = await client
        .delete('/api/vault/documents/doc_missing1234567890/blob')
        .set('Authorization', 'Bearer valid-allowed');
      expect(delBlob.status).toBe(404);
    });

    it('isolates documents and blobs strictly by req.auth.uid', async () => {
      const vaultDocumentStore = new VaultDocumentStore();
      const aliceDoc = await vaultDocumentStore.createDocument('uid-alice', {
        encryptedMetadata: createEncryptedMetadata('alice'),
      });
      await vaultDocumentStore.putBlob('uid-alice', aliceDoc.id, new Uint8Array([9, 8, 7]));

      const app = express();
      app.use(express.json());
      app.use((req, _res, next) => {
        req.auth = { uid: 'uid-bob' };
        next();
      });
      app.use('/api', createVaultDocumentsRouter({ vaultDocumentStore }));
      app.use(errorHandler);

      const client = inProcessApp(app);

      const listBob = await client.get<{ documents: EncryptedDocumentEntity[] }>(
        '/api/vault/documents',
      );
      expect(listBob.status).toBe(200);
      expect(listBob.body.documents).toEqual([]);

      const patchBob = await client
        .patch(`/api/vault/documents/${aliceDoc.id}`)
        .send({ encryptedMetadata: createEncryptedMetadata('bob') });
      expect(patchBob.status).toBe(404);

      const putBlobBob = await client
        .put(`/api/vault/documents/${aliceDoc.id}/blob`)
        .set('Content-Type', 'application/octet-stream')
        .send(Buffer.from([1, 2]));
      expect(putBlobBob.status).toBe(404);

      const getBlobBob = await client.get(`/api/vault/documents/${aliceDoc.id}/blob`);
      expect(getBlobBob.status).toBe(404);
    });

    it('returns 401 on all routes when req.auth.uid is absent and forwards unexpected errors', async () => {
      const failingStore = new VaultDocumentStore();
      vi.spyOn(failingStore, 'listDocuments').mockRejectedValueOnce(new Error('DB offline'));

      const unauthApp = express();
      unauthApp.use(express.json());
      unauthApp.use('/api', createVaultDocumentsRouter({ vaultDocumentStore: failingStore }));
      unauthApp.use(errorHandler);

      const unauthClient = inProcessApp(unauthApp);
      expect((await unauthClient.get('/api/vault/documents')).status).toBe(401);
      expect((await unauthClient.post('/api/vault/documents').send({})).status).toBe(401);
      expect(
        (await unauthClient.patch('/api/vault/documents/doc_1234567890123456').send({})).status,
      ).toBe(401);
      expect(
        (await unauthClient.delete('/api/vault/documents/doc_1234567890123456')).status,
      ).toBe(401);
      expect(
        (
          await unauthClient
            .put('/api/vault/documents/doc_1234567890123456/blob')
            .set('Content-Type', 'application/octet-stream')
            .send(Buffer.from([1]))
        ).status,
      ).toBe(401);
      expect(
        (await unauthClient.get('/api/vault/documents/doc_1234567890123456/blob')).status,
      ).toBe(401);
      expect(
        (await unauthClient.delete('/api/vault/documents/doc_1234567890123456/blob')).status,
      ).toBe(401);

      const errApp = express();
      errApp.use(express.json());
      errApp.use((req, _res, next) => {
        req.auth = { uid: 'uid-alice' };
        next();
      });
      errApp.use('/api', createVaultDocumentsRouter({ vaultDocumentStore: failingStore }));
      errApp.use(errorHandler);

      const errRes = await inProcessApp(errApp).get('/api/vault/documents');
      expect(errRes.status).toBe(500);
    });
  });
});
