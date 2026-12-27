import express, { Router, Request, Response, NextFunction } from 'express';
import {
  RagAskRequestSchema,
  RagAskResponseSchema,
  VisionPageRequestSchema,
  VisionPageResponseSchema,
} from '@oscar/shared';
import { AiUnavailableError, RagOrchestrator } from '../agent/RagOrchestrator.js';
import { logger } from '../utils/logger.js';

export const VISION_JSON_BODY_LIMIT = '4mb';

export interface RagRouterDependencies {
  ragOrchestrator: RagOrchestrator;
}

/**
 * Creates the strict grounded RAG and single-page Vision router.
 * Zero DB persistence and zero-PII structured logging on all endpoints.
 */
export function createRagRouter(deps: RagRouterDependencies): Router {
  const router = Router();
  const visionJsonParser = express.json({ limit: VISION_JSON_BODY_LIMIT });

  /**
   * POST /api/rag/ask
   * Answers a question strictly grounded in the provided document chunks.
   */
  router.post('/rag/ask', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const requestStart = Date.now();
      const input = RagAskRequestSchema.parse(req.body);
      const rawResult = await deps.ragOrchestrator.askGrounded(input);
      const result = RagAskResponseSchema.parse(rawResult);
      const durationMs = Date.now() - requestStart;

      logger.info('RAG', 'Completed grounded RAG request', {
        statusCode: 200,
        durationMs,
        chunkCount: input.chunks.length,
        citationCount: result.citations.length,
        grounded: result.grounded,
        refused: result.refused,
        modelId: result.modelId,
      });

      res.status(200).json(result);
    } catch (err: unknown) {
      if (err instanceof AiUnavailableError) {
        logger.warn('RAG', 'Grounded RAG request rejected: AI unavailable', {
          statusCode: 503,
          code: err.code,
        });
        res.status(503).json({
          error: err.code,
          message: err.message,
        });
        return;
      }
      next(err);
    }
  });

  /**
   * POST /api/rag/vision-page
   * Analyzes a single rendered document page image with explicit user consent.
   * Uses a route-scoped 4mb JSON parser so all other routes remain at 100kb.
   */
  router.post(
    '/rag/vision-page',
    visionJsonParser,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const requestStart = Date.now();
        const input = VisionPageRequestSchema.parse(req.body);
        const rawResult = await deps.ragOrchestrator.analyzeVisionPage(input);
        const result = VisionPageResponseSchema.parse(rawResult);
        const durationMs = Date.now() - requestStart;

        logger.info('RAG', 'Completed vision page request', {
          statusCode: 200,
          durationMs,
          pageNumber: input.pageNumber,
          hasQuestion: Boolean(input.question),
          modelId: result.modelId,
        });

        res.status(200).json(result);
      } catch (err: unknown) {
        if (err instanceof AiUnavailableError) {
          logger.warn('RAG', 'Vision page request rejected: AI unavailable', {
            statusCode: 503,
            code: err.code,
          });
          res.status(503).json({
            error: err.code,
            message: err.message,
          });
          return;
        }
        next(err);
      }
    },
  );

  return router;
}
