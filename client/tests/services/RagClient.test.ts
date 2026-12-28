import { describe, it, expect, vi, beforeEach } from 'vitest';
import { HEADER_ENCRYPTION_KEY } from '@oscar/shared';
import { RagClientError, analyzeVisionPage, askGroundedRag } from '../../src/services/RagClient';
import { logger } from '../../src/utils/logger';

const VALID_RAG_REQUEST = {
  question: 'What is the retention window?',
  chunks: [
    {
      chunkId: 'doc_1234567890abcdef:pg1:p0',
      documentTitle: 'Policy Doc',
      pageNumber: 1,
      paragraphIndex: 0,
      text: 'Records are retained for 90 days before erasure.',
    },
  ],
};

const VALID_RAG_RESPONSE = {
  answer: 'Records are retained for 90 days before erasure.',
  grounded: true,
  refused: false,
  citations: [
    {
      chunkId: 'doc_1234567890abcdef:pg1:p0',
      documentTitle: 'Policy Doc',
      pageNumber: 1,
      paragraphIndex: 0,
      quote: 'retained for 90 days',
    },
  ],
  modelId: 'gemini-2.5-flash',
  durationMs: 142,
  provenance: 'GEMINI_FLASH' as const,
};

const VALID_VISION_REQUEST = {
  documentTitle: 'Site Map',
  pageNumber: 2,
  imageMimeType: 'image/png' as const,
  imageBase64: 'AAAA',
  question: 'Describe the legend',
  consentConfirmed: true as const,
};

const VALID_VISION_RESPONSE = {
  extractedText: 'Legend: North Wing',
  answer: 'The legend marks the North Wing.',
  documentTitle: 'Site Map',
  pageNumber: 2,
  modelId: 'gemini-2.5-flash',
  durationMs: 310,
};

