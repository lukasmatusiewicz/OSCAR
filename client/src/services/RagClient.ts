import {
  RagAskRequest,
  RagAskRequestSchema,
  RagAskResponse,
  RagAskResponseSchema,
  VisionPageRequest,
  VisionPageRequestSchema,
  VisionPageResponse,
  VisionPageResponseSchema,
} from '@oscar/shared';
import { DEFAULT_GATEWAY_URL } from './GatewayClient';
import { getCurrentIdToken } from './firebaseAuth';
import { logger } from '../utils/logger';

const DEFAULT_RAG_TIMEOUT_MS = 30_000;
const DEFAULT_VISION_TIMEOUT_MS = 45_000;

export interface RagClientOptions {
  signal?: AbortSignal;
  baseUrl?: string;
  fetchFn?: typeof fetch;
  getIdToken?: () => Promise<string | null>;
  timeoutMs?: number;
}

/**
 * Structured error returned by RagClient preserving HTTP status and optional error code.
 */
export class RagClientError extends Error {
  public readonly status: number;
  public readonly code?: string;

  constructor(message: string, status = 500, code?: string) {
    super(message);
    this.name = 'RagClientError';
    this.status = status;
    this.code = code;
  }
}

function resolveBaseUrl(override?: string): string {
  const isBrowser = typeof window !== 'undefined';
  const defaultUrl = isBrowser ? '' : DEFAULT_GATEWAY_URL;
  const configuredUrl =
    typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_URL
      ? import.meta.env.VITE_API_URL
      : defaultUrl;
  const rawUrl = override !== undefined ? override : configuredUrl;
  return rawUrl ? rawUrl.replace(/\/+$/, '') : '';
}

function resolveFetch(fetchFn?: typeof fetch): typeof fetch {
  if (fetchFn) return fetchFn;
  const isBrowser = typeof window !== 'undefined';
  return isBrowser && window.fetch ? window.fetch.bind(window) : globalThis.fetch;
}

function formatUrl(baseUrl: string, endpoint: string): string {
  const cleanEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
  return baseUrl ? `${baseUrl}${cleanEndpoint}` : cleanEndpoint;
}

function createTimeoutSignal(
  callerSignal: AbortSignal | undefined,
  timeoutMs: number,
): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  if (callerSignal && typeof AbortSignal.any === 'function') {
    return AbortSignal.any([callerSignal, timeoutSignal]);
  }
  return callerSignal ?? timeoutSignal;
}

/**
 * Builds headers for stateless RAG / Vision requests.
 * Security invariant: NEVER attaches X-Oscar-Encryption-Key.
 */
async function buildRagHeaders(
  getIdTokenFn: () => Promise<string | null>,
): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };

  try {
    const idToken = await getIdTokenFn();
    if (idToken) {
      headers['Authorization'] = `Bearer ${idToken}`;
    }
  } catch {
    // Continue without Authorization header if token retrieval fails
  }

  return headers;
}

async function parseErrorResponse(response: Response): Promise<{ message: string; code?: string }> {
  try {
    const data = (await response.json()) as {
      message?: unknown;
      error?: unknown;
      code?: unknown;
    };
    const message =
      (typeof data?.message === 'string' && data.message) ||
      (typeof data?.error === 'string' && data.error) ||
      `Request failed with status code ${response.status}`;
    const code = typeof data?.code === 'string' ? data.code : undefined;
    return { message, code };
  } catch {
    return { message: `Request failed with status code ${response.status}` };
  }
}

/**
 * Sends a strict grounded RAG request containing only the user's question and
 * top matched excerpts to POST /api/rag/ask.
 * Zero-PII logging: never logs question, chunks, answer, or quotes.
 */
export async function askGroundedRag(
  request: RagAskRequest,
  options: RagClientOptions = {},
): Promise<RagAskResponse> {
  const payload = RagAskRequestSchema.parse(request);
  const baseUrl = resolveBaseUrl(options.baseUrl);
  const url = formatUrl(baseUrl, '/api/rag/ask');
  const fetchImpl = resolveFetch(options.fetchFn);
  const getIdTokenFn = options.getIdToken ?? getCurrentIdToken;
  const timeoutMs = options.timeoutMs ?? DEFAULT_RAG_TIMEOUT_MS;

  const start = Date.now();
  logger.info('RagClient', `Outbound POST /api/rag/ask`);

  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers: await buildRagHeaders(getIdTokenFn),
      body: JSON.stringify(payload),
      signal: createTimeoutSignal(options.signal, timeoutMs),
    });
  } catch (err: unknown) {
    throw new RagClientError(
      err instanceof Error ? err.message : 'Network failure while calling RAG endpoint',
      0,
    );
  }

  const duration = Date.now() - start;
  logger.info('RagClient', `Incoming POST /api/rag/ask -> ${response.status} (${duration}ms)`);

  if (!response.ok) {
    const { message, code } = await parseErrorResponse(response);
    throw new RagClientError(message, response.status, code);
  }

  const data = await response.json();
  return RagAskResponseSchema.parse(data);
}

/**
 * Sends a single explicitly-consented rendered PDF page image to
 * POST /api/rag/vision-page.
 * Zero-PII logging: never logs image data, question, or extracted text.
 */
export async function analyzeVisionPage(
  request: VisionPageRequest,
  options: RagClientOptions = {},
): Promise<VisionPageResponse> {
  const payload = VisionPageRequestSchema.parse(request);
  const baseUrl = resolveBaseUrl(options.baseUrl);
  const url = formatUrl(baseUrl, '/api/rag/vision-page');
  const fetchImpl = resolveFetch(options.fetchFn);
  const getIdTokenFn = options.getIdToken ?? getCurrentIdToken;
  const timeoutMs = options.timeoutMs ?? DEFAULT_VISION_TIMEOUT_MS;

  const start = Date.now();
  logger.info('RagClient', `Outbound POST /api/rag/vision-page`);

  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers: await buildRagHeaders(getIdTokenFn),
      body: JSON.stringify(payload),
      signal: createTimeoutSignal(options.signal, timeoutMs),
    });
  } catch (err: unknown) {
    throw new RagClientError(
      err instanceof Error ? err.message : 'Network failure while calling Vision endpoint',
      0,
    );
  }

  const duration = Date.now() - start;
  logger.info(
    'RagClient',
    `Incoming POST /api/rag/vision-page -> ${response.status} (${duration}ms)`,
  );

  if (!response.ok) {
    const { message, code } = await parseErrorResponse(response);
    throw new RagClientError(message, response.status, code);
  }

  const data = await response.json();
  return VisionPageResponseSchema.parse(data);
}
