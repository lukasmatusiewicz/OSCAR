import express, { Express, type RequestHandler } from 'express';
import cors from 'cors';
import { createHealthRouter } from './routes/health.js';
import { createMemoRouter } from './routes/memos.js';
import { createTaskRouter } from './routes/tasks.js';
import { createVaultKeysRouter } from './routes/vaultKeys.js';
import { createVaultDocumentsRouter } from './routes/vaultDocuments.js';
import { createRagRouter } from './routes/rag.js';
import { createDocsRouter } from './routes/docs.js';
import { errorHandler } from './middleware/errorHandler.js';
import {
  createFirebaseAuthMiddleware,
  isProductionRuntime,
  type VerifyIdTokenFn,
} from './middleware/firebaseAuth.js';
import {
  createApiRateLimiter,
  createUidRateLimiter,
  type ApiRateLimitOptions,
} from './middleware/rateLimit.js';
import { GeminiOrchestrator } from './agent/GeminiOrchestrator.js';
import { RagOrchestrator } from './agent/RagOrchestrator.js';
import { taskStore as defaultTaskStore } from './store/TaskStore.js';
import type { ITaskRepository } from './store/ITaskRepository.js';
import { FirestoreTaskStore } from './store/FirestoreTaskStore.js';
import { vaultKeyStore as defaultVaultKeyStore } from './store/VaultKeyStore.js';
import type { IVaultKeyRepository } from './store/IVaultKeyRepository.js';
import { FirestoreVaultKeyStore } from './store/FirestoreVaultKeyStore.js';
import { vaultDocumentStore as defaultVaultDocumentStore } from './store/VaultDocumentStore.js';
import type { IVaultDocumentRepository } from './store/IVaultDocumentRepository.js';
import { FirestoreVaultDocumentStore } from './store/FirestoreVaultDocumentStore.js';
import { logger } from './utils/logger.js';

export const DEFAULT_CORS_ORIGIN = 'http://localhost:5173';
export const DEFAULT_PORT = 3000;

export interface AppOptions {
  corsOrigin?: string | string[];
  orchestrator?: GeminiOrchestrator;
  ragOrchestrator?: RagOrchestrator;
  taskStore?: ITaskRepository;
  vaultKeyStore?: IVaultKeyRepository;
  vaultDocumentStore?: IVaultDocumentRepository;
  specPath?: string;
  authMiddleware?: RequestHandler;
  verifyIdToken?: VerifyIdTokenFn;
  rateLimit?: ApiRateLimitOptions;
}

export function parseCorsOrigins(raw?: string): string[] {
  if (!raw) {
    return [];
  }
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Creates and configures an Express application instance with CORS,
 * JSON body parsing, structured domain routers, and centralized error handling.
 *
 * @param options Configuration options for dependency injection and environment tuning.
 * @returns Configured Express application.
 */
export function createApp(options: AppOptions = {}): Express {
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
    corsOrigin = parsedOrigins.length > 0 ? parsedOrigins : DEFAULT_CORS_ORIGIN;
  }

  if (
    isProd &&
    !options.authMiddleware &&
    !options.verifyIdToken &&
    !process.env.ALLOWED_USER_UID?.trim()
  ) {
    throw new Error('ALLOWED_USER_UID must be set in production');
  }

  const projectId =
    process.env.FIREBASE_PROJECT_ID?.trim() || process.env.GOOGLE_CLOUD_PROJECT?.trim() || '';
  if (
    isProd &&
    projectId.length === 0 &&
    (!options.taskStore || !options.vaultKeyStore || !options.vaultDocumentStore)
  ) {
    throw new Error('FIREBASE_PROJECT_ID or GOOGLE_CLOUD_PROJECT must be set in production');
  }

  const app = express();
  app.set('trust proxy', 1);

  app.use(
    cors({
      origin: corsOrigin,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Oscar-Encryption-Key'],
    }),
  );

  // Live request logging middleware
  app.use((req, res, next) => {
    const start = Date.now();
    res.on('finish', () => {
      const duration = Date.now() - start;
      logger.info('HTTP', `${req.method} ${req.path} -> ${res.statusCode} (${duration}ms)`);
    });
    next();
  });

  const orchestrator = options.orchestrator ?? new GeminiOrchestrator();
  const ragOrchestrator = options.ragOrchestrator ?? new RagOrchestrator();
  const store =
    options.taskStore ??
    (projectId.length > 0 ? new FirestoreTaskStore({ projectId }) : defaultTaskStore);
  app.locals.taskStore = store;

  const vaultKeyStore =
    options.vaultKeyStore ??
    (projectId.length > 0 ? new FirestoreVaultKeyStore({ projectId }) : defaultVaultKeyStore);
  app.locals.vaultKeyStore = vaultKeyStore;

  const vaultDocumentStore =
    options.vaultDocumentStore ??
    (projectId.length > 0
      ? new FirestoreVaultDocumentStore({ projectId })
      : defaultVaultDocumentStore);
  app.locals.vaultDocumentStore = vaultDocumentStore;

  const apiRateLimiter = createApiRateLimiter(options.rateLimit);
  const uidRateLimiter = createUidRateLimiter(options.rateLimit);

  const authMiddleware =
    options.authMiddleware ??
    createFirebaseAuthMiddleware(
      options.verifyIdToken ? { verifyIdToken: options.verifyIdToken } : undefined,
    );

  // Public health probe (excluded from rate limiting and JSON body parsing)
  app.use('/api', createHealthRouter());

  // Enforce IP rate limiting BEFORE JSON body parsing to drop unauthenticated floods early
  app.use('/api', apiRateLimiter);

  const defaultJsonParser = express.json();
  app.use((req, res, next) => {
    if (req.method === 'POST' && req.path === '/api/rag/vision-page') {
      return next();
    }
    return defaultJsonParser(req, res, next);
  });

  if (!isProd) {
    app.use('/api/docs', createDocsRouter({ specPath: options.specPath }));
  }

  // Default-deny protected API boundary (Firebase Auth -> UID rate-limit)
  app.use('/api', authMiddleware, uidRateLimiter);
  app.use('/api', createMemoRouter({ orchestrator, taskStore: store }));
  app.use('/api', createTaskRouter({ taskStore: store }));
  app.use('/api', createVaultKeysRouter({ vaultKeyStore }));
  app.use('/api', createVaultDocumentsRouter({ vaultDocumentStore, disableBlobRoutes: isProd }));
  app.use('/api', createRagRouter({ ragOrchestrator }));

  // Centralized structured error handling middleware (must be registered after routes)
  app.use(errorHandler);

  return app;
}

export const app = createApp();
