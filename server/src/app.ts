import express, { Express, type RequestHandler } from 'express';
import cors from 'cors';
import { createHealthRouter } from './routes/health.js';
import { createMemoRouter } from './routes/memos.js';
import { createTaskRouter } from './routes/tasks.js';
import { createVaultKeysRouter } from './routes/vaultKeys.js';
import { createVaultDocumentsRouter } from './routes/vaultDocuments.js';
import { createDocsRouter } from './routes/docs.js';
import { errorHandler } from './middleware/errorHandler.js';
import { createFirebaseAuthMiddleware, type VerifyIdTokenFn } from './middleware/firebaseAuth.js';
import { createApiRateLimiter, type ApiRateLimitOptions } from './middleware/rateLimit.js';
import { GeminiOrchestrator } from './agent/GeminiOrchestrator.js';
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
  taskStore?: ITaskRepository;
  vaultKeyStore?: IVaultKeyRepository;
  vaultDocumentStore?: IVaultDocumentRepository;
  specPath?: string;
  authMiddleware?: RequestHandler;
  verifyIdToken?: VerifyIdTokenFn;
  rateLimit?: ApiRateLimitOptions;
}

/**
 * Creates and configures an Express application instance with CORS,
 * JSON body parsing, structured domain routers, and centralized error handling.
 *
 * @param options Configuration options for dependency injection and environment tuning.
 * @returns Configured Express application.
 */
export function createApp(options: AppOptions = {}): Express {
  const app = express();

  const corsOrigin = options.corsOrigin ?? process.env.CORS_ORIGIN ?? DEFAULT_CORS_ORIGIN;

  app.use(
    cors({
      origin: corsOrigin,
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Oscar-Encryption-Key'],
    }),
  );

  app.use(express.json());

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
  const store =
    options.taskStore ??
    (process.env.FIREBASE_PROJECT_ID && process.env.FIREBASE_PROJECT_ID.trim().length > 0
      ? new FirestoreTaskStore()
      : defaultTaskStore);
  app.locals.taskStore = store;

  const vaultKeyStore =
    options.vaultKeyStore ??
    (process.env.FIREBASE_PROJECT_ID && process.env.FIREBASE_PROJECT_ID.trim().length > 0
      ? new FirestoreVaultKeyStore()
      : defaultVaultKeyStore);
  app.locals.vaultKeyStore = vaultKeyStore;

  const vaultDocumentStore =
    options.vaultDocumentStore ??
    (process.env.FIREBASE_PROJECT_ID && process.env.FIREBASE_PROJECT_ID.trim().length > 0
      ? new FirestoreVaultDocumentStore()
      : defaultVaultDocumentStore);
  app.locals.vaultDocumentStore = vaultDocumentStore;

  const apiRateLimiter = createApiRateLimiter(options.rateLimit);

  const authMiddleware =
    options.authMiddleware ??
    createFirebaseAuthMiddleware(
      options.verifyIdToken ? { verifyIdToken: options.verifyIdToken } : undefined,
    );

  // Public API routers
  app.use('/api', createHealthRouter());
  app.use('/api/docs', createDocsRouter({ specPath: options.specPath }));

  // Protected API routers (rate-limited prior to Firebase Auth)
  app.use('/api/memos', apiRateLimiter, authMiddleware);
  app.use('/api/tasks', apiRateLimiter, authMiddleware);
  app.use('/api/vault', apiRateLimiter, authMiddleware);
  app.use('/api', createMemoRouter({ orchestrator, taskStore: store }));
  app.use('/api', createTaskRouter({ taskStore: store }));
  app.use('/api', createVaultKeysRouter({ vaultKeyStore }));
  app.use('/api', createVaultDocumentsRouter({ vaultDocumentStore }));

  // Centralized structured error handling middleware (must be registered after routes)
  app.use(errorHandler);

  return app;
}

export const app = createApp();
