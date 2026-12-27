import type { Server } from 'node:http';
import type { Express } from 'express';
import { isProductionRuntime } from '../middleware/firebaseAuth.js';
import { logger } from '../utils/logger.js';
import { createNerWorkerApp, DEFAULT_WORKER_PORT, parseCorsOrigins } from './nerApp.js';

export const WORKER_PORT = Number(process.env.PORT) || DEFAULT_WORKER_PORT;

export let workerServer: Server | undefined;

/**
 * Validates production security configuration and starts the isolated
 * Tier-2 ONNX NER worker HTTP listener.
 */
export async function startWorkerServer(targetApp?: Express): Promise<Server> {
  if (isProductionRuntime()) {
    const allowedUid = process.env.ALLOWED_USER_UID?.trim();
    if (!allowedUid) {
      throw new Error('ALLOWED_USER_UID must be set in production');
    }

    const corsOrigins = parseCorsOrigins(process.env.CORS_ORIGIN);
    if (corsOrigins.length === 0) {
      throw new Error('CORS_ORIGIN must be set in production');
    }
    if (corsOrigins.includes('*')) {
      throw new Error('CORS_ORIGIN must not contain wildcard * in production');
    }
  }

  const app = targetApp ?? createNerWorkerApp();

  const httpServer = app.listen(WORKER_PORT, '0.0.0.0', () => {
    logger.info('NerWorker', 'OSCAR Tier-2 NER worker started', {
      port: WORKER_PORT,
      environment: process.env.NODE_ENV ?? 'development',
    });
  });

  workerServer = httpServer;
  return httpServer;
}

let isShuttingDown = false;

export const handleWorkerShutdown = (signal: string): void => {
  if (isShuttingDown) {
    return;
  }
  isShuttingDown = true;

  logger.info('NerWorker', 'Shutdown signal received', { signal });

  if (!workerServer) {
    if (process.env.NODE_ENV !== 'test') {
      process.exit(0);
    }
    return;
  }

  workerServer.close((err?: Error) => {
    if (err) {
      logger.error('NerWorker', 'Error during worker shutdown', {
        signal,
        name: err.name,
        message: err.message,
      });
      if (process.env.NODE_ENV !== 'test') {
        process.exit(1);
      }
      return;
    }

    logger.info('NerWorker', 'Worker shutdown completed', { signal });
    if (process.env.NODE_ENV !== 'test') {
      process.exit(0);
    }
  });

  setTimeout(() => {
    logger.error('NerWorker', 'Forced worker shutdown timeout exceeded', { signal });
    if (process.env.NODE_ENV !== 'test') {
      process.exit(1);
    }
  }, 10_000).unref();
};

export const handleWorkerUnhandledRejection = (reason: unknown): void => {
  const meta =
    reason instanceof Error
      ? { name: reason.name, message: reason.message }
      : { reasonType: typeof reason };
  logger.error('NerWorker', 'Unhandled promise rejection; terminating worker', meta);
  process.exit(1);
};

export const handleWorkerUncaughtException = (error: Error): void => {
  logger.error('NerWorker', 'Uncaught exception; terminating worker', {
    name: error.name,
    message: error.message,
  });
  process.exit(1);
};

process.on('SIGINT', () => handleWorkerShutdown('SIGINT'));
process.on('SIGTERM', () => handleWorkerShutdown('SIGTERM'));
process.on('unhandledRejection', handleWorkerUnhandledRejection);
process.on('uncaughtException', handleWorkerUncaughtException);

if (process.env.NODE_ENV !== 'test') {
  void startWorkerServer().catch((err: unknown) => {
    const meta =
      err instanceof Error ? { name: err.name, message: err.message } : { errorType: typeof err };
    logger.error('NerWorker', 'Fatal startup failure; terminating worker', meta);
    process.exit(1);
  });
}
