import request from 'supertest';
import type { Express } from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  EMBED_MAX_TEXT_LENGTH,
  EMBED_MAX_TEXTS_PER_BATCH,
  NER_WORKER_MAX_TEXT_LENGTH,
} from '@oscar/shared';
import { createNerWorkerApp, parseCorsOrigins } from '../../src/worker/nerApp.js';
import { createTextEmbedder } from '../../src/worker/embeddingPipeline.js';
import {
  createDefaultNerPipeline,
  createNerAnalyzer,
  DEFAULT_NER_MODEL_ID,
  normalizeNerLabel,
  normalizeNerOutputs,
  resolveConfidenceThreshold,
} from '../../src/worker/nerPipeline.js';
import { logger } from '../../src/utils/logger.js';

const mockGlinerRun = vi.fn(
  async (_text: string, _opts?: { threshold?: number; labels?: readonly string[] }) => [
    { spanText: 'Bonn', label: 'city', start: 0, end: 4, score: 0.96 },
  ],
);
const mockCreateGlinerRunner = vi.fn((_opts?: Record<string, unknown>) => ({
  modelId: 'onnx-community/gliner_multi-v2.1',
  run: mockGlinerRun,
}));

vi.mock('../../src/worker/glinerRunner.js', () => ({
  DEFAULT_GLINER_MODEL_ID: 'onnx-community/gliner_multi-v2.1',
  createGlinerRunner: (opts?: Record<string, unknown>) => mockCreateGlinerRunner(opts),
}));

const TEST_ALLOWED_UID = 'owner-uid-123';
const TEST_ORIGIN = 'https://oscar.example.com';

