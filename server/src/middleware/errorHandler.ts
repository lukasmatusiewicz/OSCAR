import { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';
import { RateLimitError, TimeoutError } from '../gateway/RateLimiter.js';
import { DecryptionError, InvalidKeyError } from '../security/EncryptionService.js';
import { logger } from '../utils/logger.js';

export class NotFoundError extends Error {
  constructor(message = 'The requested resource was not found') {
    super(message);
    this.name = 'NotFoundError';
  }
}

export interface StructuredIssue {
  path: string;
  message: string;
  code: string;
}

export interface StructuredValidationErrorResponse {
  error: string;
  issues: StructuredIssue[];
}

export interface StructuredGenericErrorResponse {
  error: string;
  message: string;
  code?: string;
}

interface HttpLikeError {
  status?: number;
  statusCode?: number;
  type?: string;
  code?: string;
}

interface ApiLikeError extends HttpLikeError {
  name?: string;
  model?: string;
  upstreamCode?: string;
}

interface SafeLogExtras {
  upstreamStatus?: number;
  upstreamCode?: string;
  model?: string;
}

const SAFE_UPSTREAM_CODE_RE = /^[A-Z0-9_]{1,40}$/;
const SAFE_MODEL_ID_RE = /^[a-zA-Z0-9._-]{1,60}$/;

function isGenAiApiError(err: unknown): err is ApiLikeError & { status: number } {
  if (!err || typeof err !== 'object') {
    return false;
  }
  const candidate = err as ApiLikeError;
  return candidate.name === 'ApiError' && typeof candidate.status === 'number';
}

function extractSafeUpstreamCode(err: ApiLikeError): string | undefined {
  if (typeof err.upstreamCode === 'string' && SAFE_UPSTREAM_CODE_RE.test(err.upstreamCode)) {
    return err.upstreamCode;
  }
  if (err instanceof Error && typeof err.message === 'string' && err.message.startsWith('{')) {
    try {
      const parsed: unknown = JSON.parse(err.message);
      if (parsed && typeof parsed === 'object' && 'error' in parsed) {
        const inner = (parsed as { error?: unknown }).error;
        if (inner && typeof inner === 'object' && 'status' in inner) {
          const statusToken = (inner as { status?: unknown }).status;
          if (typeof statusToken === 'string' && SAFE_UPSTREAM_CODE_RE.test(statusToken)) {
            return statusToken;
          }
        }
      }
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function extractSafeModelId(err: ApiLikeError): string | undefined {
  if (typeof err.model === 'string' && SAFE_MODEL_ID_RE.test(err.model)) {
    return err.model;
  }
  return undefined;
}

function mapGenAiApiError(upstreamStatus: number): {
  status: number;
  code: string;
  error: string;
  message: string;
} {
  if (upstreamStatus === 401 || upstreamStatus === 403) {
    return {
      status: 502,
      code: 'AI_AUTH_ERROR',
      error: 'AI authentication error',
      message:
        'Upstream AI credentials or permissions need checking. Please verify server AI configuration.',
    };
  }
  if (upstreamStatus === 404) {
    return {
      status: 502,
      code: 'AI_MODEL_NOT_FOUND',
      error: 'AI model not found',
      message: 'The configured Gemini model ID may be unavailable or not found.',
    };
  }
  if (upstreamStatus === 429) {
    return {
      status: 429,
      code: 'AI_RATE_LIMITED',
      error: 'AI rate limit exceeded',
      message: 'The upstream AI service is temporarily rate-limited. Please try again shortly.',
    };
  }
  if (upstreamStatus === 503 || upstreamStatus === 504) {
    return {
      status: 503,
      code: 'AI_UNAVAILABLE',
      error: 'AI service unavailable',
      message: 'The upstream AI service is temporarily unavailable. Please try again shortly.',
    };
  }
  return {
    status: 502,
    code: 'AI_UPSTREAM_ERROR',
    error: 'AI upstream error',
    message: 'The upstream AI service returned an error while processing the request.',
  };
}

function getHttpStatus(err: unknown): number | undefined {
  if (!err || typeof err !== 'object') {
    return undefined;
  }
  const httpErr = err as HttpLikeError;
  if (typeof httpErr.status === 'number') {
    return httpErr.status;
  }
  if (typeof httpErr.statusCode === 'number') {
    return httpErr.statusCode;
  }
  return undefined;
}

function getErrorCode(err: unknown): string | undefined {
  if (!err || typeof err !== 'object') {
    return undefined;
  }
  const code = (err as HttpLikeError).code;
  return typeof code === 'string' && code.length > 0 ? code : undefined;
}

function logSafeRequestError(
  err: unknown,
  status: number,
  method: string,
  path: string,
  overrideCode?: string,
  extras?: SafeLogExtras,
): void {
  const name = err instanceof Error ? err.name : 'UnknownError';
  const code = overrideCode ?? getErrorCode(err);

  logger.error('ErrorHandler', `${method} ${path} failed with status ${status}`, {
    name,
    status,
    ...(code ? { code } : {}),
    ...(extras?.upstreamStatus !== undefined ? { upstreamStatus: extras.upstreamStatus } : {}),
    ...(extras?.upstreamCode ? { upstreamCode: extras.upstreamCode } : {}),
    ...(extras?.model ? { model: extras.model } : {}),
    method,
    path,
  });
}

/**
 * Global structured error handling middleware for Express.
 * Catches Zod validation errors, JSON syntax errors, key/decryption errors,
 * HTTP 413/415/404 errors, and unexpected internal errors.
 * Ensures zero PII and zero stack traces leak across the external API boundary.
 */
export const errorHandler: ErrorRequestHandler = (err, req, res, next) => {
  if (res.headersSent) {
    return next(err);
  }

  const httpStatus = getHttpStatus(err);
  const errorType = err && typeof err === 'object' ? (err as HttpLikeError).type : undefined;

  // 1. Zod schema validation errors -> 400 Bad Request with field issues
  if (err instanceof ZodError) {
    logSafeRequestError(err, 400, req.method, req.path);
    const issues: StructuredIssue[] = err.issues.map((e) => ({
      path: e.path.map(String).join('.'),
      message: e.message,
      code: e.code,
    }));

    const response: StructuredValidationErrorResponse = {
      error: 'Validation failed',
      issues,
    };
    return res.status(400).json(response);
  }

  // 2. Body-parser JSON syntax error -> 400 Bad Request
  if (err instanceof SyntaxError && httpStatus === 400) {
    logSafeRequestError(err, 400, req.method, req.path);
    const response: StructuredGenericErrorResponse = {
      error: 'Invalid JSON payload',
      message: 'The request payload contains malformed JSON syntax',
    };
    return res.status(400).json(response);
  }

  // 3. Invalid or missing encryption key -> 400 Bad Request
  if (err instanceof InvalidKeyError) {
    logSafeRequestError(err, 400, req.method, req.path, 'INVALID_ENCRYPTION_KEY');
    const response: StructuredGenericErrorResponse = {
      error: 'Invalid encryption key',
      code: 'INVALID_ENCRYPTION_KEY',
      message: err.message,
    };
    return res.status(400).json(response);
  }

  // 4. Resource not found -> 404 Not Found
  if (err instanceof NotFoundError || (err instanceof Error && err.name === 'NotFoundError')) {
    logSafeRequestError(err, 404, req.method, req.path);
    const response: StructuredGenericErrorResponse = {
      error: 'Not found',
      message: err.message,
    };
    return res.status(404).json(response);
  }

  // 5. Payload too large -> 413 Payload Too Large
  if (
    httpStatus === 413 ||
    (err instanceof Error && err.name === 'PayloadTooLargeError') ||
    errorType === 'entity.too.large'
  ) {
    logSafeRequestError(err, 413, req.method, req.path);
    const response: StructuredGenericErrorResponse = {
      error: 'Payload too large',
      message: 'The request payload exceeds the maximum allowed size',
    };
    return res.status(413).json(response);
  }

  // 6. Unsupported media type -> 415 Unsupported Media Type
  if (
    httpStatus === 415 ||
    (err instanceof Error && err.name === 'UnsupportedMediaTypeError') ||
    errorType === 'encoding.unsupported'
  ) {
    logSafeRequestError(err, 415, req.method, req.path);
    const response: StructuredGenericErrorResponse = {
      error: 'Unsupported media type',
      message: 'The request Content-Type or encoding is not supported',
    };
    return res.status(415).json(response);
  }

  // 7. AES-GCM Decryption failure (e.g. wrong key on PATCH /api/tasks/:id) -> 422 Unprocessable Entity
  if (err instanceof DecryptionError) {
    logSafeRequestError(err, 422, req.method, req.path, 'DECRYPTION_FAILED');
    const response: StructuredGenericErrorResponse = {
      error: 'Decryption failed',
      code: 'DECRYPTION_FAILED',
      message: 'Failed to decrypt payload with the provided encryption key',
    };
    return res.status(422).json(response);
  }

  // 8. RateLimiter quota exhaustion -> 429 Too Many Requests
  if (err instanceof RateLimitError || (err instanceof Error && err.name === 'RateLimitError')) {
    logSafeRequestError(err, 429, req.method, req.path, 'AI_RATE_LIMITED');
    const response: StructuredGenericErrorResponse = {
      error: 'AI rate limit exceeded',
      code: 'AI_RATE_LIMITED',
      message: 'The upstream AI service is temporarily rate-limited. Please try again shortly.',
    };
    return res.status(429).json(response);
  }

  // 9. RateLimiter SLA timeout -> 503 Service Unavailable (safe message, no internal details)
  if (err instanceof TimeoutError || (err instanceof Error && err.name === 'TimeoutError')) {
    logSafeRequestError(err, 503, req.method, req.path, 'AI_UNAVAILABLE');
    const response: StructuredGenericErrorResponse = {
      error: 'AI service unavailable',
      code: 'AI_UNAVAILABLE',
      message: 'The upstream AI service is temporarily unavailable. Please try again shortly.',
    };
    return res.status(503).json(response);
  }

  // 10. Upstream AI malformed JSON / non-object payload -> 502 Bad Gateway
  if (err instanceof Error && err.name === 'AiUpstreamPayloadError') {
    logSafeRequestError(err, 502, req.method, req.path, 'AI_UPSTREAM_ERROR');
    const response: StructuredGenericErrorResponse = {
      error: 'AI upstream error',
      code: 'AI_UPSTREAM_ERROR',
      message: 'The upstream AI service returned a malformed response.',
    };
    return res.status(502).json(response);
  }

  // 11. @google/genai ApiError -> mapped upstream AI status with safe non-PII diagnostics
  if (isGenAiApiError(err)) {
    const mapped = mapGenAiApiError(err.status);
    const upstreamCode = extractSafeUpstreamCode(err);
    const model = extractSafeModelId(err);
    logSafeRequestError(err, mapped.status, req.method, req.path, mapped.code, {
      upstreamStatus: err.status,
      ...(upstreamCode ? { upstreamCode } : {}),
      ...(model ? { model } : {}),
    });
    const response: StructuredGenericErrorResponse = {
      error: mapped.error,
      code: mapped.code,
      message: mapped.message,
    };
    return res.status(mapped.status).json(response);
  }

  // 12. Fallback for unexpected internal errors -> 500 Internal Server Error
  logSafeRequestError(err, 500, req.method, req.path);
  const response: StructuredGenericErrorResponse = {
    error: 'Internal server error',
    message: 'An unexpected internal error occurred while processing the request',
  };
  return res.status(500).json(response);
};
