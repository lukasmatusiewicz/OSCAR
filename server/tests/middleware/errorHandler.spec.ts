import { describe, it, expect, vi, afterEach } from 'vitest';
import type { Request, Response, NextFunction } from 'express';
import { ZodError, z } from 'zod';
import { errorHandler, NotFoundError } from '../../src/middleware/errorHandler.js';
import { AiUpstreamPayloadError } from '../../src/agent/RagOrchestrator.js';
import { RateLimitError, TimeoutError } from '../../src/gateway/RateLimiter.js';
import { DecryptionError, InvalidKeyError } from '../../src/security/EncryptionService.js';
import { logger } from '../../src/utils/logger.js';

function createMockReq(method = 'POST', path = '/api/memos'): Request {
  return {
    method,
    path,
    body: { content: 'Sensitive PII John Doe 1234567890' },
  } as unknown as Request;
}

function createMockRes(): {
  res: Response;
  statusCode: number | undefined;
  body: unknown;
} {
  const state: {
    res: Response;
    statusCode: number | undefined;
    body: unknown;
  } = {
    statusCode: undefined,
    body: undefined,
    res: {} as Response,
  };

  state.res = {
    headersSent: false,
    status: vi.fn((code: number) => {
      state.statusCode = code;
      return state.res;
    }),
    json: vi.fn((payload: unknown) => {
      state.body = payload;
      return state.res;
    }),
  } as unknown as Response;

  return state;
}