describe('nerPipeline normalization helpers', () => {
  it('normalizes BIO/BIOES, classic, and all 13 GLiNER zero-shot labels', () => {
    expect(normalizeNerLabel('B-PER')).toBe('PER');
    expect(normalizeNerLabel('I-PER')).toBe('PER');
    expect(normalizeNerLabel('person')).toBe('PER');
    expect(normalizeNerLabel('B-LOC')).toBe('LOC');
    expect(normalizeNerLabel('location')).toBe('LOC');
    expect(normalizeNerLabel('GPE')).toBe('LOC');
    expect(normalizeNerLabel('I-ORG')).toBe('ORG');
    expect(normalizeNerLabel('ORGANIZATION')).toBe('ORG');
    expect(normalizeNerLabel('S-MISC')).toBe('MISC');
    // All 13 GLiNER zero-shot labels
    expect(normalizeNerLabel('person')).toBe('PER');
    expect(normalizeNerLabel('street address')).toBe('ADDR');
    expect(normalizeNerLabel('city')).toBe('LOC');
    expect(normalizeNerLabel('postal code')).toBe('ADDR');
    expect(normalizeNerLabel('organization')).toBe('ORG');
    expect(normalizeNerLabel('date of birth')).toBe('DATE');
    expect(normalizeNerLabel('date')).toBe('DATE');
    expect(normalizeNerLabel('license plate')).toBe('ID');
    expect(normalizeNerLabel('vehicle identification number')).toBe('ID');
    expect(normalizeNerLabel('insurance number')).toBe('ID');
    expect(normalizeNerLabel('iban')).toBe('ID');
    expect(normalizeNerLabel('phone number')).toBe('CONTACT');
    expect(normalizeNerLabel('email address')).toBe('CONTACT');
    // Unsupported / empty
    expect(normalizeNerLabel('O')).toBeNull();
    expect(normalizeNerLabel('UNKNOWN')).toBeNull();
    expect(normalizeNerLabel('   ')).toBeNull();
  });

  it('resolves confidence threshold from override, env, or default fallback', () => {
    const prev = process.env.NER_CONFIDENCE_THRESHOLD;
    try {
      delete process.env.NER_CONFIDENCE_THRESHOLD;
      expect(resolveConfidenceThreshold()).toBe(0.4);
      expect(resolveConfidenceThreshold(0.75)).toBe(0.75);
      expect(resolveConfidenceThreshold(1.5)).toBe(0.4);
      expect(resolveConfidenceThreshold(-0.1)).toBe(0.4);
      expect(resolveConfidenceThreshold(Number.NaN)).toBe(0.4);

      process.env.NER_CONFIDENCE_THRESHOLD = '0.65';
      expect(resolveConfidenceThreshold()).toBe(0.65);

      process.env.NER_CONFIDENCE_THRESHOLD = 'invalid';
      expect(resolveConfidenceThreshold()).toBe(0.4);

      process.env.NER_CONFIDENCE_THRESHOLD = '2.0';
      expect(resolveConfidenceThreshold()).toBe(0.4);
    } finally {
      if (prev === undefined) delete process.env.NER_CONFIDENCE_THRESHOLD;
      else process.env.NER_CONFIDENCE_THRESHOLD = prev;
    }
  });

  it('filters invalid raw outputs, applies threshold, and derives text safely from sourceText', () => {
    const source = 'Meet Clara in Bad Homburg at CloudWorks.';
    const raw = [
      null,
      'invalid',
      { entity_group: 'PER', start: 5, end: 10, score: 1.4, word: 'ignored' },
      { label: 'city', start: 14, end: 25, score: 0.91, spanText: 'Bad Homburg' },
      { entity_group: 'ORG', start: 29, end: 39, score: -0.2 },
      // GLiNER `text` fallback
      { label: 'organization', start: 4, end: 5, score: 0.5, text: 'fallbackText' },
      // Non-string entity/entity_group/label (skipped)
      { start: 0, end: 4, score: 0.9 },
      // Unsupported label
      { entity_group: 'UNSUPPORTED_TAG', start: 0, end: 4, score: 0.99 },
      // Non-integer / invalid spans
      { entity_group: 'PER', start: 1.5, end: 5, score: 0.9 },
      { entity_group: 'PER', start: -1, end: 5, score: 0.9 },
      { entity_group: 'PER', start: 5, end: 5, score: 0.9 },
      { entity_group: 'PER', start: 5, end: 999, score: 0.9 },
      // Non-finite score
      { entity_group: 'PER', start: 5, end: 10, score: Number.NaN },
      { entity_group: 'PER', start: 5, end: 10, score: Number.POSITIVE_INFINITY },
      // Whitespace slice with valid word fallback
      { entity_group: 'MISC', start: 4, end: 5, score: 0.5, word: 'token' },
      // Whitespace slice with empty word fallback (skipped)
      { entity_group: 'MISC', start: 4, end: 5, score: 0.5, word: '   ' },
    ];

    expect(normalizeNerOutputs('not-an-array', source)).toEqual([]);
    expect(normalizeNerOutputs(raw, source)).toEqual([
      { type: 'PER', text: 'Clara', start: 5, end: 10, score: 1 },
      { type: 'LOC', text: 'Bad Homburg', start: 14, end: 25, score: 0.91 },
      { type: 'ORG', text: 'CloudWorks', start: 29, end: 39, score: 0 },
      { type: 'ORG', text: 'fallbackText', start: 4, end: 5, score: 0.5 },
      { type: 'MISC', text: 'token', start: 4, end: 5, score: 0.5 },
    ]);

    // With threshold filtering
    expect(normalizeNerOutputs(raw, source, 0.8)).toEqual([
      { type: 'PER', text: 'Clara', start: 5, end: 10, score: 1 },
      { type: 'LOC', text: 'Bad Homburg', start: 14, end: 25, score: 0.91 },
    ]);
  });

  it('infers sequential offsets when v4 outputs omit start and end', () => {
    const source = 'Karol met Anna Szymczak and Karol again with bonn team.';
    const raw = [
      { entity_group: 'PER', score: 0.99, word: 'Karol' },
      { entity_group: 'PER', score: 0.98, word: 'Anna Szymczak' },
      // Repeated occurrence resolves to the second non-overlapping span
      { entity_group: 'PER', score: 0.97, word: 'Karol' },
      // Case-insensitive fallback preserves original sourceText casing
      { entity_group: 'LOC', score: 0.95, word: 'BONN' },
      // Unmatchable word is skipped safely
      { entity_group: 'ORG', score: 0.9, word: 'NonExistent Corp' },
      // Missing/empty word with null/undefined offsets is skipped safely
      { entity_group: 'PER', score: 0.9, start: null, end: null, word: '   ' },
      { entity_group: 'PER', score: 0.9 },
      // Partially present start/end is skipped safely
      { entity_group: 'PER', score: 0.9, start: 0, word: 'Karol' },
      { entity_group: 'PER', score: 0.9, end: 5, word: 'Karol' },
    ];

    expect(normalizeNerOutputs(raw, source)).toEqual([
      { type: 'PER', text: 'Karol', start: 0, end: 5, score: 0.99 },
      { type: 'PER', text: 'Anna Szymczak', start: 10, end: 23, score: 0.98 },
      { type: 'PER', text: 'Karol', start: 28, end: 33, score: 0.97 },
      { type: 'LOC', text: 'bonn', start: 45, end: 49, score: 0.95 },
    ]);
  });

  it('advances search cursor across explicit spans before matching spanless tokens', () => {
    const source = 'Eva called Eva at ACME.';
    const raw = [
      { entity_group: 'PER', start: 0, end: 3, score: 0.99, word: 'Eva' },
      { entity_group: 'PER', score: 0.95, word: 'Eva' },
      { entity_group: 'ORG', score: 0.92, word: 'acme' },
    ];

    expect(normalizeNerOutputs(raw, source)).toEqual([
      { type: 'PER', text: 'Eva', start: 0, end: 3, score: 0.99 },
      { type: 'PER', text: 'Eva', start: 11, end: 14, score: 0.95 },
      { type: 'ORG', text: 'ACME', start: 18, end: 22, score: 0.92 },
    ]);
  });
});

