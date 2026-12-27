import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import { VISION_MAX_IMAGE_BYTES } from '@oscar/shared';
import { createApp } from '../../src/app.js';
import { RagOrchestrator } from '../../src/agent/RagOrchestrator.js';
import { logger } from '../../src/utils/logger.js';
import type { GenAiClientLike } from '../../src/agent/GeminiOrchestrator.js';
import type { RequestHandler } from 'express';

const allowAuth: RequestHandler = (_req, _res, next) => next();

function createMockGenAi(responseText: string): GenAiClientLike {
  return {
    models: {
      generateContent: vi.fn().mockResolvedValue({ text: responseText }),
    },
  };
}

describe('RAG & Vision API Routes (/api/rag/*)', () => {
  const originalAllowedUid = process.env.ALLOWED_USER_UID;
  const originalApiKey = process.env.GEMINI_API_KEY;

  beforeEach(() => {
    delete process.env.GEMINI_API_KEY;
    process.env.ALLOWED_USER_UID = 'allowed-uid-1';
  });

  afterEach(() => {
    logger.resetLevel();
    vi.restoreAllMocks();
    if (originalAllowedUid !== undefined) {
      process.env.ALLOWED_USER_UID = originalAllowedUid;
    } else {
      delete process.env.ALLOWED_USER_UID;
    }
    if (originalApiKey !== undefined) {
      process.env.GEMINI_API_KEY = originalApiKey;
    } else {
      delete process.env.GEMINI_API_KEY;
    }
  });

  const validChunk = {
    chunkId: 'chunk_alpha_1',
    documentTitle: 'Internal Handbook',
    chapterTitle: 'Security',
    pageNumber: 5,
    paragraphIndex: 2,
    text: 'Secret marker excerpt: OMEGA-CHUNK-991 contact alice@example.com.',
  };

  describe('Auth & Rate Limiting (Fail-Closed)', () => {
    it('returns 401 when Bearer token is missing on /api/rag/ask and /api/rag/vision-page', async () => {
      const app = createApp({
        verifyIdToken: vi.fn(),
        ragOrchestrator: new RagOrchestrator(),
      });

      const askRes = await request(app)
        .post('/api/rag/ask')
        .send({ question: 'Hello?', chunks: [validChunk] });
      expect(askRes.status).toBe(401);

      const visionRes = await request(app)
        .post('/api/rag/vision-page')
        .send({
          documentTitle: 'Doc',
          pageNumber: 1,
          imageBase64: Buffer.from('abc').toString('base64'),
          consentConfirmed: true,
        });
      expect(visionRes.status).toBe(401);
    });

    it('returns 403 when authenticated UID does not match ALLOWED_USER_UID', async () => {
      const app = createApp({
        verifyIdToken: vi.fn().mockResolvedValue({ uid: 'wrong-uid' }),
        ragOrchestrator: new RagOrchestrator(),
      });

      const res = await request(app)
        .post('/api/rag/ask')
        .set('Authorization', 'Bearer fake-token')
        .send({ question: 'Hello?', chunks: [validChunk] });
      expect(res.status).toBe(403);
    });

    it('returns 429 when rate limit is exceeded', async () => {
      const app = createApp({
        authMiddleware: allowAuth,
        ragOrchestrator: new RagOrchestrator({
          genAiClient: createMockGenAi(
            JSON.stringify({
              answer: 'Ok.',
              grounded: true,
              refused: false,
              citations: [{ chunkId: 'chunk_alpha_1', quote: 'excerpt' }],
            }),
          ),
        }),
        rateLimit: { windowMs: 60_000, limit: 1 },
      });

      const first = await request(app)
        .post('/api/rag/ask')
        .send({ question: 'First?', chunks: [validChunk] });
      expect(first.status).toBe(200);

      const second = await request(app)
        .post('/api/rag/ask')
        .send({ question: 'Second?', chunks: [validChunk] });
      expect(second.status).toBe(429);
    });
  });

  describe('AI Unavailable (503)', () => {
    it('returns 503 AI_UNAVAILABLE on both routes when GEMINI_API_KEY is unset', async () => {
      const app = createApp({
        authMiddleware: allowAuth,
        ragOrchestrator: new RagOrchestrator(),
      });

      const askRes = await request(app)
        .post('/api/rag/ask')
        .send({ question: 'What does it say?', chunks: [validChunk] });
      expect(askRes.status).toBe(503);
      expect(askRes.body.error).toBe('AI_UNAVAILABLE');

      const visionRes = await request(app)
        .post('/api/rag/vision-page')
        .send({
          documentTitle: 'Scan',
          pageNumber: 1,
          imageBase64: Buffer.from('img').toString('base64'),
          consentConfirmed: true,
        });
      expect(visionRes.status).toBe(503);
      expect(visionRes.body.error).toBe('AI_UNAVAILABLE');
    });
  });

  describe('Validation & Body Size Limits', () => {
    it('returns 400 on invalid /api/rag/ask and /api/rag/vision-page payloads', async () => {
      const app = createApp({
        authMiddleware: allowAuth,
        ragOrchestrator: new RagOrchestrator({
          genAiClient: createMockGenAi(JSON.stringify({ extractedText: 'ok' })),
        }),
      });

      // Empty question
      const emptyQuestion = await request(app)
        .post('/api/rag/ask')
        .send({ question: '   ', chunks: [validChunk] });
      expect(emptyQuestion.status).toBe(400);

      // Too many chunks
      const tooManyChunks = await request(app)
        .post('/api/rag/ask')
        .send({
          question: 'Valid?',
          chunks: Array.from({ length: 7 }, (_, i) => ({ ...validChunk, chunkId: `c_${i}` })),
        });
      expect(tooManyChunks.status).toBe(400);

      // consentConfirmed: false
      const noConsent = await request(app)
        .post('/api/rag/vision-page')
        .send({
          documentTitle: 'Scan',
          pageNumber: 1,
          imageBase64: Buffer.from('img').toString('base64'),
          consentConfirmed: false,
        });
      expect(noConsent.status).toBe(400);

      // Decoded image > 2 MB
      const over2MbBase64 = Buffer.alloc(VISION_MAX_IMAGE_BYTES + 1, 7).toString('base64');
      const tooLargeImage = await request(app).post('/api/rag/vision-page').send({
        documentTitle: 'Scan',
        pageNumber: 1,
        imageBase64: over2MbBase64,
        consentConfirmed: true,
      });
      expect(tooLargeImage.status).toBe(400);
    });

    it('accepts > 100kb valid Vision payload while rejecting > 100kb on /api/rag/ask with 413', async () => {
      const app = createApp({
        authMiddleware: allowAuth,
        ragOrchestrator: new RagOrchestrator({
          genAiClient: createMockGenAi(
            JSON.stringify({ extractedText: 'Large page parsed', answer: 'Done.' }),
          ),
        }),
      });

      // 150 KB decoded (~200 KB base64) > 100 KB global limit, <= 2 MB Vision limit
      const largeValidImageBase64 = Buffer.alloc(150 * 1024, 3).toString('base64');
      const visionRes = await request(app).post('/api/rag/vision-page').send({
        documentTitle: 'High-Res Page',
        pageNumber: 3,
        imageMimeType: 'image/png',
        imageBase64: largeValidImageBase64,
        consentConfirmed: true,
      });
      expect(visionRes.status).toBe(200);
      expect(visionRes.body.extractedText).toBe('Large page parsed');

      // > 100 KB payload on /api/rag/ask must still be rejected by global 100kb limit
      const askRes = await request(app)
        .post('/api/rag/ask')
        .send({
          question: 'Big payload?',
          chunks: [{ ...validChunk, text: 'x'.repeat(120 * 1024) }],
        });
      expect(askRes.status).toBe(413);
    });
  });

  describe('Happy Path & Zero-PII Logging', () => {
    it('returns grounded RAG response and never logs question, chunks, or quotes', async () => {
      const capturedLogs: string[] = [];
      logger.setLevel('debug');
      vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
        capturedLogs.push(String(chunk));
        return true;
      });
      vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
        capturedLogs.push(String(chunk));
        return true;
      });

      const app = createApp({
        authMiddleware: allowAuth,
        ragOrchestrator: new RagOrchestrator({
          genAiClient: createMockGenAi(
            JSON.stringify({
              answer: 'Contact [EMAIL_1] per QUOTE-SECRET-777.',
              grounded: true,
              refused: false,
              citations: [
                {
                  chunkId: 'chunk_alpha_1',
                  quote: 'Secret marker excerpt: OMEGA-CHUNK-991 contact [EMAIL_1].',
                },
              ],
            }),
          ),
        }),
      });

      const res = await request(app)
        .post('/api/rag/ask')
        .send({
          question: 'Who owns QUESTION-SECRET-444?',
          chunks: [validChunk],
        });

      expect(res.status).toBe(200);
      expect(res.body.grounded).toBe(true);
      expect(res.body.refused).toBe(false);
      expect(res.body.answer).toContain('alice@example.com');
      expect(res.body.citations).toHaveLength(1);

      const combinedLogs = capturedLogs.join('\n');
      expect(combinedLogs).toContain('[RAG]');
      expect(combinedLogs).toContain('chunkCount');
      expect(combinedLogs).not.toContain('QUESTION-SECRET-444');
      expect(combinedLogs).not.toContain('OMEGA-CHUNK-991');
      expect(combinedLogs).not.toContain('QUOTE-SECRET-777');
      expect(combinedLogs).not.toContain('alice@example.com');
    });

    it('returns Vision response and never logs question or extractedText', async () => {
      const capturedLogs: string[] = [];
      logger.setLevel('debug');
      vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
        capturedLogs.push(String(chunk));
        return true;
      });
      vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
        capturedLogs.push(String(chunk));
        return true;
      });

      const app = createApp({
        authMiddleware: allowAuth,
        ragOrchestrator: new RagOrchestrator({
          genAiClient: createMockGenAi(
            JSON.stringify({
              extractedText: 'EXTRACTED-SECRET-888',
              answer: 'ANSWER-SECRET-555 for [EMAIL_1]',
            }),
          ),
        }),
      });

      const res = await request(app)
        .post('/api/rag/vision-page')
        .send({
          documentTitle: 'Confidential Scan',
          pageNumber: 7,
          imageMimeType: 'image/png',
          imageBase64: Buffer.from('tiny-png').toString('base64'),
          question: 'Find VISION-QUESTION-333 for bob@example.org',
          consentConfirmed: true,
        });

      expect(res.status).toBe(200);
      expect(res.body.extractedText).toBe('EXTRACTED-SECRET-888');
      expect(res.body.answer).toBe('ANSWER-SECRET-555 for bob@example.org');

      const combinedLogs = capturedLogs.join('\n');
      expect(combinedLogs).toContain('[RAG]');
      expect(combinedLogs).toContain('hasQuestion');
      expect(combinedLogs).not.toContain('VISION-QUESTION-333');
      expect(combinedLogs).not.toContain('EXTRACTED-SECRET-888');
      expect(combinedLogs).not.toContain('ANSWER-SECRET-555');
      expect(combinedLogs).not.toContain('bob@example.org');
    });
  });
});
