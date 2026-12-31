import {
  EMBED_MAX_TEXTS_PER_BATCH,
  EMBED_MAX_TEXT_LENGTH,
  EmbedRequestSchema,
  EmbedResponseSchema,
  type EmbedMode,
  type EmbedResponse,
} from '@oscar/shared';
import { getCurrentIdToken } from './firebaseAuth';
import { getNerWorkerUrl, isNerWorkerConfigured } from './NerWorkerClient';

const DEFAULT_TIMEOUT_MS = 45_000;

export { getNerWorkerUrl, isNerWorkerConfigured };

export class EmbedWorkerError extends Error {
  public readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'EmbedWorkerError';
    this.status = status;
  }
}

export interface EmbedClientOptions {
  signal?: AbortSignal;
  baseUrl?: string;
  fetchFn?: typeof fetch;
  getIdToken?: () => Promise<string | null>;
  timeoutMs?: number;
}

function normalizeBaseUrl(raw: unknown): string {
  if (typeof raw !== 'string') {
    return '';
  }
  return raw.trim().replace(/\/+$/, '');
}

function buildAbortSignal(
  callerSignal: AbortSignal | undefined,
  timeoutMs: number,
): { signal: AbortSignal; cleanup: () => void } {
  const timeoutController = new AbortController();
  const timerId = setTimeout(() => {
    timeoutController.abort(
      new DOMException('Semantic embedding request timed out', 'TimeoutError'),
    );
  }, timeoutMs);

  const cleanup = () => {
    clearTimeout(timerId);
  };

  if (!callerSignal) {
    return { signal: timeoutController.signal, cleanup };
  }

  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.any === 'function') {
    return {
      signal: AbortSignal.any([callerSignal, timeoutController.signal]),
      cleanup,
    };
  }

  const combined = new AbortController();
  const abortFromCaller = () => {
    combined.abort(callerSignal.reason);
  };
  const abortFromTimeout = () => {
    combined.abort(timeoutController.signal.reason);
  };

  if (callerSignal.aborted) {
    abortFromCaller();
  } else {
    callerSignal.addEventListener('abort', abortFromCaller, { once: true });
    timeoutController.signal.addEventListener('abort', abortFromTimeout, { once: true });
  }

  return {
    signal: combined.signal,
    cleanup: () => {
      clearTimeout(timerId);
      callerSignal.removeEventListener('abort', abortFromCaller);
      timeoutController.signal.removeEventListener('abort', abortFromTimeout);
    },
  };
}

function extractErrorMessage(body: unknown, fallback: string): string {
  if (typeof body === 'object' && body !== null) {
    const record = body as Record<string, unknown>;
    if (typeof record.error === 'string' && record.error.trim().length > 0) {
      return record.error.trim();
    }
    if (typeof record.message === 'string' && record.message.trim().length > 0) {
      return record.message.trim();
    }
  }
  return fallback;
}

/**
 * Calls the optional Tier-2 semantic embedding worker endpoint (`POST /api/embed`).
 *
 * Security invariants:
 * - Never attaches `X-Oscar-Encryption-Key`.
 * - Never logs raw input text or embedding vectors.
 * - Validates both request and response payloads via shared Zod schemas.
 */
export async function embedTexts(
  texts: readonly string[],
  mode: EmbedMode,
  options: EmbedClientOptions = {},
): Promise<EmbedResponse> {
  const payload = EmbedRequestSchema.parse({ texts, mode });
  const baseUrl =
    options.baseUrl !== undefined ? normalizeBaseUrl(options.baseUrl) : getNerWorkerUrl();

  if (!baseUrl) {
    throw new EmbedWorkerError('Semantic embedding worker URL is not configured', 0);
  }

  const fetchImpl = options.fetchFn ?? globalThis.fetch;
  const resolveIdToken = options.getIdToken ?? getCurrentIdToken;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };

  const idToken = await resolveIdToken();
  if (typeof idToken === 'string' && idToken.trim().length > 0) {
    headers.Authorization = `Bearer ${idToken.trim()}`;
  }

  const { signal, cleanup } = buildAbortSignal(options.signal, timeoutMs);

  try {
    const response = await fetchImpl(`${baseUrl}/api/embed`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal,
    });

    if (!response.ok) {
      let message = `Semantic embedding request failed (HTTP ${response.status})`;
      try {
        const errorBody: unknown = await response.json();
        message = extractErrorMessage(errorBody, message);
      } catch {
        // Non-JSON error body; keep generic HTTP status message.
      }
      throw new EmbedWorkerError(message, response.status);
    }

    const data: unknown = await response.json();
    const parsed = EmbedResponseSchema.parse(data);

    if (parsed.embeddings.length !== payload.texts.length) {
      throw new EmbedWorkerError(
        `Embedding count mismatch: expected ${payload.texts.length}, received ${parsed.embeddings.length}`,
        502,
      );
    }

    for (const vec of parsed.embeddings) {
      if (vec.length !== parsed.dimension) {
        throw new EmbedWorkerError(
          `Embedding dimension mismatch: expected ${parsed.dimension}, received ${vec.length}`,
          502,
        );
      }
    }

    return parsed;
  } finally {
    cleanup();
  }
}

/**
 * Computes embeddings for arbitrarily many texts in bounded batches of
 * `EMBED_MAX_TEXTS_PER_BATCH`, safely truncating each string to `EMBED_MAX_TEXT_LENGTH`.
 * Validates consistent `modelId` and `dimension` across all batches.
 */
export async function embedTextsInBatches(
  texts: readonly string[],
  mode: EmbedMode,
  options: EmbedClientOptions = {},
): Promise<EmbedResponse> {
  if (texts.length === 0) {
    return {
      embeddings: [],
      modelId: '',
      dimension: 0,
      durationMs: 0,
    };
  }

  const allEmbeddings: number[][] = [];
  let modelId = '';
  let dimension = 0;
  let totalDurationMs = 0;

  for (let offset = 0; offset < texts.length; offset += EMBED_MAX_TEXTS_PER_BATCH) {
    const batch = texts
      .slice(offset, offset + EMBED_MAX_TEXTS_PER_BATCH)
      .map((text) => text.slice(0, EMBED_MAX_TEXT_LENGTH));

    const result = await embedTexts(batch, mode, options);

    if (offset === 0) {
      modelId = result.modelId;
      dimension = result.dimension;
    } else {
      if (result.modelId !== modelId) {
        throw new EmbedWorkerError(
          `Embedding model mismatch across batches: expected ${modelId}, received ${result.modelId}`,
          502,
        );
      }
      if (result.dimension !== dimension) {
        throw new EmbedWorkerError(
          `Embedding dimension mismatch across batches: expected ${dimension}, received ${result.dimension}`,
          502,
        );
      }
    }

    allEmbeddings.push(...result.embeddings);
    totalDurationMs += result.durationMs;
  }

  return {
    embeddings: allEmbeddings,
    modelId,
    dimension,
    durationMs: totalDurationMs,
  };
}