describe('createNerWorkerApp', () => {
  const originalNodeEnv = process.env.NODE_ENV;
  const originalKService = process.env.K_SERVICE;
  const originalCorsOrigin = process.env.CORS_ORIGIN;
  const originalAllowedUid = process.env.ALLOWED_USER_UID;
  const originalAllowAuthBypass = process.env.OSCAR_ALLOW_AUTH_BYPASS;

  beforeEach(() => {
    process.env.NODE_ENV = 'test';
    delete process.env.K_SERVICE;
    delete process.env.CORS_ORIGIN;
    delete process.env.ALLOWED_USER_UID;
    delete process.env.OSCAR_ALLOW_AUTH_BYPASS;
  });

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;
    if (originalKService === undefined) {
      delete process.env.K_SERVICE;
    } else {
      process.env.K_SERVICE = originalKService;
    }
    if (originalCorsOrigin === undefined) {
      delete process.env.CORS_ORIGIN;
    } else {
      process.env.CORS_ORIGIN = originalCorsOrigin;
    }
    if (originalAllowedUid === undefined) {
      delete process.env.ALLOWED_USER_UID;
    } else {
      process.env.ALLOWED_USER_UID = originalAllowedUid;
    }
    if (originalAllowAuthBypass === undefined) {
      delete process.env.OSCAR_ALLOW_AUTH_BYPASS;
    } else {
      process.env.OSCAR_ALLOW_AUTH_BYPASS = originalAllowAuthBypass;
    }
    vi.restoreAllMocks();
  });

  it('parses comma-separated CORS origins', () => {
    expect(parseCorsOrigins(undefined)).toEqual([]);
    expect(parseCorsOrigins('https://a.example, https://b.example ,')).toEqual([
      'https://a.example',
      'https://b.example',
    ]);
  });

  it('fails fast in production if CORS_ORIGIN or ALLOWED_USER_UID is missing or wildcard', () => {
    process.env.NODE_ENV = 'production';
    expect(() => createNerWorkerApp()).toThrow(/CORS_ORIGIN must be set/);

    process.env.CORS_ORIGIN = '*';
    expect(() => createNerWorkerApp()).toThrow(/wildcard \*/);

    process.env.CORS_ORIGIN = TEST_ORIGIN;
    expect(() => createNerWorkerApp()).toThrow(/ALLOWED_USER_UID must be set/);
  });

  it('exposes GET /api/health publicly without authentication', async () => {
    const app = createNerWorkerApp({
      corsOrigin: TEST_ORIGIN,
      allowedUid: TEST_ALLOWED_UID,
      analyzer: createNerAnalyzer({ pipeline: async () => [] }),
    });

    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(typeof res.body.timestamp).toBe('string');
  });

  it('fails closed on auth: 500 when unconfigured, 401 on missing/bad token, 403 on wrong UID', async () => {
    const analyzer = createNerAnalyzer({ pipeline: async () => [] });

    const unconfiguredApp = createNerWorkerApp({ analyzer });
    const unconfiguredRes = await request(unconfiguredApp)
      .post('/api/ner/analyze')
      .send({ text: 'Hello world' });
    expect(unconfiguredRes.status).toBe(500);
    expect(unconfiguredRes.body.code).toBe('AUTH_MISCONFIGURED');

    const protectedApp = createNerWorkerApp({
      allowedUid: TEST_ALLOWED_UID,
      analyzer,
      verifyIdToken: async (token) => {
        if (token === 'valid-owner') return { uid: TEST_ALLOWED_UID };
        if (token === 'valid-other') return { uid: 'other-uid' };
        throw new Error('Invalid token');
      },
    });

    const noHeader = await request(protectedApp)
      .post('/api/ner/analyze')
      .send({ text: 'Hello world' });
    expect(noHeader.status).toBe(401);

    const badToken = await request(protectedApp)
      .post('/api/ner/analyze')
      .set('Authorization', 'Bearer expired')
      .send({ text: 'Hello world' });
    expect(badToken.status).toBe(401);

    const wrongUid = await request(protectedApp)
      .post('/api/ner/analyze')
      .set('Authorization', 'Bearer valid-other')
      .send({ text: 'Hello world' });
    expect(wrongUid.status).toBe(403);
  });

  it('enforces rate limiting (429)', async () => {
    const app = createNerWorkerApp({
      allowedUid: TEST_ALLOWED_UID,
      verifyIdToken: async () => ({ uid: TEST_ALLOWED_UID }),
      analyzer: createNerAnalyzer({ pipeline: async () => [] }),
      rateLimit: { windowMs: 60_000, limit: 1 },
    });

    const first = await request(app)
      .post('/api/ner/analyze')
      .set('Authorization', 'Bearer ok')
      .send({ text: 'First call' });
    expect(first.status).toBe(200);

    const second = await request(app)
      .post('/api/ner/analyze')
      .set('Authorization', 'Bearer ok')
      .send({ text: 'Second call' });
    expect(second.status).toBe(429);
    expect(second.body.error).toBe('RATE_LIMIT_EXCEEDED');

    // Verify 429 triggers before JSON body parsing on malformed JSON
    const malformed = await request(app)
      .post('/api/ner/analyze')
      .set('Content-Type', 'application/json')
      .send('{invalid-json');
    expect(malformed.status).toBe(429);
    expect(malformed.body.error).toBe('RATE_LIMIT_EXCEEDED');
  });

  it('returns 400 for empty or oversized request payloads', async () => {
    const app = createNerWorkerApp({
      allowedUid: TEST_ALLOWED_UID,
      verifyIdToken: async () => ({ uid: TEST_ALLOWED_UID }),
      analyzer: createNerAnalyzer({ pipeline: async () => [] }),
    });

    const emptyRes = await request(app)
      .post('/api/ner/analyze')
      .set('Authorization', 'Bearer ok')
      .send({ text: '' });
    expect(emptyRes.status).toBe(400);
    expect(emptyRes.body.error).toBe('Validation failed');

    const oversizedRes = await request(app)
      .post('/api/ner/analyze')
      .set('Authorization', 'Bearer ok')
      .send({ text: 'a'.repeat(NER_WORKER_MAX_TEXT_LENGTH + 1) });
    expect(oversizedRes.status).toBe(400);
    expect(oversizedRes.body.error).toBe('Validation failed');
  });

  it('echoes allowed CORS origin without access-control-allow-credentials', async () => {
    const app = createNerWorkerApp({
      corsOrigin: TEST_ORIGIN,
      allowedUid: TEST_ALLOWED_UID,
      verifyIdToken: async () => ({ uid: TEST_ALLOWED_UID }),
      analyzer: createNerAnalyzer({ pipeline: async () => [] }),
    });

    const res = await request(app)
      .post('/api/ner/analyze')
      .set('Origin', TEST_ORIGIN)
      .set('Authorization', 'Bearer ok')
      .send({ text: 'CORS check' });

    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe(TEST_ORIGIN);
    expect(res.headers['access-control-allow-credentials']).toBeUndefined();
  });

  it('returns normalized entities on happy path and logs zero PII', async () => {
    const sensitiveInput = 'Meet Helena Richter in Bad Homburg regarding Helion Systems.';
    const infoSpy = vi.spyOn(logger, 'info');
    const warnSpy = vi.spyOn(logger, 'warn');
    const errorSpy = vi.spyOn(logger, 'error');
    const debugSpy = vi.spyOn(logger, 'debug');

    const analyzer = createNerAnalyzer({
      modelId: 'mock/ner-model',
      pipeline: async () => [
        { entity_group: 'PER', start: 5, end: 19, score: 0.98 },
        { entity_group: 'LOC', start: 23, end: 34, score: 0.95 },
        { entity_group: 'ORG', start: 45, end: 59, score: 0.92 },
      ],
    });

    const app = createNerWorkerApp({
      allowedUid: TEST_ALLOWED_UID,
      verifyIdToken: async () => ({ uid: TEST_ALLOWED_UID }),
      analyzer,
    });

    const res = await request(app)
      .post('/api/ner/analyze')
      .set('Authorization', 'Bearer ok')
      .send({ text: sensitiveInput });

    expect(res.status).toBe(200);
    expect(res.body.modelId).toBe('mock/ner-model');
    expect(typeof res.body.durationMs).toBe('number');
    expect(res.body.entities).toEqual([
      { type: 'PER', text: 'Helena Richter', start: 5, end: 19, score: 0.98 },
      { type: 'LOC', text: 'Bad Homburg', start: 23, end: 34, score: 0.95 },
      { type: 'ORG', text: 'Helion Systems', start: 45, end: 59, score: 0.92 },
    ]);

    expect(infoSpy).toHaveBeenCalledWith(
      'NerWorker',
      'NER analysis completed',
      expect.objectContaining({
        statusCode: 200,
        entityCount: 3,
        labelCounts: { PER: 1, LOC: 1, ORG: 1 },
        modelId: 'mock/ner-model',
      }),
    );

    const allLogOutput = JSON.stringify([
      ...infoSpy.mock.calls,
      ...warnSpy.mock.calls,
      ...errorSpy.mock.calls,
      ...debugSpy.mock.calls,
    ]);

    for (const forbidden of [
      sensitiveInput,
      'Helena Richter',
      'Bad Homburg',
      'Helion Systems',
      'Helena',
      'Richter',
    ]) {
      expect(allLogOutput).not.toContain(forbidden);
    }
  });

  it('returns 500 without leaking raw input text when the pipeline throws', async () => {
    const secretText = 'Confidential memo about Nadia Weber in Zurich.';
    const errorSpy = vi.spyOn(logger, 'error');

    const app = createNerWorkerApp({
      allowedUid: TEST_ALLOWED_UID,
      verifyIdToken: async () => ({ uid: TEST_ALLOWED_UID }),
      analyzer: createNerAnalyzer({
        pipeline: async () => {
          throw new Error('ONNX runtime failure');
        },
      }),
    });

    const res = await request(app)
      .post('/api/ner/analyze')
      .set('Authorization', 'Bearer ok')
      .send({ text: secretText });

    expect(res.status).toBe(500);
    expect(res.body.error).toBe('Internal server error');
    expect(JSON.stringify(res.body)).not.toContain('Nadia Weber');
    expect(JSON.stringify(res.body)).not.toContain('Zurich');
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain('Nadia Weber');
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain('Zurich');
  });

  it('uses default analyzer when options.analyzer is omitted', () => {
    const app = createNerWorkerApp({
      allowedUid: TEST_ALLOWED_UID,
      verifyIdToken: async () => ({ uid: TEST_ALLOWED_UID }),
    });
    expect(app).toBeDefined();
  });

  describe('POST /api/embed', () => {
    it('returns embeddings on happy path and logs zero PII or vectors', async () => {
      const sensitiveText = 'Private medical invoice for Helena Richter IBAN DE89370400440532013000';
      const infoSpy = vi.spyOn(logger, 'info');
      const warnSpy = vi.spyOn(logger, 'warn');
      const errorSpy = vi.spyOn(logger, 'error');
      const debugSpy = vi.spyOn(logger, 'debug');

      const pipelineSpy = vi.fn(async (texts: string[]) =>
        texts.map(() => [0.123456, -0.654321, 0.5]),
      );

      const app = createNerWorkerApp({
        allowedUid: TEST_ALLOWED_UID,
        verifyIdToken: async () => ({ uid: TEST_ALLOWED_UID }),
        analyzer: createNerAnalyzer({ pipeline: async () => [] }),
        embedder: createTextEmbedder({
          modelId: 'mock/e5-small',
          pipeline: pipelineSpy,
        }),
      });

      const res = await request(app)
        .post('/api/embed')
        .set('Authorization', 'Bearer ok')
        .send({ texts: [sensitiveText], mode: 'passage' });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        embeddings: [[0.123456, -0.654321, 0.5]],
        modelId: 'mock/e5-small',
        dimension: 3,
        durationMs: expect.any(Number),
      });
      expect(pipelineSpy).toHaveBeenCalledWith([`passage: ${sensitiveText}`], {
        pooling: 'mean',
        normalize: true,
      });

      expect(infoSpy).toHaveBeenCalledWith(
        'NerWorker',
        'Text embedding completed',
        expect.objectContaining({
          statusCode: 200,
          textCount: 1,
          mode: 'passage',
          dimension: 3,
          modelId: 'mock/e5-small',
        }),
      );

      const allLogOutput = JSON.stringify([
        ...infoSpy.mock.calls,
        ...warnSpy.mock.calls,
        ...errorSpy.mock.calls,
        ...debugSpy.mock.calls,
      ]);

      for (const forbidden of [
        sensitiveText,
        'Helena Richter',
        'DE89370400440532013000',
        '0.123456',
        '-0.654321',
      ]) {
        expect(allLogOutput).not.toContain(forbidden);
      }
    });

    it('fails closed on auth (401 missing/bad token, 403 wrong UID)', async () => {
      const app = createNerWorkerApp({
        allowedUid: TEST_ALLOWED_UID,
        analyzer: createNerAnalyzer({ pipeline: async () => [] }),
        embedder: createTextEmbedder({ pipeline: async () => [[0.1, 0.2]] }),
        verifyIdToken: async (token) => {
          if (token === 'valid-owner') return { uid: TEST_ALLOWED_UID };
          if (token === 'valid-other') return { uid: 'other-uid' };
          throw new Error('Invalid token');
        },
      });

      const noHeader = await request(app)
        .post('/api/embed')
        .send({ texts: ['hello'], mode: 'query' });
      expect(noHeader.status).toBe(401);

      const badToken = await request(app)
        .post('/api/embed')
        .set('Authorization', 'Bearer expired')
        .send({ texts: ['hello'], mode: 'query' });
      expect(badToken.status).toBe(401);

      const wrongUid = await request(app)
        .post('/api/embed')
        .set('Authorization', 'Bearer valid-other')
        .send({ texts: ['hello'], mode: 'query' });
      expect(wrongUid.status).toBe(403);
    });

    it('enforces rate limiting before auth and JSON body parsing', async () => {
      const app = createNerWorkerApp({
        allowedUid: TEST_ALLOWED_UID,
        verifyIdToken: async () => ({ uid: TEST_ALLOWED_UID }),
        analyzer: createNerAnalyzer({ pipeline: async () => [] }),
        embedder: createTextEmbedder({ pipeline: async () => [[0.1, 0.2]] }),
        rateLimit: { windowMs: 60_000, limit: 1 },
      });

      const first = await request(app)
        .post('/api/embed')
        .set('Authorization', 'Bearer ok')
        .send({ texts: ['first'], mode: 'query' });
      expect(first.status).toBe(200);

      const malformed = await request(app)
        .post('/api/embed')
        .set('Content-Type', 'application/json')
        .send('{invalid-json');
      expect(malformed.status).toBe(429);
      expect(malformed.body.error).toBe('RATE_LIMIT_EXCEEDED');
    });

    it('returns 400 on invalid batch size, empty string, oversized text, or invalid mode', async () => {
      const app = createNerWorkerApp({
        allowedUid: TEST_ALLOWED_UID,
        verifyIdToken: async () => ({ uid: TEST_ALLOWED_UID }),
        analyzer: createNerAnalyzer({ pipeline: async () => [] }),
        embedder: createTextEmbedder({ pipeline: async () => [[0.1, 0.2]] }),
      });

      const emptyBatch = await request(app)
        .post('/api/embed')
        .set('Authorization', 'Bearer ok')
        .send({ texts: [], mode: 'query' });
      expect(emptyBatch.status).toBe(400);

      const tooMany = await request(app)
        .post('/api/embed')
        .set('Authorization', 'Bearer ok')
        .send({
          texts: Array.from({ length: EMBED_MAX_TEXTS_PER_BATCH + 1 }, (_, i) => `t${i}`),
          mode: 'passage',
        });
      expect(tooMany.status).toBe(400);

      const tooLong = await request(app)
        .post('/api/embed')
        .set('Authorization', 'Bearer ok')
        .send({ texts: ['a'.repeat(EMBED_MAX_TEXT_LENGTH + 1)], mode: 'query' });
      expect(tooLong.status).toBe(400);

      const badMode = await request(app)
        .post('/api/embed')
        .set('Authorization', 'Bearer ok')
        .send({ texts: ['valid'], mode: 'unknown' });
      expect(badMode.status).toBe(400);
    });
  });
});

