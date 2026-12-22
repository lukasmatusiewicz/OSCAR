import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import express from 'express';
import { PBKDF2_MIN_ITERATIONS, type VaultKeyBundle } from '@oscar/shared';
import { createApp } from '../../src/app.js';
import { errorHandler } from '../../src/middleware/errorHandler.js';
import { LOCAL_DEV_USER_UID } from '../../src/middleware/firebaseAuth.js';
import { createVaultKeysRouter } from '../../src/routes/vaultKeys.js';
import { VaultKeyStore } from '../../src/store/VaultKeyStore.js';
import { TaskStore } from '../../src/store/TaskStore.js';
import { inProcessApp } from '../helpers/inProcessApp.js';

function createValidBundle(): VaultKeyBundle {
  return {
    version: 1,
    slots: [
      {
        id: 'slot-prf-1',
        type: 'webauthn-prf',
        label: 'YubiKey 5C',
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

describe('Vault Keys Routes (/api/vault/keys)', () => {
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

  describe('Dev-mode LOCAL_DEV_USER_UID fallback', () => {
    it('returns { bundle: null } on GET when not yet enrolled and scopes PUT/GET to LOCAL_DEV_USER_UID', async () => {
      const vaultKeyStore = new VaultKeyStore();
      const app = createApp({ taskStore: new TaskStore(), vaultKeyStore });
      const client = inProcessApp(app);

      const initialGet = await client.get<{ bundle: VaultKeyBundle | null }>('/api/vault/keys');
      expect(initialGet.status).toBe(200);
      expect(initialGet.body).toEqual({ bundle: null });

      const bundle = createValidBundle();
      const putRes = await client.put<{ bundle: VaultKeyBundle }>('/api/vault/keys').send(bundle);
      expect(putRes.status).toBe(200);
      expect(putRes.body).toEqual({ bundle });

      const storedForDev = await vaultKeyStore.getKeyBundle(LOCAL_DEV_USER_UID);
      expect(storedForDev).toEqual(bundle);

      const afterGet = await client.get<{ bundle: VaultKeyBundle | null }>('/api/vault/keys');
      expect(afterGet.status).toBe(200);
      expect(afterGet.body).toEqual({ bundle });
    });
  });

  describe('Payload Validation (PUT /api/vault/keys)', () => {
    it('returns 400 when slots is empty', async () => {
      const app = createApp({ taskStore: new TaskStore(), vaultKeyStore: new VaultKeyStore() });
      const invalidBundle = {
        ...createValidBundle(),
        slots: [],
      };

      const res = await inProcessApp(app).put('/api/vault/keys').send(invalidBundle);
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('Validation failed');
    });

    it('returns 400 when pbkdf2-recovery iterations is below 600,000', async () => {
      const app = createApp({ taskStore: new TaskStore(), vaultKeyStore: new VaultKeyStore() });
      const bundle = createValidBundle();
      const invalidBundle: VaultKeyBundle = {
        ...bundle,
        slots: [
          {
            id: 'slot-weak',
            type: 'pbkdf2-recovery',
            label: 'Weak Passphrase',
            salt: 'cmVjb3Zlcnktc2FsdA==',
            iterations: PBKDF2_MIN_ITERATIONS - 1,
            wrappedDek: 'd3JhcHBlZC1kZWstMg==',
            iv: 'aXYtMjIzNDU2Nzg5MDEy',
            createdAt: '2026-12-17T07:05:00.000Z',
          },
        ],
      };

      const res = await inProcessApp(app).put('/api/vault/keys').send(invalidBundle);
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('Validation failed');
    });
  });

  describe('Auth Enforcement (401, 403, 429) & Rate Limit Ordering', () => {
    it('returns 401 when ALLOWED_USER_UID is set and Authorization header is missing or token invalid', async () => {
      process.env.ALLOWED_USER_UID = 'uid-owner-1';
      const verifyIdToken = vi.fn().mockRejectedValue(new Error('Invalid token'));
      const app = createApp({
        taskStore: new TaskStore(),
        vaultKeyStore: new VaultKeyStore(),
        verifyIdToken,
      });

      const missingHeader = await inProcessApp(app).get('/api/vault/keys');
      expect(missingHeader.status).toBe(401);

      const invalidToken = await inProcessApp(app)
        .put('/api/vault/keys')
        .set('Authorization', 'Bearer bad-token')
        .send(createValidBundle());
      expect(invalidToken.status).toBe(401);
    });

    it('returns 403 when authenticated token UID does not match ALLOWED_USER_UID', async () => {
      process.env.ALLOWED_USER_UID = 'uid-owner-1';
      const verifyIdToken = vi.fn().mockResolvedValue({ uid: 'uid-intruder-2' });
      const app = createApp({
        taskStore: new TaskStore(),
        vaultKeyStore: new VaultKeyStore(),
        verifyIdToken,
      });

      const res = await inProcessApp(app)
        .get('/api/vault/keys')
        .set('Authorization', 'Bearer valid-other-user-token');
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
    });

    it('returns 429 before authMiddleware when rate limit is exceeded', async () => {
      process.env.ALLOWED_USER_UID = 'uid-owner-1';
      const verifyIdToken = vi.fn().mockResolvedValue({ uid: 'uid-owner-1' });
      const app = createApp({
        taskStore: new TaskStore(),
        vaultKeyStore: new VaultKeyStore(),
        verifyIdToken,
        rateLimit: { windowMs: 60_000, limit: 2 },
      });

      const client = inProcessApp(app);
      const r1 = await client.get('/api/vault/keys');
      const r2 = await client.get('/api/vault/keys');
      const r3 = await client.get('/api/vault/keys');

      expect(r1.status).toBe(401);
      expect(r2.status).toBe(401);
      expect(r3.status).toBe(429);
      expect(r3.body.error).toBe('RATE_LIMIT_EXCEEDED');
      expect(verifyIdToken).not.toHaveBeenCalled();
    });
  });

  describe('UID Isolation & Fail-Closed Router Guard', () => {
    it('isolates stored bundles strictly by req.auth.uid (uid-a vs uid-b)', async () => {
      const vaultKeyStore = new VaultKeyStore();
      const app = createApp({
        taskStore: new TaskStore(),
        vaultKeyStore,
        authMiddleware: (req, _res, next) => {
          const headerUid = req.headers['x-test-uid'];
          req.auth = { uid: typeof headerUid === 'string' ? headerUid : 'uid-a' };
          next();
        },
      });

      const client = inProcessApp(app);
      const bundleA = createValidBundle();

      const putA = await client.put('/api/vault/keys').set('x-test-uid', 'uid-a').send(bundleA);
      expect(putA.status).toBe(200);

      const getB = await client.get('/api/vault/keys').set('x-test-uid', 'uid-b');
      expect(getB.status).toBe(200);
      expect(getB.body).toEqual({ bundle: null });

      const getA = await client.get('/api/vault/keys').set('x-test-uid', 'uid-a');
      expect(getA.status).toBe(200);
      expect(getA.body).toEqual({ bundle: bundleA });
    });

    it('fails closed with 401 if req.auth.uid is missing on GET or PUT', async () => {
      const routerApp = express();
      routerApp.use(express.json());
      routerApp.use('/api', createVaultKeysRouter({ vaultKeyStore: new VaultKeyStore() }));
      routerApp.use(errorHandler);

      const client = inProcessApp(routerApp);
      const getRes = await client.get('/api/vault/keys');
      const putRes = await client.put('/api/vault/keys').send(createValidBundle());

      expect(getRes.status).toBe(401);
      expect(putRes.status).toBe(401);
    });

    it('forwards unexpected repository errors to errorHandler on GET', async () => {
      const failingStore = new VaultKeyStore();
      vi.spyOn(failingStore, 'getKeyBundle').mockRejectedValueOnce(new Error('DB offline'));
      const app = createApp({ taskStore: new TaskStore(), vaultKeyStore: failingStore });

      const res = await inProcessApp(app).get('/api/vault/keys');
      expect(res.status).toBe(500);
    });

    it('supports optimistic concurrency with { bundle, expectedUpdatedAt } returning 200 or 409 BUNDLE_CONFLICT', async () => {
      const vaultKeyStore = new VaultKeyStore();
      const app = createApp({ taskStore: new TaskStore(), vaultKeyStore });
      const client = inProcessApp(app);

      const bundleV1 = createValidBundle();
      const bundleV2: VaultKeyBundle = {
        ...bundleV1,
        updatedAt: '2026-12-17T08:00:00.000Z',
      };

      const createRes = await client
        .put<{ bundle: VaultKeyBundle }>('/api/vault/keys')
        .send({ bundle: bundleV1, expectedUpdatedAt: null });
      expect(createRes.status).toBe(200);
      expect(createRes.body.bundle).toEqual(bundleV1);

      const conflictRes = await client
        .put<{ code: string }>('/api/vault/keys')
        .send({ bundle: bundleV2, expectedUpdatedAt: null });
      expect(conflictRes.status).toBe(409);
      expect(conflictRes.body.code).toBe('BUNDLE_CONFLICT');

      const updateRes = await client
        .put<{ bundle: VaultKeyBundle }>('/api/vault/keys')
        .send({ bundle: bundleV2, expectedUpdatedAt: bundleV1.updatedAt });
      expect(updateRes.status).toBe(200);
      expect(updateRes.body.bundle).toEqual(bundleV2);
    });
  });
});
