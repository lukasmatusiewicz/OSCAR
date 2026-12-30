import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response, NextFunction } from 'express';
import { createApp } from '../../src/app.js';
import {
  DEFAULT_RATE_LIMIT_MAX,
  DEFAULT_RATE_LIMIT_WINDOW_MS,
  createApiRateLimiter,
  createUidRateLimiter,
} from '../../src/middleware/rateLimit.js';
import { TaskStore } from '../../src/store/TaskStore.js';
import { inProcessApp } from '../helpers/inProcessApp.js';

describe('API Rate Limiting Middleware', () => {
  let taskStore: TaskStore;

  beforeEach(() => {
    taskStore = new TaskStore();
  });

  it('exports expected default window and max limit constants', () => {
    expect(DEFAULT_RATE_LIMIT_WINDOW_MS).toBe(60_000);
    expect(DEFAULT_RATE_LIMIT_MAX).toBe(100);
    expect(typeof createApiRateLimiter()).toBe('function');
  });

  it('allows requests within the configured limit and includes draft-8 ratelimit headers', async () => {
    const authSpy = vi.fn((_req: Request, _res: Response, next: NextFunction) => {
      next();
    });

    const app = createApp({
      taskStore,
      authMiddleware: authSpy,
      rateLimit: { windowMs: 60_000, limit: 3 },
    });

    const res1 = await inProcessApp(app).get('/api/tasks');
    const res2 = await inProcessApp(app).get('/api/tasks');

    expect(res1.status).toBe(200);
    expect(res2.status).toBe(200);
    expect(res1.headers['ratelimit']).toBeDefined();
    expect(res1.headers['ratelimit-policy']).toBeDefined();
    expect(res1.headers['x-ratelimit-limit']).toBeUndefined();
    expect(authSpy).toHaveBeenCalledTimes(2);
  });

  it('returns 429 RATE_LIMIT_EXCEEDED before authMiddleware is invoked when limit is exceeded on /api/tasks', async () => {
    const authSpy = vi.fn((_req: Request, _res: Response, next: NextFunction) => {
      next();
    });

    const app = createApp({
      taskStore,
      authMiddleware: authSpy,
      rateLimit: { windowMs: 60_000, limit: 2 },
    });

    const res1 = await inProcessApp(app).get('/api/tasks');
    const res2 = await inProcessApp(app).get('/api/tasks');
    const res3 = await inProcessApp(app).get('/api/tasks');

    expect(res1.status).toBe(200);
    expect(res2.status).toBe(200);
    expect(res3.status).toBe(429);
    expect(res3.body).toEqual({
      error: 'RATE_LIMIT_EXCEEDED',
      message: 'Too many requests, please try again later.',
    });
    expect(authSpy).toHaveBeenCalledTimes(2);
  });

  it('enforces rate limit prior to authMiddleware on /api/memos', async () => {
    const authSpy = vi.fn((_req: Request, _res: Response, next: NextFunction) => {
      next();
    });

    const app = createApp({
      taskStore,
      authMiddleware: authSpy,
      rateLimit: { windowMs: 60_000, limit: 1 },
    });

    const testKey = Buffer.alloc(32, 1).toString('base64');

    const res1 = await inProcessApp(app)
      .post('/api/memos')
      .set('content-type', 'application/json')
      .set('x-oscar-encryption-key', testKey)
      .send({ content: 'Schedule dental appointment' });

    const res2 = await inProcessApp(app)
      .post('/api/memos')
      .set('content-type', 'application/json')
      .set('x-oscar-encryption-key', testKey)
      .send({ content: 'Second memo request' });

    expect(res1.status).toBe(201);
    expect(res2.status).toBe(429);
    expect(res2.body).toEqual({
      error: 'RATE_LIMIT_EXCEEDED',
      message: 'Too many requests, please try again later.',
    });
    expect(authSpy).toHaveBeenCalledTimes(1);
  });

  it('uses separate limiter instances per app and preserves normal traffic under default 100 req/min', async () => {
    const appWithDefaultLimit = createApp({ taskStore });
    const appWithLowLimit = createApp({
      taskStore,
      rateLimit: { windowMs: 60_000, limit: 1 },
    });

    const low1 = await inProcessApp(appWithLowLimit).get('/api/tasks');
    const low2 = await inProcessApp(appWithLowLimit).get('/api/tasks');
    expect(low1.status).toBe(200);
    expect(low2.status).toBe(429);

    for (let i = 0; i < 5; i += 1) {
      const res = await inProcessApp(appWithDefaultLimit).get('/api/tasks');
      expect(res.status).toBe(200);
    }

    const healthRes = await inProcessApp(appWithLowLimit).get('/api/health');
    expect(healthRes.status).toBe(200);
  });

  it('keys post-auth rate limiting by prefixed uid: and falls back to prefixed ip:', async () => {
    const app = createApp({
      taskStore,
      authMiddleware: (req, _res, next) => {
        const uid = req.headers['x-test-uid'];
        if (typeof uid === 'string') {
          req.auth = { uid };
        }
        next();
      },
      rateLimit: { windowMs: 60_000, limit: 10 },
    });
    expect(typeof createUidRateLimiter()).toBe('function');

    const resAlice = await inProcessApp(app).get('/api/tasks').set('x-test-uid', 'uid-alice');
    expect(resAlice.status).toBe(200);
    expect(resAlice.headers['ratelimit']).toBeDefined();

    // A literal UID equal to the client IP must not collide with the ip: fallback bucket
    const resSpoof = await inProcessApp(app).get('/api/tasks').set('x-test-uid', '127.0.0.1');
    expect(resSpoof.status).toBe(200);

    const resNoUid = await inProcessApp(app).get('/api/tasks');
    expect(resNoUid.status).toBe(200);
  });

  it('enforces apiRateLimiter on GET /api/docs/openapi.yaml and returns 429 RATE_LIMIT_EXCEEDED', async () => {
    const app = createApp({
      taskStore,
      rateLimit: { windowMs: 60_000, limit: 2 },
    });

    const res1 = await inProcessApp(app).get('/api/docs/openapi.yaml');
    const res2 = await inProcessApp(app).get('/api/docs/openapi.yaml');
    const res3 = await inProcessApp(app).get('/api/docs/openapi.yaml');

    expect(res1.status).toBe(200);
    expect(res2.status).toBe(200);
    expect(res3.status).toBe(429);
    expect(res3.body).toEqual({
      error: 'RATE_LIMIT_EXCEEDED',
      message: 'Too many requests, please try again later.',
    });
  });

  it('returns 429 before JSON body parsing when limit is exceeded with malformed JSON', async () => {
    const authSpy = vi.fn((_req: Request, _res: Response, next: NextFunction) => {
      next();
    });

    const app = createApp({
      taskStore,
      authMiddleware: authSpy,
      rateLimit: { windowMs: 60_000, limit: 1 },
    });

    const res1 = await inProcessApp(app).get('/api/tasks');
    expect(res1.status).toBe(200);

    const res2 = await inProcessApp(app)
      .post('/api/memos')
      .set('content-type', 'application/json')
      .send('{invalid-json');
    expect(res2.status).toBe(429);
    expect(res2.body).toEqual({
      error: 'RATE_LIMIT_EXCEEDED',
      message: 'Too many requests, please try again later.',
    });
    expect(authSpy).toHaveBeenCalledTimes(1);
  });
});