describe('RagClient', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('askGroundedRag', () => {
    it('attaches Bearer token, NEVER attaches X-Oscar-Encryption-Key, and logs zero PII', async () => {
      const logSpy = vi.spyOn(logger, 'info').mockImplementation(() => undefined);
      const fetchMock = vi.fn().mockResolvedValue(
        new Response(JSON.stringify(VALID_RAG_RESPONSE), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );

      const res = await askGroundedRag(VALID_RAG_REQUEST, {
        baseUrl: 'http://localhost:4000/',
        fetchFn: fetchMock as unknown as typeof fetch,
        getIdToken: async () => 'jwt-token-xyz',
      });

      expect(res).toEqual(VALID_RAG_RESPONSE);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe('http://localhost:4000/api/rag/ask');
      expect(init.method).toBe('POST');

      const headers = init.headers as Record<string, string>;
      expect(headers['Content-Type']).toBe('application/json');
      expect(headers['Authorization']).toBe('Bearer jwt-token-xyz');
      expect(headers[HEADER_ENCRYPTION_KEY]).toBeUndefined();
      expect(Object.keys(headers).some((k) => k.toLowerCase().includes('encryption-key'))).toBe(
        false,
      );

      const allLogs = logSpy.mock.calls.flat().join(' ');
      expect(allLogs).not.toContain(VALID_RAG_REQUEST.question);
      expect(allLogs).not.toContain(VALID_RAG_REQUEST.chunks[0].text);
      expect(allLogs).not.toContain(VALID_RAG_RESPONSE.answer);
      expect(allLogs).not.toContain(VALID_RAG_RESPONSE.citations[0].quote);
    });

    it('rejects invalid request payload via Zod before network call', async () => {
      const fetchMock = vi.fn();
      await expect(
        askGroundedRag(
          { question: '', chunks: [] },
          { fetchFn: fetchMock as unknown as typeof fetch },
        ),
      ).rejects.toThrow();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('rejects invalid response payload via Zod', async () => {
      const fetchMock = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ answer: 'missing required fields' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );

      await expect(
        askGroundedRag(VALID_RAG_REQUEST, {
          baseUrl: '',
          fetchFn: fetchMock as unknown as typeof fetch,
          getIdToken: async () => null,
        }),
      ).rejects.toThrow();
    });

    it('preserves 503 AI_UNAVAILABLE JSON error details', async () => {
      const fetchMock = vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            error: 'Service Unavailable',
            message: 'Gemini API key is not configured',
            code: 'AI_UNAVAILABLE',
          }),
          { status: 503, headers: { 'Content-Type': 'application/json' } },
        ),
      );

      await expect(
        askGroundedRag(VALID_RAG_REQUEST, {
          baseUrl: 'http://localhost:3000',
          fetchFn: fetchMock as unknown as typeof fetch,
          getIdToken: async () => {
            throw new Error('token fetch failed');
          },
        }),
      ).rejects.toMatchObject({
        name: 'RagClientError',
        status: 503,
        code: 'AI_UNAVAILABLE',
        message: 'Gemini API key is not configured',
      });
    });

    it('handles non-JSON error responses cleanly', async () => {
      const fetchMock = vi.fn().mockResolvedValue(new Response('Bad Gateway', { status: 502 }));

      try {
        await askGroundedRag(VALID_RAG_REQUEST, {
          fetchFn: fetchMock as unknown as typeof fetch,
          getIdToken: async () => null,
        });
        expect.fail('Should have thrown');
      } catch (err) {
        expect(err).toBeInstanceOf(RagClientError);
        expect((err as RagClientError).status).toBe(502);
        expect((err as RagClientError).message).toBe('Request failed with status code 502');
      }
    });

    it('wraps network failures in RagClientError with status 0', async () => {
      const fetchMock = vi.fn().mockRejectedValue(new Error('ECONNREFUSED'));

      await expect(
        askGroundedRag(VALID_RAG_REQUEST, {
          fetchFn: fetchMock as unknown as typeof fetch,
          getIdToken: async () => null,
        }),
      ).rejects.toMatchObject({
        name: 'RagClientError',
        status: 0,
        message: 'ECONNREFUSED',
      });
    });

    it('supports caller AbortSignal composition and non-Error rejections', async () => {
      const controller = new AbortController();
      const fetchMock = vi.fn().mockRejectedValue('socket closed');

      await expect(
        askGroundedRag(VALID_RAG_REQUEST, {
          signal: controller.signal,
          fetchFn: fetchMock as unknown as typeof fetch,
          getIdToken: async () => null,
        }),
      ).rejects.toMatchObject({
        name: 'RagClientError',
        status: 0,
        message: 'Network failure while calling RAG endpoint',
      });
    });

    it('falls back to global fetch, empty JSON error message, and default baseUrl when options omitted', async () => {
      const originalFetch = window.fetch;
      const fetchMock = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({}), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
      window.fetch = fetchMock as unknown as typeof fetch;

      try {
        await expect(askGroundedRag(VALID_RAG_REQUEST)).rejects.toMatchObject({
          name: 'RagClientError',
          status: 500,
          code: undefined,
          message: 'Request failed with status code 500',
        });
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(fetchMock.mock.calls[0][0]).toBe('/api/rag/ask');
      } finally {
        window.fetch = originalFetch;
      }
    });

    it('handles AbortSignal when AbortSignal.any is unavailable', async () => {
      const originalAny = AbortSignal.any;
      Object.defineProperty(AbortSignal, 'any', { value: undefined, configurable: true });
      const controller = new AbortController();
      const fetchMock = vi.fn().mockResolvedValue(
        new Response(JSON.stringify(VALID_RAG_RESPONSE), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );

      try {
        const res = await askGroundedRag(VALID_RAG_REQUEST, {
          signal: controller.signal,
          fetchFn: fetchMock as unknown as typeof fetch,
          getIdToken: async () => null,
        });
        expect(res.grounded).toBe(true);
        expect(fetchMock.mock.calls[0][1].signal).toBe(controller.signal);
      } finally {
        Object.defineProperty(AbortSignal, 'any', { value: originalAny, configurable: true });
      }
    });
  });

  describe('analyzeVisionPage', () => {
    it('attaches Bearer token, NEVER attaches X-Oscar-Encryption-Key, and validates response', async () => {
      const logSpy = vi.spyOn(logger, 'info').mockImplementation(() => undefined);
      const fetchMock = vi.fn().mockResolvedValue(
        new Response(JSON.stringify(VALID_VISION_RESPONSE), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );

      const res = await analyzeVisionPage(VALID_VISION_REQUEST, {
        baseUrl: 'http://localhost:3000',
        fetchFn: fetchMock as unknown as typeof fetch,
        getIdToken: async () => 'vision-jwt',
      });

      expect(res).toEqual(VALID_VISION_RESPONSE);
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe('http://localhost:3000/api/rag/vision-page');
      const headers = init.headers as Record<string, string>;
      expect(headers['Authorization']).toBe('Bearer vision-jwt');
      expect(headers[HEADER_ENCRYPTION_KEY]).toBeUndefined();

      const allLogs = logSpy.mock.calls.flat().join(' ');
      expect(allLogs).not.toContain(VALID_VISION_REQUEST.question);
      expect(allLogs).not.toContain(VALID_VISION_RESPONSE.extractedText);
    });

    it('rejects consentConfirmed: false before calling fetch', async () => {
      const fetchMock = vi.fn();
      await expect(
        analyzeVisionPage(
          {
            ...VALID_VISION_REQUEST,
            consentConfirmed: false as unknown as true,
          },
          { fetchFn: fetchMock as unknown as typeof fetch },
        ),
      ).rejects.toThrow();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('preserves 503 error and handles network error', async () => {
      const fetch503 = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: 'Vision unavailable', code: 'AI_UNAVAILABLE' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        }),
      );

      await expect(
        analyzeVisionPage(VALID_VISION_REQUEST, {
          fetchFn: fetch503 as unknown as typeof fetch,
          getIdToken: async () => null,
        }),
      ).rejects.toMatchObject({
        status: 503,
        code: 'AI_UNAVAILABLE',
        message: 'Vision unavailable',
      });

      const fetchErr = vi.fn().mockRejectedValue(new Error('timeout'));
      await expect(
        analyzeVisionPage(VALID_VISION_REQUEST, {
          fetchFn: fetchErr as unknown as typeof fetch,
          getIdToken: async () => null,
        }),
      ).rejects.toMatchObject({
        status: 0,
        message: 'timeout',
      });
    });

    it('handles non-Error network failure on Vision endpoint', async () => {
      const fetchErr = vi.fn().mockRejectedValue('raw failure');
      await expect(
        analyzeVisionPage(VALID_VISION_REQUEST, {
          fetchFn: fetchErr as unknown as typeof fetch,
          getIdToken: async () => null,
        }),
      ).rejects.toMatchObject({
        status: 0,
        message: 'Network failure while calling Vision endpoint',
      });
    });
  });
});
