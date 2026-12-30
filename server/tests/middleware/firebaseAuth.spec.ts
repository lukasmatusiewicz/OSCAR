import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Request, Response, NextFunction } from 'express';
import { getApps, initializeApp, deleteApp } from 'firebase-admin/app';
import {
  createFirebaseAuthMiddleware,
  isProductionRuntime,
} from '../../src/middleware/firebaseAuth.js';
import { createApp } from '../../src/app.js';
import { TaskStore } from '../../src/store/TaskStore.js';
import { logger } from '../../src/utils/logger.js';
import { inProcessApp } from '../helpers/inProcessApp.js';

const mockVerifyIdToken = vi.fn();

vi.mock('firebase-admin/auth', () => ({
  getAuth: vi.fn(() => ({
    verifyIdToken: mockVerifyIdToken,
  })),
}));

interface MockResState {
  statusCode: number;
  body: unknown;
}

function createMockReqRes(headers: Record<string, string | undefined> = {}): {
  req: Request;
  res: Response;
  next: NextFunction;
  state: MockResState;
} {
  const state: MockResState = {
    statusCode: 200,
    body: undefined,
  };

  const req = {
    method: 'GET',
    path: '/api/tasks',
    headers,
  } as unknown as Request;

  const res = {
    locals: {},
    status(code: number) {
      state.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      state.body = payload;
      return this;
    },
  } as unknown as Response;

  const next = vi.fn() as unknown as NextFunction;

  return { req, res, next, state };
}

