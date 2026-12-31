import express, { type Express, type RequestHandler } from 'express';
import cors from 'cors';
import {
  EmbedRequestSchema,
  EmbedResponseSchema,
  NerWorkerRequestSchema,
  NerWorkerResponseSchema,
  type NerEntityType,
} from '@oscar/shared';
import { createHealthRouter } from '../routes/health.js';
import { errorHandler } from '../middleware/errorHandler.js';
import {
  createFirebaseAuthMiddleware,
  isProductionRuntime,
  type VerifyIdTokenFn,
} from '../middleware/firebaseAuth.js';
import {
  createApiRateLimiter,
  createUidRateLimiter,
  type ApiRateLimitOptions,
} from '../middleware/rateLimit.js';
import { logger } from '../utils/logger.js';
import { createNerAnalyzer, type NerAnalyzer } from './nerPipeline.js';
import { createTextEmbedder, type TextEmbedder } from './embeddingPipeline.js';

export const DEFAULT_WORKER_CORS_ORIGIN = 'http://localhost:5173';
export const DEFAULT_WORKER_PORT = 8080;

export interface NerWorkerAppOptions {
  corsOrigin?: string | string[];
  analyzer?: NerAnalyzer;
  embedder?: TextEmbedder;
  confidenceThreshold?: number;
  authMiddleware?: RequestHandler;
  verifyIdToken?: VerifyIdTokenFn;
  allowedUid?: string;
  rateLimit?: ApiRateLimitOptions;
}

/**
 * Parses a comma-separated CORS_ORIGIN environment value into a trimmed list.
 * Kept local to avoid importing `server/src/app.ts`, which executes `createApp()` on load.
 */
export function parseCorsOrigins(raw?: string): string[] {
  if (!raw) {
    return [];
  }
  return raw
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
}

function countLabels(entities: ReadonlyArray<{ type: NerEntityType }>): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const entity of entities) {
    counts[entity.type] = (counts[entity.type] ?? 0) + 1;
  }
  return counts;
}

/**
 * Creates the isolated Tier-2 ONNX NER worker Express application.
 *
 * Security posture:
 * - Public `/api/health` readiness endpoint only
 * - Default-deny `/api/ner/analyze` and `/api/embed` behind IP rate limit -> Firebase Auth -> UID rate limit
 * - Strict CORS without `credentials: true`
 * - Zero-PII logging (never logs raw input text, detected entity strings, or embedding vectors)
 */
export function createNerWorkerApp(options: NerWorkerAppOptions = {}): Express {
  const isProd = isProductionRuntime();

  let corsOrigin: string | string[];
  if (options.corsOrigin !== undefined) {
    corsOrigin = options.corsOrigin;
  } else {
    const parsedOrigins = parseCorsOrigins(process.env.CORS_ORIGIN);
    if (isProd && parsedOrigins.length === 0) {
      throw new Error('CORS_ORIGIN must be set in production');
    }
    if (isProd && parsedOrigins.includes('*')) {
      throw new Error('CORS_ORIGIN must not contain wildcard * in production');
    }
    corsOrigin = parsedOrigins.length > 0 ? parsedOrigins : DEFAULT_WORKER_CORS_ORIGIN;
  }

  if (
    isProd &&
    !options.authMiddleware &&
    !options.verifyIdToken &&
    !(options.allowedUid ?? process.env.ALLOWED_USER_UID)?.trim()
  ) {
    throw new Error('ALLOWED_USER_UID must be set in production');
  }

  const app = express();
  app.set('trust proxy', 1);

  app.use(
    cors({
      origin: corsOrigin,
      methods: ['GET', 'POST', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization'],
    }),
  );

  const analyzer =
    options.analyzer ?? createNerAnalyzer({ confidenceThreshold: options.confidenceThreshold });
  const embedder = options.embedder ?? createTextEmbedder();
  const apiRateLimiter = createApiRateLimiter(options.rateLimit);
  const uidRateLimiter = createUidRateLimiter(options.rateLimit);
  const authMiddleware =
    options.authMiddleware ??
    createFirebaseAuthMiddleware({
      allowedUid: options.allowedUid,
      verifyIdToken: options.verifyIdToken,
    });

  // Public health probe
  app.use('/api', createHealthRouter());

  // Default-deny protected NER analysis route (rate-limit and auth before JSON body parsing)
  app.post(
    '/api/ner/analyze',
    apiRateLimiter,
    authMiddleware,
    uidRateLimiter,
    express.json({ limit: '64kb' }),
    async (req, res) => {
      const parsedRequest = NerWorkerRequestSchema.parse(req.body);
      const rawResult = await analyzer.analyze(parsedRequest.text);
      const validatedResponse = NerWorkerResponseSchema.parse(rawResult);

      logger.info('NerWorker', 'NER analysis completed', {
        statusCode: 200,
        durationMs: validatedResponse.durationMs,
        entityCount: validatedResponse.entities.length,
        labelCounts: countLabels(validatedResponse.entities),
        modelId: validatedResponse.modelId,
      });

      res.status(200).json(validatedResponse);
    },
  );

  // Default-deny protected text embedding route (rate-limit and auth before JSON body parsing)
  app.post(
    '/api/embed',
    apiRateLimiter,
    authMiddleware,
    uidRateLimiter,
    express.json({ limit: '256kb' }),
    async (req, res) => {
      const parsedRequest = EmbedRequestSchema.parse(req.body);
      const rawResult = await embedder.embed(parsedRequest.texts, parsedRequest.mode);
      const validatedResponse = EmbedResponseSchema.parse(rawResult);

      logger.info('NerWorker', 'Text embedding completed', {
        statusCode: 200,
        durationMs: validatedResponse.durationMs,
        textCount: parsedRequest.texts.length,
        mode: parsedRequest.mode,
        dimension: validatedResponse.dimension,
        modelId: validatedResponse.modelId,
      });

      res.status(200).json(validatedResponse);
    },
  );

  app.use(errorHandler);

  return app;
}
