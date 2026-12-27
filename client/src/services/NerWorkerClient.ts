import {
  NerWorkerRequestSchema,
  NerWorkerResponseSchema,
  type NerWorkerResponse,
} from '@oscar/shared';
import { getCurrentIdToken } from './firebaseAuth';

const DEFAULT_TIMEOUT_MS = 45_000;

export class NerWorkerError extends Error {
  public readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'NerWorkerError';
    this.status = status;
  }
}

export interface NerWorkerClientOptions {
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

/**
 * Returns the configured Tier-2 NER worker base URL with trailing slashes stripped,
 * or an empty string when `VITE_NER_WORKER_URL` is unset or blank.
 */
export function getNerWorkerUrl(): string {
  return normalizeBaseUrl(import.meta.env?.VITE_NER_WORKER_URL);
}

/**
 * Returns true iff `VITE_NER_WORKER_URL` is configured as a non-empty URL string.
 */
export function isNerWorkerConfigured(): boolean {
  return getNerWorkerUrl().length > 0;
}

function buildAbortSignal(
  callerSignal: AbortSignal | undefined,
  timeoutMs: number,
): { signal: AbortSignal; cleanup: () => void } {
  const timeoutController = new AbortController();
  const timerId = setTimeout(() => {
    timeoutController.abort(new DOMException('Tier-2 NER request timed out', 'TimeoutError'));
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
 * Calls the optional Tier-2 ONNX NER worker endpoint (`POST /api/ner/analyze`).
 *
 * Security invariants:
 * - Never attaches `X-Oscar-Encryption-Key`.
 * - Never logs raw input text or detected entity strings.
 * - Validates both request and response payloads via shared Zod schemas.
 */
export async function analyzeWithTier2Ner(
  text: string,
  options: NerWorkerClientOptions = {},
): Promise<NerWorkerResponse> {
  const payload = NerWorkerRequestSchema.parse({ text });
  const baseUrl =
    options.baseUrl !== undefined ? normalizeBaseUrl(options.baseUrl) : getNerWorkerUrl();

  if (!baseUrl) {
    throw new NerWorkerError('Tier-2 NER worker URL is not configured', 0);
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
    const response = await fetchImpl(`${baseUrl}/api/ner/analyze`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal,
    });

    if (!response.ok) {
      let message = `Tier-2 NER request failed (HTTP ${response.status})`;
      try {
        const errorBody: unknown = await response.json();
        message = extractErrorMessage(errorBody, message);
      } catch {
        // Non-JSON error body; keep generic HTTP status message.
      }
      throw new NerWorkerError(message, response.status);
    }

    const data: unknown = await response.json();
    return NerWorkerResponseSchema.parse(data);
  } finally {
    cleanup();
  }
}
