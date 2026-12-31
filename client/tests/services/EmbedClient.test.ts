import { describe, it, expect, vi, afterEach } from 'vitest';
import { EMBED_MAX_TEXTS_PER_BATCH, EMBED_MAX_TEXT_LENGTH } from '@oscar/shared';
import { EmbedWorkerError, embedTexts, embedTextsInBatches } from '../../src/services/EmbedClient';

describe('EmbedClient', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it('posts validated payload with Bearer ID token ONLY and NEVER attaches X-Oscar-Encryption-Key', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          embeddings: [
            [0.1, 0.2, 0.3],
            [0.4, 0.5, 0.6],
          ],
          modelId: 'Xenova/multilingual-e5-small',
          dimension: 3,
          durationMs: 42,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const result = await embedTexts(['hello', 'world'], 'passage', {
      baseUrl: 'https://worker.example.com///',
      fetchFn: fetchMock,
      getIdToken: async () => '  firebase-jwt-token  ',
    });

    expect(result).toEqual({
      embeddings: [
        [0.1, 0.2, 0.3],
        [0.4, 0.5, 0.6],
      ],
      modelId: 'Xenova/multilingual-e5-small',
      dimension: 3,
      durationMs: 42,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://worker.example.com/api/embed');
    expect(init.method).toBe('POST');

    const headers = init.headers as Record<string, string>;
    expect(headers['Content-Type']).toBe('application/json');
    expect(headers.Authorization).toBe('Bearer firebase-jwt-token');
    expect(headers['X-Oscar-Encryption-Key']).toBeUndefined();
    expect(headers['x-oscar-encryption-key']).toBeUndefined();

    expect(JSON.parse(String(init.body))).toEqual({
      texts: ['hello', 'world'],
      mode: 'passage',
    });
  });

  it('throws EmbedWorkerError(0) when worker URL is not configured', async () => {
    vi.stubEnv('VITE_NER_WORKER_URL', '');
    await expect(
      embedTexts(['query'], 'query', {
        getIdToken: async () => null,
      }),
    ).rejects.toMatchObject({
      name: 'EmbedWorkerError',
      status: 0,
    });
  });

  it('parses JSON error bodies and falls back to generic status message for non-JSON errors', async () => {
    const jsonErrFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: 'Rate limit exceeded' }), {
        status: 429,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    await expect(
      embedTexts(['a'], 'query', {
        baseUrl: 'https://worker.example.com',
        fetchFn: jsonErrFetch,
        getIdToken: async () => 'tok',
      }),
    ).rejects.toThrow('Rate limit exceeded');

    const msgErrFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ message: 'Worker busy' }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    await expect(
      embedTexts(['a'], 'query', {
        baseUrl: 'https://worker.example.com',
        fetchFn: msgErrFetch,
        getIdToken: async () => null,
      }),
    ).rejects.toThrow('Worker busy');

    const htmlErrFetch = vi.fn().mockResolvedValue(
      new Response('<html>Bad Gateway</html>', {
        status: 502,
        headers: { 'Content-Type': 'text/html' },
      }),
    );

    try {
      await embedTexts(['a'], 'query', {
        baseUrl: 'https://worker.example.com',
        fetchFn: htmlErrFetch,
        getIdToken: async () => null,
      });
      expect.unreachable('Should have thrown EmbedWorkerError');
    } catch (err: unknown) {
      expect(err).toBeInstanceOf(EmbedWorkerError);
      expect((err as EmbedWorkerError).status).toBe(502);
      expect((err as EmbedWorkerError).message).toContain('HTTP 502');
    }
  });

  it('rejects malformed response counts or vector dimensions', async () => {
    const countMismatchFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          embeddings: [[0.1, 0.2]],
          modelId: 'm1',
          dimension: 2,
          durationMs: 5,
        }),
        { status: 200 },
      ),
    );

    await expect(
      embedTexts(['a', 'b'], 'passage', {
        baseUrl: 'https://worker.example.com',
        fetchFn: countMismatchFetch,
        getIdToken: async () => null,
      }),
    ).rejects.toThrow(/count mismatch/i);

    const dimMismatchFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          embeddings: [[0.1, 0.2, 0.3]],
          modelId: 'm1',
          dimension: 2,
          durationMs: 5,
        }),
        { status: 200 },
      ),
    );

    await expect(
      embedTexts(['a'], 'passage', {
        baseUrl: 'https://worker.example.com',
        fetchFn: dimMismatchFetch,
        getIdToken: async () => null,
      }),
    ).rejects.toThrow(/dimension mismatch/i);
  });

  it('propagates caller AbortSignal and cleans up timeout timer', async () => {
    vi.useFakeTimers();
    const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout');
    const callerController = new AbortController();

    const hangingFetch = vi.fn(
      (_url: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(init.signal?.reason ?? new Error('aborted'));
          });
        }),
    );

    const promise = embedTexts(['test'], 'query', {
      baseUrl: 'https://worker.example.com',
      fetchFn: hangingFetch,
      getIdToken: async () => null,
      signal: callerController.signal,
      timeoutMs: 10_000,
    });

    await Promise.resolve();
    callerController.abort(new DOMException('User cancelled', 'AbortError'));

    await expect(promise).rejects.toThrow();
    expect(clearTimeoutSpy).toHaveBeenCalled();
  });

  it('aborts on timeout when worker does not respond in time', async () => {
    vi.useFakeTimers();
    const hangingFetch = vi.fn(
      (_url: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(init.signal?.reason ?? new Error('timeout'));
          });
        }),
    );

    const promise = embedTexts(['test'], 'query', {
      baseUrl: 'https://worker.example.com',
      fetchFn: hangingFetch,
      getIdToken: async () => null,
      timeoutMs: 500,
    });

    const expectation = expect(promise).rejects.toThrow(/timed out/i);
    await vi.advanceTimersByTimeAsync(600);
    await expectation;
  });

  it('embedTextsInBatches splits large inputs, truncates strings, and aggregates duration', async () => {
    const emptyResult = await embedTextsInBatches([], 'passage');
    expect(emptyResult).toEqual({
      embeddings: [],
      modelId: '',
      dimension: 0,
      durationMs: 0,
    });

    const total = EMBED_MAX_TEXTS_PER_BATCH + 5;
    const inputs = Array.from({ length: total }, (_, i) =>
      i === 0 ? `a`.repeat(EMBED_MAX_TEXT_LENGTH + 250) : `chunk-${i}`,
    );

    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { texts: string[]; mode: string };
      return new Response(
        JSON.stringify({
          embeddings: body.texts.map((_t, idx) => [idx + 1, 0]),
          modelId: 'Xenova/multilingual-e5-small',
          dimension: 2,
          durationMs: 10,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const result = await embedTextsInBatches(inputs, 'passage', {
      baseUrl: 'https://worker.example.com',
      fetchFn: fetchMock,
      getIdToken: async () => 'tok',
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const firstBody = JSON.parse(String((fetchMock.mock.calls[0][1] as RequestInit).body)) as {
      texts: string[];
    };
    const secondBody = JSON.parse(String((fetchMock.mock.calls[1][1] as RequestInit).body)) as {
      texts: string[];
    };
    expect(firstBody.texts).toHaveLength(EMBED_MAX_TEXTS_PER_BATCH);
    expect(firstBody.texts[0]).toHaveLength(EMBED_MAX_TEXT_LENGTH);
    expect(secondBody.texts).toHaveLength(5);

    expect(result.embeddings).toHaveLength(total);
    expect(result.modelId).toBe('Xenova/multilingual-e5-small');
    expect(result.dimension).toBe(2);
    expect(result.durationMs).toBe(20);
  });

  it('embedTextsInBatches throws on dimension or model mismatch across batches', async () => {
    const inputs = Array.from({ length: EMBED_MAX_TEXTS_PER_BATCH + 1 }, (_, i) => `t-${i}`);

    let callCount = 0;
    const dimMismatchFetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      callCount++;
      const body = JSON.parse(String(init?.body)) as { texts: string[] };
      const dim = callCount === 1 ? 2 : 3;
      return new Response(
        JSON.stringify({
          embeddings: body.texts.map(() => Array.from({ length: dim }, () => 0.5)),
          modelId: 'model-a',
          dimension: dim,
          durationMs: 1,
        }),
        { status: 200 },
      );
    });

    await expect(
      embedTextsInBatches(inputs, 'passage', {
        baseUrl: 'https://worker.example.com',
        fetchFn: dimMismatchFetch,
        getIdToken: async () => null,
      }),
    ).rejects.toThrow(/dimension mismatch across batches/i);

    callCount = 0;
    const modelMismatchFetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      callCount++;
      const body = JSON.parse(String(init?.body)) as { texts: string[] };
      return new Response(
        JSON.stringify({
          embeddings: body.texts.map(() => [0.5, 0.5]),
          modelId: callCount === 1 ? 'model-a' : 'model-b',
          dimension: 2,
          durationMs: 1,
        }),
        { status: 200 },
      );
    });

    await expect(
      embedTextsInBatches(inputs, 'passage', {
        baseUrl: 'https://worker.example.com',
        fetchFn: modelMismatchFetch,
        getIdToken: async () => null,
      }),
    ).rejects.toThrow(/model mismatch across batches/i);
  });

  it('falls back cleanly when AbortSignal.any is unavailable (pre-aborted, caller abort, timeout)', async () => {
    const originalAny = AbortSignal.any;
    Object.defineProperty(AbortSignal, 'any', {
      value: undefined,
      configurable: true,
      writable: true,
    });

    try {
      // 1. Pre-aborted caller signal
      const preAborted = new AbortController();
      preAborted.abort(new DOMException('Already aborted', 'AbortError'));
      const preAbortedFetch = vi.fn(
        (_url: string | URL | Request, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            if (init?.signal?.aborted) {
              reject(init.signal.reason ?? new Error('aborted'));
            }
          }),
      );
      await expect(
        embedTexts(['a'], 'query', {
          baseUrl: 'https://worker.example.com',
          fetchFn: preAbortedFetch,
          getIdToken: async () => null,
          signal: preAborted.signal,
        }),
      ).rejects.toThrow(/Already aborted/i);

      // 2. Caller abort event fires asynchronously
      const callerController = new AbortController();
      const hangingFetch = vi.fn(
        (_url: string | URL | Request, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              reject(init.signal?.reason ?? new Error('aborted'));
            });
          }),
      );
      const callerPromise = embedTexts(['b'], 'query', {
        baseUrl: 'https://worker.example.com',
        fetchFn: hangingFetch,
        getIdToken: async () => null,
        signal: callerController.signal,
        timeoutMs: 10_000,
      });
      await Promise.resolve();
      callerController.abort(new DOMException('Cancelled mid-flight', 'AbortError'));
      await expect(callerPromise).rejects.toThrow(/Cancelled mid-flight/i);

      // 3. Timeout fires when caller signal stays active
      vi.useFakeTimers();
      const timeoutPromise = embedTexts(['c'], 'query', {
        baseUrl: 'https://worker.example.com',
        fetchFn: hangingFetch,
        getIdToken: async () => null,
        signal: new AbortController().signal,
        timeoutMs: 250,
      });
      const expectation = expect(timeoutPromise).rejects.toThrow(/timed out/i);
      await vi.advanceTimersByTimeAsync(300);
      await expectation;
    } finally {
      Object.defineProperty(AbortSignal, 'any', {
        value: originalAny,
        configurable: true,
        writable: true,
      });
    }
  });

  it('handles non-string baseUrl and non-object JSON error bodies gracefully', async () => {
    await expect(
      embedTexts(['a'], 'query', {
        baseUrl: null as unknown as string,
        getIdToken: async () => null,
      }),
    ).rejects.toMatchObject({
      name: 'EmbedWorkerError',
      status: 0,
    });

    const scalarJsonFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify('plain error string'), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    await expect(
      embedTexts(['a'], 'query', {
        baseUrl: '  https://worker.example.com/  ',
        fetchFn: scalarJsonFetch,
        getIdToken: async () => null,
      }),
    ).rejects.toThrow(/HTTP 500/);

    const emptyObjFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ code: 'UNKNOWN' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    await expect(
      embedTexts(['a'], 'query', {
        baseUrl: 'https://worker.example.com',
        fetchFn: emptyObjFetch,
        getIdToken: async () => null,
      }),
    ).rejects.toThrow(/HTTP 400/);
  });
});