describe('errorHandler Middleware', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('maps InvalidKeyError to HTTP 400 and logs safely', () => {
    const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {});
    const req = createMockReq('POST', '/api/memos');
    const mock = createMockRes();
    const next = vi.fn() as NextFunction;

    errorHandler(new InvalidKeyError('Invalid key length'), req, mock.res, next);

    expect(mock.statusCode).toBe(400);
    expect(mock.body).toEqual({
      error: 'Invalid encryption key',
      code: 'INVALID_ENCRYPTION_KEY',
      message: 'Invalid key length',
    });
    expect(errorSpy).toHaveBeenCalledWith(
      'ErrorHandler',
      'POST /api/memos failed with status 400',
      expect.objectContaining({
        name: 'InvalidKeyError',
        status: 400,
        code: 'INVALID_ENCRYPTION_KEY',
        method: 'POST',
        path: '/api/memos',
      }),
    );
  });

  it('maps DecryptionError to HTTP 422 with DECRYPTION_FAILED code', () => {
    const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {});
    const req = createMockReq('PATCH', '/api/tasks/task_123');
    const mock = createMockRes();
    const next = vi.fn() as NextFunction;

    errorHandler(new DecryptionError('Tag mismatch'), req, mock.res, next);

    expect(mock.statusCode).toBe(422);
    expect(mock.body).toEqual({
      error: 'Decryption failed',
      code: 'DECRYPTION_FAILED',
      message: 'Failed to decrypt payload with the provided encryption key',
    });
    expect(errorSpy).toHaveBeenCalledWith(
      'ErrorHandler',
      'PATCH /api/tasks/task_123 failed with status 422',
      expect.objectContaining({
        name: 'DecryptionError',
        status: 422,
        code: 'DECRYPTION_FAILED',
        method: 'PATCH',
        path: '/api/tasks/task_123',
      }),
    );
  });

  it('maps NotFoundError to HTTP 404', () => {
    vi.spyOn(logger, 'error').mockImplementation(() => {});
    const req = createMockReq('GET', '/api/tasks/missing');
    const mock = createMockRes();
    const next = vi.fn() as NextFunction;

    errorHandler(new NotFoundError('Task not found'), req, mock.res, next);

    expect(mock.statusCode).toBe(404);
    expect(mock.body).toEqual({
      error: 'Not found',
      message: 'Task not found',
    });
  });

  it('maps PayloadTooLargeError (413) to HTTP 413', () => {
    const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {});
    const req = createMockReq('POST', '/api/memos');
    const mock = createMockRes();
    const next = vi.fn() as NextFunction;

    const err = Object.assign(new Error('request entity too large'), {
      name: 'PayloadTooLargeError',
      status: 413,
      type: 'entity.too.large',
    });

    errorHandler(err, req, mock.res, next);

    expect(mock.statusCode).toBe(413);
    expect(mock.body).toEqual({
      error: 'Payload too large',
      message: 'The request payload exceeds the maximum allowed size',
    });
    expect(errorSpy).toHaveBeenCalledWith(
      'ErrorHandler',
      'POST /api/memos failed with status 413',
      expect.objectContaining({
        name: 'PayloadTooLargeError',
        status: 413,
        method: 'POST',
        path: '/api/memos',
      }),
    );
  });

  it('maps UnsupportedMediaTypeError (415) to HTTP 415', () => {
    const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {});
    const req = createMockReq('POST', '/api/memos');
    const mock = createMockRes();
    const next = vi.fn() as NextFunction;

    const err = Object.assign(new Error('unsupported charset'), {
      name: 'UnsupportedMediaTypeError',
      status: 415,
      type: 'encoding.unsupported',
    });

    errorHandler(err, req, mock.res, next);

    expect(mock.statusCode).toBe(415);
    expect(mock.body).toEqual({
      error: 'Unsupported media type',
      message: 'The request Content-Type or encoding is not supported',
    });
    expect(errorSpy).toHaveBeenCalledWith(
      'ErrorHandler',
      'POST /api/memos failed with status 415',
      expect.objectContaining({
        name: 'UnsupportedMediaTypeError',
        status: 415,
        method: 'POST',
        path: '/api/memos',
      }),
    );
  });

  it('maps ZodError to HTTP 400 and SyntaxError (400) to HTTP 400', () => {
    vi.spyOn(logger, 'error').mockImplementation(() => {});
    const req = createMockReq('POST', '/api/memos');
    const next = vi.fn() as NextFunction;

    const parsed = z.object({ content: z.string().min(5) }).safeParse({ content: 'a' });
    const zodErr = parsed.success ? new ZodError([]) : parsed.error;
    const mockZod = createMockRes();
    errorHandler(zodErr, req, mockZod.res, next);
    expect(mockZod.statusCode).toBe(400);
    expect((mockZod.body as { error: string }).error).toBe('Validation failed');

    const syntaxErr = Object.assign(new SyntaxError('Unexpected token'), { status: 400 });
    const mockSyntax = createMockRes();
    errorHandler(syntaxErr, req, mockSyntax.res, next);
    expect(mockSyntax.statusCode).toBe(400);
    expect((mockSyntax.body as { error: string }).error).toBe('Invalid JSON payload');
  });

  it('maps unexpected errors to HTTP 500 without leaking PII or stack traces in logs or response', () => {
    const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {});
    const req = createMockReq('POST', '/api/memos');
    const mock = createMockRes();
    const next = vi.fn() as NextFunction;

    const sensitiveErr = new Error('DB crash with PII user@secret.com');
    errorHandler(sensitiveErr, req, mock.res, next);

    expect(mock.statusCode).toBe(500);
    expect(JSON.stringify(mock.body)).not.toContain('user@secret.com');
    expect(JSON.stringify(mock.body)).not.toContain('stack');
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain('user@secret.com');
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain('Sensitive PII');
  });

  it('handles non-object errors, statusCode property, and empty error code cleanly', () => {
    const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {});
    const req = createMockReq('POST', '/api/memos');
    const next = vi.fn() as NextFunction;

    const mockPrimitive = createMockRes();
    errorHandler('string failure', req, mockPrimitive.res, next);
    expect(mockPrimitive.statusCode).toBe(500);

    const mockStatusCode = createMockRes();
    errorHandler({ statusCode: 413, code: '' }, req, mockStatusCode.res, next);
    expect(mockStatusCode.statusCode).toBe(413);
    expect(errorSpy).toHaveBeenCalledTimes(2);
  });

  it('maps @google/genai ApiError statuses (401, 403, 404, 429, 503, 504, 500) cleanly', () => {
    const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {});
    const req = createMockReq('POST', '/api/rag/ask');
    const next = vi.fn() as NextFunction;

    const cases = [
      {
        upstreamStatus: 401,
        upstreamToken: 'UNAUTHENTICATED',
        expectedStatus: 502,
        expectedCode: 'AI_AUTH_ERROR',
      },
      {
        upstreamStatus: 403,
        upstreamToken: 'PERMISSION_DENIED',
        expectedStatus: 502,
        expectedCode: 'AI_AUTH_ERROR',
      },
      {
        upstreamStatus: 404,
        upstreamToken: 'NOT_FOUND',
        expectedStatus: 502,
        expectedCode: 'AI_MODEL_NOT_FOUND',
      },
      {
        upstreamStatus: 429,
        upstreamToken: 'RESOURCE_EXHAUSTED',
        expectedStatus: 429,
        expectedCode: 'AI_RATE_LIMITED',
      },
      {
        upstreamStatus: 503,
        upstreamToken: 'UNAVAILABLE',
        expectedStatus: 503,
        expectedCode: 'AI_UNAVAILABLE',
      },
      {
        upstreamStatus: 504,
        upstreamToken: 'DEADLINE_EXCEEDED',
        expectedStatus: 503,
        expectedCode: 'AI_UNAVAILABLE',
      },
      {
        upstreamStatus: 500,
        upstreamToken: 'INTERNAL',
        expectedStatus: 502,
        expectedCode: 'AI_UPSTREAM_ERROR',
      },
    ];

    for (const c of cases) {
      errorSpy.mockClear();
      const apiErr = Object.assign(
        new Error(
          JSON.stringify({
            error: {
              code: c.upstreamStatus,
              message: 'SECRET_KEY=AIzaSyFakeKey12345 user@secret.com prompt text',
              status: c.upstreamToken,
            },
          }),
        ),
        {
          name: 'ApiError',
          status: c.upstreamStatus,
          model: 'gemini-2.5-flash',
        },
      );

      const mock = createMockRes();
      errorHandler(apiErr, req, mock.res, next);

      expect(mock.statusCode).toBe(c.expectedStatus);
      expect(mock.body).toEqual(
        expect.objectContaining({
          code: c.expectedCode,
        }),
      );
      expect(JSON.stringify(mock.body)).not.toContain('AIzaSyFakeKey12345');
      expect(JSON.stringify(mock.body)).not.toContain('user@secret.com');
      expect(JSON.stringify(mock.body)).not.toContain('prompt text');

      expect(errorSpy).toHaveBeenCalledWith(
        'ErrorHandler',
        `POST /api/rag/ask failed with status ${c.expectedStatus}`,
        expect.objectContaining({
          name: 'ApiError',
          status: c.expectedStatus,
          code: c.expectedCode,
          upstreamStatus: c.upstreamStatus,
          upstreamCode: c.upstreamToken,
          model: 'gemini-2.5-flash',
          method: 'POST',
          path: '/api/rag/ask',
        }),
      );
      expect(JSON.stringify(errorSpy.mock.calls)).not.toContain('AIzaSyFakeKey12345');
      expect(JSON.stringify(errorSpy.mock.calls)).not.toContain('user@secret.com');
      expect(JSON.stringify(errorSpy.mock.calls)).not.toContain('prompt text');
    }
  });

  it('omits unsafe upstreamCode, invalid model IDs, and non-JSON ApiError messages from logs', () => {
    const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {});
    const req = createMockReq('POST', '/api/rag/ask');
    const next = vi.fn() as NextFunction;

    const apiErrPlain = Object.assign(
      new Error('https://generativelanguage.googleapis.com/?key=AIzaSecretValue user prompt'),
      {
        name: 'ApiError',
        status: 404,
        upstreamCode: 'bad lowercase token!',
        model: 'invalid model with spaces!',
      },
    );

    const mockPlain = createMockRes();
    errorHandler(apiErrPlain, req, mockPlain.res, next);

    expect(mockPlain.statusCode).toBe(502);
    const loggedMeta = errorSpy.mock.calls[0]?.[2] as Record<string, unknown>;
    expect(loggedMeta.upstreamStatus).toBe(404);
    expect(loggedMeta.upstreamCode).toBeUndefined();
    expect(loggedMeta.model).toBeUndefined();
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain('AIzaSecretValue');
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain('generativelanguage');
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain('user prompt');

    errorSpy.mockClear();
    const apiErrBadJson = Object.assign(new Error('{invalid json with secret@example.com'), {
      name: 'ApiError',
      status: 503,
      upstreamCode: 'CUSTOM_SAFE_CODE',
    });
    const mockBadJson = createMockRes();
    errorHandler(apiErrBadJson, req, mockBadJson.res, next);
    expect(mockBadJson.statusCode).toBe(503);
    expect((errorSpy.mock.calls[0]?.[2] as Record<string, unknown>).upstreamCode).toBe(
      'CUSTOM_SAFE_CODE',
    );
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain('secret@example.com');
  });

  it('maps RateLimitError to 429 AI_RATE_LIMITED, TimeoutError to 503 AI_UNAVAILABLE, and AiUpstreamPayloadError to 502 AI_UPSTREAM_ERROR', () => {
    const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {});
    const req = createMockReq('POST', '/api/rag/ask');
    const next = vi.fn() as NextFunction;

    const mockRate = createMockRes();
    errorHandler(new RateLimitError('secret quota details'), req, mockRate.res, next);
    expect(mockRate.statusCode).toBe(429);
    expect(mockRate.body).toEqual(
      expect.objectContaining({
        code: 'AI_RATE_LIMITED',
      }),
    );
    expect(JSON.stringify(mockRate.body)).not.toContain('secret quota details');

    const mockTimeout = createMockRes();
    errorHandler(new TimeoutError('internal 8000ms timer'), req, mockTimeout.res, next);
    expect(mockTimeout.statusCode).toBe(503);
    expect(mockTimeout.body).toEqual(
      expect.objectContaining({
        code: 'AI_UNAVAILABLE',
      }),
    );
    expect(JSON.stringify(mockTimeout.body)).not.toContain('8000ms');

    const mockUpstream = createMockRes();
    errorHandler(new AiUpstreamPayloadError('raw model text'), req, mockUpstream.res, next);
    expect(mockUpstream.statusCode).toBe(502);
    expect(mockUpstream.body).toEqual(
      expect.objectContaining({
        code: 'AI_UPSTREAM_ERROR',
      }),
    );
    expect(JSON.stringify(mockUpstream.body)).not.toContain('raw model text');
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain('raw model text');
  });
});
