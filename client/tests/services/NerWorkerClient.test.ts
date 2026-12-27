import { describe, it, expect, afterEach, vi } from 'vitest';
import {
  analyzeWithTier2Ner,
  getNerWorkerUrl,
  isNerWorkerConfigured,
  NerWorkerError,
} from '../../src/services/NerWorkerClient';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('NerWorkerClient', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('reports configured state and normalizes trailing slashes from VITE_NER_WORKER_URL', () => {
    vi.stubEnv('VITE_NER_WORKER_URL', '');
    expect(isNerWorkerConfigured()).toBe(false);
    expect(getNerWorkerUrl()).toBe('');

    vi.stubEnv('VITE_NER_WORKER_URL', '   ');
    expect(isNerWorkerConfigured()).toBe(false);
    expect(getNerWorkerUrl()).toBe('');

    vi.stubEnv('VITE_NER_WORKER_URL', '  https://ner-worker.example.com///  ');
    expect(isNerWorkerConfigured()).toBe(true);
    expect(getNerWorkerUrl()).toBe('https://ner-worker.example.com');
  });

  it('throws NerWorkerError(status=0) when worker URL is not configured and makes no fetch call', async () => {
    vi.stubEnv('VITE_NER_WORKER_URL', '');
    const fetchFn = vi.fn<typeof fetch>();

    await expect(
      analyzeWithTier2Ner('Alice visited Berlin', {
        fetchFn,
        getIdToken: async () => null,
      }),
    ).rejects.toMatchObject({
      name: 'NerWorkerError',
      message: 'Tier-2 NER worker URL is not configured',
      status: 0,
    });

    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('sends POST /api/ner/analyze with Authorization Bearer token and NEVER attaches X-Oscar-Encryption-Key', async () => {
    const validResponse = {
      entities: [
        { type: 'PER', text: 'alice', start: 0, end: 5, score: 0.96 },
        { type: 'LOC', text: 'berlin', start: 14, end: 20, score: 0.91 },
      ],
      modelId: 'Xenova/bert-base-multilingual-cased-ner-hrl',
      durationMs: 142.5,
    };

    const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(validResponse, 200));

    const result = await analyzeWithTier2Ner('alice visited berlin', {
      baseUrl: 'https://ner-worker.example.com/',
      fetchFn,
      getIdToken: async () => '  firebase-id-token-123  ',
    });

    expect(result).toEqual(validResponse);
    expect(fetchFn).toHaveBeenCalledTimes(1);

    const [url, init] = fetchFn.mock.calls[0];
    expect(url).toBe('https://ner-worker.example.com/api/ner/analyze');
    expect(init?.method).toBe('POST');
    expect(init?.body).toBe(JSON.stringify({ text: 'alice visited berlin' }));

    const headers = init?.headers as Record<string, string>;
    expect(headers['Content-Type']).toBe('application/json');
    expect(headers.Authorization).toBe('Bearer firebase-id-token-123');
    expect(headers['X-Oscar-Encryption-Key']).toBeUndefined();
    expect(headers['x-oscar-encryption-key']).toBeUndefined();
  });

  it('omits Authorization header when getIdToken returns null or whitespace', async () => {
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({
        entities: [],
        modelId: 'test-model',
        durationMs: 10,
      }),
    );

    await analyzeWithTier2Ner('Hello world', {
      baseUrl: 'https://ner-worker.example.com',
      fetchFn,
      getIdToken: async () => '   ',
    });

    const headers = fetchFn.mock.calls[0][1]?.headers as Record<string, string>;
    expect(headers.Authorization).toBeUndefined();
    expect(headers['X-Oscar-Encryption-Key']).toBeUndefined();
  });

  it('validates request payload via NerWorkerRequestSchema before fetching', async () => {
    const fetchFn = vi.fn<typeof fetch>();

    await expect(
      analyzeWithTier2Ner('', {
        baseUrl: 'https://ner-worker.example.com',
        fetchFn,
        getIdToken: async () => null,
      }),
    ).rejects.toThrow();

    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('validates response payload via NerWorkerResponseSchema', async () => {
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({
        entities: [{ type: 'INVALID', text: 'x', start: 0, end: 1, score: 0.9 }],
        modelId: 'test-model',
        durationMs: 10,
      }),
    );

    await expect(
      analyzeWithTier2Ner('Sample text', {
        baseUrl: 'https://ner-worker.example.com',
        fetchFn,
        getIdToken: async () => null,
      }),
    ).rejects.toThrow();
  });

  it('parses JSON error messages ({ error }, { message }) and falls back cleanly on non-JSON errors', async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ error: 'Worker overloaded' }, 503))
      .mockResolvedValueOnce(jsonResponse({ message: 'Unauthorized request' }, 401))
      .mockResolvedValueOnce(new Response('Internal error', { status: 500 }));

    await expect(
      analyzeWithTier2Ner('text', {
        baseUrl: 'https://ner-worker.example.com',
        fetchFn,
        getIdToken: async () => null,
      }),
    ).rejects.toThrowError(new NerWorkerError('Worker overloaded', 503));

    await expect(
      analyzeWithTier2Ner('text', {
        baseUrl: 'https://ner-worker.example.com',
        fetchFn,
        getIdToken: async () => null,
      }),
    ).rejects.toMatchObject({
      name: 'NerWorkerError',
      message: 'Unauthorized request',
      status: 401,
    });

    await expect(
      analyzeWithTier2Ner('text', {
        baseUrl: 'https://ner-worker.example.com',
        fetchFn,
        getIdToken: async () => null,
      }),
    ).rejects.toMatchObject({
      name: 'NerWorkerError',
      message: 'Tier-2 NER request failed (HTTP 500)',
      status: 500,
    });
  });

  it('propagates network failures and supports caller AbortSignal', async () => {
    const fetchFn = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('Failed to fetch'));

    await expect(
      analyzeWithTier2Ner('text', {
        baseUrl: 'https://ner-worker.example.com',
        fetchFn,
        getIdToken: async () => null,
      }),
    ).rejects.toThrow('Failed to fetch');

    const controller = new AbortController();
    controller.abort();
    const abortAwareFetch = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => {
      if (init?.signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      return jsonResponse({ entities: [], modelId: 'm', durationMs: 1 });
    });

    await expect(
      analyzeWithTier2Ner('text', {
        baseUrl: 'https://ner-worker.example.com',
        fetchFn: abortAwareFetch,
        getIdToken: async () => null,
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('aborts request when timeoutMs elapses', async () => {
    vi.useFakeTimers();
    try {
      const fetchFn = vi.fn<typeof fetch>().mockImplementation(
        (_url, init) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              reject(init.signal?.reason ?? new DOMException('Timed out', 'TimeoutError'));
            });
          }),
      );

      const promise = analyzeWithTier2Ner('text', {
        baseUrl: 'https://ner-worker.example.com',
        fetchFn,
        getIdToken: async () => null,
        timeoutMs: 25,
      });

      const assertion = expect(promise).rejects.toMatchObject({ name: 'TimeoutError' });
      await vi.advanceTimersByTimeAsync(30);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });

  it('falls back cleanly when AbortSignal.any is unavailable (pre-aborted, caller abort, timeout)', async () => {
    const originalAny = AbortSignal.any;
    Object.defineProperty(AbortSignal, 'any', { value: undefined, configurable: true });
    try {
      // Case 1: pre-aborted caller signal
      const preAborted = new AbortController();
      preAborted.abort(new DOMException('Already aborted', 'AbortError'));
      const fetchPreAborted = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => {
        expect(init?.signal?.aborted).toBe(true);
        throw init?.signal?.reason;
      });
      await expect(
        analyzeWithTier2Ner('text', {
          baseUrl: 'https://ner-worker.example.com',
          fetchFn: fetchPreAborted,
          getIdToken: async () => null,
          signal: preAborted.signal,
        }),
      ).rejects.toMatchObject({ name: 'AbortError' });

      // Case 2: active caller signal aborts mid-flight
      const liveController = new AbortController();
      const fetchLive = vi.fn<typeof fetch>().mockImplementation(
        (_url, init) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              reject(init.signal?.reason);
            });
            queueMicrotask(() => {
              liveController.abort(new DOMException('Cancelled by user', 'AbortError'));
            });
          }),
      );
      await expect(
        analyzeWithTier2Ner('text', {
          baseUrl: 'https://ner-worker.example.com',
          fetchFn: fetchLive,
          getIdToken: async () => null,
          signal: liveController.signal,
        }),
      ).rejects.toMatchObject({ name: 'AbortError' });

      // Case 3: timeout aborts combined fallback signal
      vi.useFakeTimers();
      try {
        const timeoutController = new AbortController();
        const fetchTimeout = vi.fn<typeof fetch>().mockImplementation(
          (_url, init) =>
            new Promise<Response>((_resolve, reject) => {
              init?.signal?.addEventListener('abort', () => {
                reject(init.signal?.reason);
              });
            }),
        );
        const timeoutPromise = analyzeWithTier2Ner('text', {
          baseUrl: 'https://ner-worker.example.com',
          fetchFn: fetchTimeout,
          getIdToken: async () => null,
          signal: timeoutController.signal,
          timeoutMs: 25,
        });
        const timeoutAssertion = expect(timeoutPromise).rejects.toMatchObject({
          name: 'TimeoutError',
        });
        await vi.advanceTimersByTimeAsync(30);
        await timeoutAssertion;
      } finally {
        vi.useRealTimers();
      }
    } finally {
      Object.defineProperty(AbortSignal, 'any', { value: originalAny, configurable: true });
    }
  });

  it('falls back to HTTP status message when JSON error body lacks error and message fields', async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ code: 'UNKNOWN' }, 422))
      .mockResolvedValueOnce(jsonResponse(null, 502));

    await expect(
      analyzeWithTier2Ner('text', {
        baseUrl: 'https://ner-worker.example.com',
        fetchFn,
        getIdToken: async () => null,
      }),
    ).rejects.toMatchObject({
      name: 'NerWorkerError',
      message: 'Tier-2 NER request failed (HTTP 422)',
      status: 422,
    });

    await expect(
      analyzeWithTier2Ner('text', {
        baseUrl: 'https://ner-worker.example.com',
        fetchFn,
        getIdToken: async () => null,
      }),
    ).rejects.toMatchObject({
      name: 'NerWorkerError',
      message: 'Tier-2 NER request failed (HTTP 502)',
      status: 502,
    });
  });
});