describe('firebaseAuth Middleware', () => {
  const originalNodeEnv = process.env.NODE_ENV;
  const originalAllowedUid = process.env.ALLOWED_USER_UID;
  const originalProjectId = process.env.FIREBASE_PROJECT_ID;
  const originalGcpProject = process.env.GOOGLE_CLOUD_PROJECT;
  const originalCorsOrigin = process.env.CORS_ORIGIN;
  const originalKService = process.env.K_SERVICE;
  const originalAllowBypass = process.env.OSCAR_ALLOW_AUTH_BYPASS;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NODE_ENV = 'test';
    delete process.env.ALLOWED_USER_UID;
    delete process.env.FIREBASE_PROJECT_ID;
    delete process.env.GOOGLE_CLOUD_PROJECT;
    delete process.env.CORS_ORIGIN;
    delete process.env.K_SERVICE;
    delete process.env.OSCAR_ALLOW_AUTH_BYPASS;
  });

  afterEach(async () => {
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
    if (originalGcpProject !== undefined) {
      process.env.GOOGLE_CLOUD_PROJECT = originalGcpProject;
    } else {
      delete process.env.GOOGLE_CLOUD_PROJECT;
    }
    if (originalCorsOrigin !== undefined) {
      process.env.CORS_ORIGIN = originalCorsOrigin;
    } else {
      delete process.env.CORS_ORIGIN;
    }
    if (originalKService !== undefined) {
      process.env.K_SERVICE = originalKService;
    } else {
      delete process.env.K_SERVICE;
    }
    if (originalAllowBypass !== undefined) {
      process.env.OSCAR_ALLOW_AUTH_BYPASS = originalAllowBypass;
    } else {
      delete process.env.OSCAR_ALLOW_AUTH_BYPASS;
    }

    for (const app of getApps()) {
      await deleteApp(app);
    }
    vi.restoreAllMocks();
  });

  describe('Environment & Fail-Closed Configuration', () => {
    it('detects production runtime via NODE_ENV=production or K_SERVICE', () => {
      expect(isProductionRuntime('development')).toBe(false);
      expect(isProductionRuntime('production')).toBe(true);

      process.env.K_SERVICE = 'oscar-api';
      expect(isProductionRuntime('development')).toBe(true);
    });

    it('bypasses auth cleanly outside production only when OSCAR_ALLOW_AUTH_BYPASS=1', async () => {
      process.env.NODE_ENV = 'development';
      process.env.OSCAR_ALLOW_AUTH_BYPASS = '1';
      const middleware = createFirebaseAuthMiddleware({
        verifyIdToken: vi.fn(),
      });
      const { req, res, next } = createMockReqRes();

      await middleware(req, res, next);

      expect(next).toHaveBeenCalledTimes(1);
    });

    it('fails closed (500 AUTH_MISCONFIGURED) outside production when ALLOWED_USER_UID is unset and bypass is disabled', async () => {
      process.env.NODE_ENV = 'development';
      delete process.env.OSCAR_ALLOW_AUTH_BYPASS;
      const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {});

      const middleware = createFirebaseAuthMiddleware({
        verifyIdToken: vi.fn(),
      });
      const { req, res, next, state } = createMockReqRes();

      await middleware(req, res, next);

      expect(next).not.toHaveBeenCalled();
      expect(state.statusCode).toBe(500);
      expect(state.body).toEqual({
        error: 'Internal server error',
        code: 'AUTH_MISCONFIGURED',
        message: 'Authentication is not properly configured',
      });
      expect(errorSpy).toHaveBeenCalledWith(
        'Auth',
        'ALLOWED_USER_UID is not configured and auth bypass is disabled',
        { method: 'GET', path: '/api/tasks' },
      );
    });

    it('fails closed (500 AUTH_MISCONFIGURED) in production even if OSCAR_ALLOW_AUTH_BYPASS=1', async () => {
      process.env.NODE_ENV = 'production';
      process.env.OSCAR_ALLOW_AUTH_BYPASS = '1';
      process.env.ALLOWED_USER_UID = '   ';
      const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {});

      const middleware = createFirebaseAuthMiddleware({
        verifyIdToken: vi.fn(),
      });
      const { req, res, next, state } = createMockReqRes({
        authorization: 'Bearer some-token',
      });

      await middleware(req, res, next);

      expect(next).not.toHaveBeenCalled();
      expect(state.statusCode).toBe(500);
      expect(state.body).toEqual({
        error: 'Internal server error',
        code: 'AUTH_MISCONFIGURED',
        message: 'Authentication is not properly configured',
      });
      expect(errorSpy).toHaveBeenCalledWith(
        'Auth',
        'ALLOWED_USER_UID is not configured in production',
        { method: 'GET', path: '/api/tasks' },
      );
    });

    it('fails closed in createApp() during production runtime when required env vars are missing', () => {
      process.env.NODE_ENV = 'production';
      delete process.env.CORS_ORIGIN;
      delete process.env.ALLOWED_USER_UID;
      delete process.env.FIREBASE_PROJECT_ID;
      delete process.env.GOOGLE_CLOUD_PROJECT;

      expect(() => createApp()).toThrow('CORS_ORIGIN must be set in production');

      process.env.CORS_ORIGIN = '*';
      expect(() => createApp()).toThrow('CORS_ORIGIN must not contain wildcard * in production');

      process.env.CORS_ORIGIN = 'https://oscar.example.com';
      expect(() => createApp()).toThrow('ALLOWED_USER_UID must be set in production');

      process.env.ALLOWED_USER_UID = 'owner-uid-123';
      expect(() => createApp()).toThrow(
        'FIREBASE_PROJECT_ID or GOOGLE_CLOUD_PROJECT must be set in production',
      );
    });

    it('falls back to GOOGLE_CLOUD_PROJECT when FIREBASE_PROJECT_ID is empty string', async () => {
      process.env.ALLOWED_USER_UID = 'owner-uid-123';
      process.env.FIREBASE_PROJECT_ID = '';
      process.env.GOOGLE_CLOUD_PROJECT = 'gcp-fallback-proj';
      mockVerifyIdToken.mockResolvedValue({ uid: 'owner-uid-123' });

      const middleware = createFirebaseAuthMiddleware();
      const { req, res, next } = createMockReqRes({ authorization: 'Bearer token-gcp' });

      await middleware(req, res, next);

      expect(initializeApp).toHaveBeenCalledWith({ projectId: 'gcp-fallback-proj' });
      expect(next).toHaveBeenCalledTimes(1);
    });
  });

  describe('Token Verification & UID Allowlist Enforcement', () => {
    it('returns 401 UNAUTHORIZED when Authorization header is missing', async () => {
      process.env.ALLOWED_USER_UID = 'owner-uid-123';
      const middleware = createFirebaseAuthMiddleware({
        verifyIdToken: vi.fn(),
      });
      const { req, res, next, state } = createMockReqRes();

      await middleware(req, res, next);

      expect(next).not.toHaveBeenCalled();
      expect(state.statusCode).toBe(401);
      expect(state.body).toEqual({
        error: 'Unauthorized',
        code: 'UNAUTHORIZED',
        message: 'Missing or malformed Authorization header',
      });
    });

    it('returns 401 UNAUTHORIZED when Authorization header is malformed or empty Bearer', async () => {
      process.env.ALLOWED_USER_UID = 'owner-uid-123';
      const middleware = createFirebaseAuthMiddleware({
        verifyIdToken: vi.fn(),
      });

      const basicCase = createMockReqRes({ authorization: 'Basic dXNlcjpwYXNz' });
      await middleware(basicCase.req, basicCase.res, basicCase.next);
      expect(basicCase.next).not.toHaveBeenCalled();
      expect(basicCase.state.statusCode).toBe(401);

      const emptyBearerCase = createMockReqRes({ authorization: 'Bearer   ' });
      await middleware(emptyBearerCase.req, emptyBearerCase.res, emptyBearerCase.next);
      expect(emptyBearerCase.next).not.toHaveBeenCalled();
      expect(emptyBearerCase.state.statusCode).toBe(401);
    });

    it('returns 401 UNAUTHORIZED and logs warning without PII when token verification throws', async () => {
      process.env.ALLOWED_USER_UID = 'owner-uid-123';
      const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => {});
      const verifyMock = vi.fn().mockRejectedValueOnce(new Error('Token expired'));

      const middleware = createFirebaseAuthMiddleware({
        verifyIdToken: verifyMock,
      });
      const { req, res, next, state } = createMockReqRes({
        authorization: 'Bearer secret-expired-token',
      });

      await middleware(req, res, next);

      expect(verifyMock).toHaveBeenCalledWith('secret-expired-token', true);
      expect(next).not.toHaveBeenCalled();
      expect(state.statusCode).toBe(401);
      expect(state.body).toEqual({
        error: 'Unauthorized',
        code: 'UNAUTHORIZED',
        message: 'Invalid or expired authentication token',
      });
      expect(warnSpy).toHaveBeenCalledWith('Auth', 'Firebase ID token verification failed', {
        name: 'Error',
        method: 'GET',
        path: '/api/tasks',
      });

      // Also cover non-Error throw branch
      verifyMock.mockRejectedValueOnce('string-rejection');
      const nonErrorCase = createMockReqRes({ authorization: 'Bearer bad-token' });
      await middleware(nonErrorCase.req, nonErrorCase.res, nonErrorCase.next);
      expect(nonErrorCase.state.statusCode).toBe(401);
      expect(warnSpy).toHaveBeenCalledWith('Auth', 'Firebase ID token verification failed', {
        name: 'UnknownError',
        method: 'GET',
        path: '/api/tasks',
      });
    });

    it('returns 403 FORBIDDEN and logs warning without PII when decoded UID does not match ALLOWED_USER_UID', async () => {
      process.env.ALLOWED_USER_UID = 'owner-uid-123';
      const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => {});
      const verifyMock = vi.fn().mockResolvedValue({ uid: 'attacker-uid-999' });

      const middleware = createFirebaseAuthMiddleware({
        verifyIdToken: verifyMock,
      });
      const { req, res, next, state } = createMockReqRes({
        authorization: 'Bearer valid-other-user-token',
      });

      await middleware(req, res, next);

      expect(next).not.toHaveBeenCalled();
      expect(state.statusCode).toBe(403);
      expect(state.body).toEqual({
        error: 'Forbidden',
        code: 'FORBIDDEN',
        message: 'Access denied for this user',
      });
      expect(warnSpy).toHaveBeenCalledWith(
        'Auth',
        'Authenticated user UID does not match ALLOWED_USER_UID',
        {
          method: 'GET',
          path: '/api/tasks',
        },
      );
    });

    it('calls next() and sets res.locals.userUid when token is valid and UID matches ALLOWED_USER_UID', async () => {
      process.env.ALLOWED_USER_UID = 'owner-uid-123';
      const verifyMock = vi.fn().mockResolvedValue({ uid: 'owner-uid-123' });

      const middleware = createFirebaseAuthMiddleware({
        verifyIdToken: verifyMock,
      });
      const { req, res, next } = createMockReqRes({
        authorization: 'Bearer valid-owner-token',
      });

      await middleware(req, res, next);

      expect(verifyMock).toHaveBeenCalledWith('valid-owner-token', true);
      expect(res.locals.userUid).toBe('owner-uid-123');
      expect(next).toHaveBeenCalledTimes(1);
    });

    it('rejects revoked tokens with 401 UNAUTHORIZED and passes checkRevoked=true to default verifier', async () => {
      process.env.ALLOWED_USER_UID = 'owner-uid-123';
      process.env.FIREBASE_PROJECT_ID = 'oscar-test-proj';
      const revokedError = Object.assign(new Error('Firebase ID token has been revoked'), {
        code: 'auth/id-token-revoked',
      });
      mockVerifyIdToken.mockRejectedValueOnce(revokedError);

      const middleware = createFirebaseAuthMiddleware();
      const { req, res, next, state } = createMockReqRes({
        authorization: 'Bearer revoked-token',
      });

      await middleware(req, res, next);

      expect(mockVerifyIdToken).toHaveBeenCalledWith('revoked-token', true);
      expect(next).not.toHaveBeenCalled();
      expect(state.statusCode).toBe(401);
      expect(state.body).toEqual({
        error: 'Unauthorized',
        code: 'UNAUTHORIZED',
        message: 'Invalid or expired authentication token',
      });
    });
  });

  describe('Default firebase-admin/auth Verifier', () => {
    it('initializes Firebase Admin app lazily and reuses existing app on subsequent calls', async () => {
      process.env.ALLOWED_USER_UID = 'owner-uid-123';
      process.env.FIREBASE_PROJECT_ID = 'oscar-test-proj';
      mockVerifyIdToken.mockResolvedValue({ uid: 'owner-uid-123' });

      const middleware = createFirebaseAuthMiddleware();

      // First call: initializes app with FIREBASE_PROJECT_ID
      const first = createMockReqRes({ authorization: 'Bearer token-1' });
      await middleware(first.req, first.res, first.next);
      expect(initializeApp).toHaveBeenCalledWith({ projectId: 'oscar-test-proj' });
      expect(first.next).toHaveBeenCalledTimes(1);

      // Second call: reuses existing app without calling initializeApp again
      const second = createMockReqRes({ authorization: 'Bearer token-2' });
      await middleware(second.req, second.res, second.next);
      expect(initializeApp).toHaveBeenCalledTimes(1);
      expect(second.next).toHaveBeenCalledTimes(1);
    });

    it('initializes Firebase Admin app without projectId when FIREBASE_PROJECT_ID is unset', async () => {
      process.env.ALLOWED_USER_UID = 'owner-uid-123';
      mockVerifyIdToken.mockResolvedValue({ uid: 'owner-uid-123' });

      const middleware = createFirebaseAuthMiddleware();
      const { req, res, next } = createMockReqRes({ authorization: 'Bearer token-no-proj' });

      await middleware(req, res, next);

      expect(initializeApp).toHaveBeenCalledWith();
      expect(next).toHaveBeenCalledTimes(1);
    });
  });

  describe('Route-Level Auth Boundary (/api/health, /api/docs vs /api/memos, /api/tasks)', () => {
    it('keeps /api/health and /api/docs public while enforcing firebaseAuth on /api/memos and /api/tasks', async () => {
      process.env.ALLOWED_USER_UID = 'owner-uid-123';
      const verifyMock = vi.fn(async (token: string) => {
        if (token === 'valid-owner-token') {
          return { uid: 'owner-uid-123' };
        }
        if (token === 'wrong-user-token') {
          return { uid: 'other-uid-456' };
        }
        throw new Error('Invalid token');
      });

      const app = createApp({
        taskStore: new TaskStore(),
        verifyIdToken: verifyMock,
      });

      // Public routes remain accessible without Authorization header
      const healthRes = await inProcessApp(app).get('/api/health');
      expect(healthRes.status).toBe(200);

      const docsRes = await inProcessApp(app).get('/api/docs');
      expect(docsRes.status).toBe(200);

      // Protected /api/tasks rejects unauthenticated requests (401)
      const tasksUnauth = await inProcessApp(app).get('/api/tasks');
      expect(tasksUnauth.status).toBe(401);

      // Protected /api/tasks rejects mismatched UID (403)
      const tasksForbidden = await inProcessApp(app)
        .get('/api/tasks')
        .set('Authorization', 'Bearer wrong-user-token');
      expect(tasksForbidden.status).toBe(403);

      // Protected /api/tasks allows matching UID (200)
      const tasksOk = await inProcessApp(app)
        .get('/api/tasks')
        .set('Authorization', 'Bearer valid-owner-token');
      expect(tasksOk.status).toBe(200);

      // Protected /api/memos rejects unauthenticated requests (401)
      const memosUnauth = await inProcessApp(app).post('/api/memos').send({ content: 'Test memo' });
      expect(memosUnauth.status).toBe(401);

      // Protected /api/memos rejects mismatched UID (403)
      const memosForbidden = await inProcessApp(app)
        .post('/api/memos')
        .set('Authorization', 'Bearer wrong-user-token')
        .send({ content: 'Test memo' });
      expect(memosForbidden.status).toBe(403);

      // Protected /api/memos allows matching UID (201)
      const memosOk = await inProcessApp(app)
        .post('/api/memos')
        .set('Authorization', 'Bearer valid-owner-token')
        .set('X-Oscar-Encryption-Key', Buffer.alloc(32, 1).toString('base64'))
        .send({ content: 'Review quarterly budget tomorrow' });
      expect(memosOk.status).toBe(201);
    });
  });
});