describe('createDefaultNerPipeline & createNerAnalyzer', () => {
  const originalModelId = process.env.NER_MODEL_ID;
  const originalCacheDir = process.env.NER_CACHE_DIR;
  const originalAllowRemote = process.env.NER_ALLOW_REMOTE_MODELS;
  const originalThreshold = process.env.NER_CONFIDENCE_THRESHOLD;

  beforeEach(() => {
    delete process.env.NER_MODEL_ID;
    delete process.env.NER_CACHE_DIR;
    delete process.env.NER_ALLOW_REMOTE_MODELS;
    delete process.env.NER_CONFIDENCE_THRESHOLD;
    mockCreateGlinerRunner.mockClear();
    mockGlinerRun.mockClear();
  });

  afterEach(() => {
    if (originalModelId === undefined) delete process.env.NER_MODEL_ID;
    else process.env.NER_MODEL_ID = originalModelId;
    if (originalCacheDir === undefined) delete process.env.NER_CACHE_DIR;
    else process.env.NER_CACHE_DIR = originalCacheDir;
    if (originalAllowRemote === undefined) delete process.env.NER_ALLOW_REMOTE_MODELS;
    else process.env.NER_ALLOW_REMOTE_MODELS = originalAllowRemote;
    if (originalThreshold === undefined) delete process.env.NER_CONFIDENCE_THRESHOLD;
    else process.env.NER_CONFIDENCE_THRESHOLD = originalThreshold;
  });

  it('lazy-loads glinerRunner, configures cacheDir/allowRemoteModels/threshold, and caches promise', async () => {
    const runner = createDefaultNerPipeline({
      modelId: 'custom/gliner-model',
      cacheDir: '/tmp/ner-cache',
      allowRemoteModels: true,
      confidenceThreshold: 0.55,
    });

    const first = await runner('Bonn is nice');
    const second = await runner('Bonn again');

    expect(first).toEqual([{ spanText: 'Bonn', label: 'city', start: 0, end: 4, score: 0.96 }]);
    expect(second).toEqual([{ spanText: 'Bonn', label: 'city', start: 0, end: 4, score: 0.96 }]);
    expect(mockCreateGlinerRunner).toHaveBeenCalledTimes(1);
    expect(mockCreateGlinerRunner).toHaveBeenCalledWith(
      expect.objectContaining({
        modelId: 'custom/gliner-model',
        cacheDir: '/tmp/ner-cache',
        allowRemoteModels: true,
        threshold: 0.55,
      }),
    );
    expect(mockGlinerRun).toHaveBeenCalledWith(
      'Bonn is nice',
      expect.objectContaining({ threshold: 0.55 }),
    );
  });

  it('resolves env defaults when options are omitted', async () => {
    process.env.NER_ALLOW_REMOTE_MODELS = 'true';
    process.env.NER_CONFIDENCE_THRESHOLD = '0.6';
    const runner = createDefaultNerPipeline({});

    await runner('Bonn');
    expect(mockCreateGlinerRunner).toHaveBeenCalledWith(
      expect.objectContaining({
        modelId: DEFAULT_NER_MODEL_ID,
        cacheDir: undefined,
        allowRemoteModels: true,
        threshold: 0.6,
      }),
    );
  });

  it('supports injectable pipelineFactory and default analyzer creation', async () => {
    const factory = vi.fn(() => async () => [
      { spanText: 'Bonn', label: 'city', start: 0, end: 4, score: 0.9 },
    ]);
    const analyzer = createNerAnalyzer({ pipelineFactory: factory });
    expect(factory).toHaveBeenCalledWith({
      modelId: DEFAULT_NER_MODEL_ID,
      cacheDir: undefined,
      allowRemoteModels: false,
      confidenceThreshold: 0.4,
    });
    const res = await analyzer.analyze('Bonn');
    expect(res.entities).toEqual([{ type: 'LOC', text: 'Bonn', start: 0, end: 4, score: 0.9 }]);

    const defaultAnalyzer = createNerAnalyzer();
    expect(defaultAnalyzer.modelId).toBe(DEFAULT_NER_MODEL_ID);
  });
});

