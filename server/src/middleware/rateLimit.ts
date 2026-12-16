import type { RequestHandler } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';

export const DEFAULT_RATE_LIMIT_WINDOW_MS = 60_000;
export const DEFAULT_RATE_LIMIT_MAX = 100;

export interface ApiRateLimitOptions {
  windowMs?: number;
  limit?: number;
}

/**
 * Creates an Express rate-limiting middleware for protected API routes.
 * Uses RFC draft-8 `RateLimit` headers and returns a structured 429 JSON payload
 * when the request quota is exceeded.
 *
 * @param options Optional window duration and request limit overrides.
 * @returns Configured Express rate-limiter middleware.
 */
export function createApiRateLimiter(options: ApiRateLimitOptions = {}): RequestHandler {
  const windowMs = options.windowMs ?? DEFAULT_RATE_LIMIT_WINDOW_MS;
  const limit = options.limit ?? DEFAULT_RATE_LIMIT_MAX;

  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (req) => ipKeyGenerator(req.ip ?? '127.0.0.1'),
    validate: { ip: false },
    message: {
      error: 'RATE_LIMIT_EXCEEDED',
      message: 'Too many requests, please try again later.',
    },
  });
}