describe('worker/index entrypoint', () => {
  const originalNodeEnv = process.env.NODE_ENV;
  const originalKService = process.env.K_SERVICE;
  const originalCorsOrigin = process.env.CORS_ORIGIN;
  const originalAllowedUid = process.env.ALLOWED_USER_UID;

  beforeEach(() => {
    process.env.NODE_ENV = 'test';
    delete process.env.K_SERVICE;
    delete process.env.CORS_ORIGIN;
    delete process.env.ALLOWED_USER_UID;
    vi.resetModules();
  });

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;
    if (originalKService === undefined) delete process.env.K_SERVICE;
    else process.env.K_SERVICE = originalKService;
    if (originalCorsOrigin === undefined) delete process.env.CORS_ORIGIN;
    else process.env.CORS_ORIGIN = originalCorsOrigin;
    if (originalAllowedUid === undefined) delete process.env.ALLOWED_USER_UID;
    else process.env.ALLOWED_USER_UID = originalAllowedUid;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('enforces production guards in startWorkerServer', async () => {
    const mod = await import('../../src/worker/index.js');
    process.env.NODE_ENV = 'production';

    await expect(mod.startWorkerServer()).rejects.toThrow(/ALLOWED_USER_UID must be set/);

    process.env.ALLOWED_USER_UID = TEST_ALLOWED_UID;
    await expect(mod.startWorkerServer()).rejects.toThrow(/CORS_ORIGIN must be set/);

    process.env.CORS_ORIGIN = '*';
    await expect(mod.startWorkerServer()).rejects.toThrow(/wildcard \*/);
  });

  it('starts server, handles idempotent shutdown, close success, and close error', async () => {
    const { logger: freshLogger } = await import('../../src/utils/logger.js');
    const infoSpy = vi.spyOn(freshLogger, 'info');
    const errorSpy = vi.spyOn(freshLogger, 'error');
    const mod = await import('../../src/worker/index.js');

    let closeImpl: (cb?: (err?: Error) => void) => void = (cb) => cb?.();
    const fakeServer = {
      close: vi.fn((cb?: (err?: Error) => void) => closeImpl(cb)),
    };
    const fakeApp = {
      listen: vi.fn((_port: number, _host: string, cb: () => void) => {
        cb();
        return fakeServer;
      }),
    } as unknown as Express;

    await mod.startWorkerServer(fakeApp);
    expect(fakeApp.listen).toHaveBeenCalledWith(mod.WORKER_PORT, '0.0.0.0', expect.any(Function));
    expect(infoSpy).toHaveBeenCalledWith(
      'NerWorker',
      'OSCAR Tier-2 NER worker started',
      expect.objectContaining({ port: mod.WORKER_PORT }),
    );

    vi.useFakeTimers();
    mod.handleWorkerShutdown('SIGTERM');
    mod.handleWorkerShutdown('SIGINT'); // idempotent second call
    expect(fakeServer.close).toHaveBeenCalledTimes(1);
    expect(infoSpy).toHaveBeenCalledWith('NerWorker', 'Worker shutdown completed', {
      signal: 'SIGTERM',
    });

    vi.advanceTimersByTime(10_000);
    expect(errorSpy).toHaveBeenCalledWith('NerWorker', 'Forced worker shutdown timeout exceeded', {
      signal: 'SIGTERM',
    });

    // Separate module instance for close error branch
    vi.resetModules();
    const { logger: freshLoggerErr } = await import('../../src/utils/logger.js');
    const errorSpyErr = vi.spyOn(freshLoggerErr, 'error');
    const modErr = await import('../../src/worker/index.js');
    closeImpl = (cb) => cb?.(new Error('close failure'));
    await modErr.startWorkerServer(fakeApp);
    modErr.handleWorkerShutdown('SIGTERM');
    expect(errorSpyErr).toHaveBeenCalledWith(
      'NerWorker',
      'Error during worker shutdown',
      expect.objectContaining({ signal: 'SIGTERM', message: 'close failure' }),
    );
  });

  it('handles shutdown with no active server', async () => {
    const { logger: freshLogger } = await import('../../src/utils/logger.js');
    const infoSpy = vi.spyOn(freshLogger, 'info');
    const mod = await import('../../src/worker/index.js');
    mod.handleWorkerShutdown('SIGINT');
    expect(infoSpy).toHaveBeenCalledWith('NerWorker', 'Shutdown signal received', {
      signal: 'SIGINT',
    });
  });

  it('calls process.exit during shutdown outside test mode', async () => {
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
    const modNoServer = await import('../../src/worker/index.js');
    process.env.NODE_ENV = 'development';
    modNoServer.handleWorkerShutdown('SIGINT');
    expect(exitSpy).toHaveBeenCalledWith(0);

    vi.resetModules();
    const modClose = await import('../../src/worker/index.js');
    vi.useFakeTimers();
    const fakeOkServer = {
      close: vi.fn((cb?: (err?: Error) => void) => cb?.()),
    };
    const fakeOkApp = {
      listen: vi.fn((_port: number, _host: string, cb: () => void) => {
        cb();
        return fakeOkServer;
      }),
    } as unknown as Express;
    await modClose.startWorkerServer(fakeOkApp);
    modClose.handleWorkerShutdown('SIGTERM');
    expect(exitSpy).toHaveBeenCalledWith(0);
    vi.advanceTimersByTime(10_000);
    expect(exitSpy).toHaveBeenCalledWith(1);

    vi.resetModules();
    const modErr = await import('../../src/worker/index.js');
    const fakeErrServer = {
      close: vi.fn((cb?: (err?: Error) => void) => cb?.(new Error('boom'))),
    };
    const fakeErrApp = {
      listen: vi.fn((_port: number, _host: string, cb: () => void) => {
        cb();
        return fakeErrServer;
      }),
    } as unknown as Express;
    await modErr.startWorkerServer(fakeErrApp);
    modErr.handleWorkerShutdown('SIGTERM');
    expect(exitSpy).toHaveBeenCalledWith(1);
  });

  it('logs and exits on unhandledRejection and uncaughtException', async () => {
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
    const { logger: freshLogger } = await import('../../src/utils/logger.js');
    const errorSpy = vi.spyOn(freshLogger, 'error');
    const mod = await import('../../src/worker/index.js');

    mod.handleWorkerUnhandledRejection(new Error('boom'));
    mod.handleWorkerUnhandledRejection('non-error');
    mod.handleWorkerUncaughtException(new Error('fatal'));

    expect(errorSpy).toHaveBeenCalledTimes(3);
    expect(exitSpy).toHaveBeenCalledTimes(3);
    expect(exitSpy).toHaveBeenCalledWith(1);
  });
});
