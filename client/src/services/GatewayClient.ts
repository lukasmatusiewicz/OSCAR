import {
  CreateDocumentRequest,
  CreateDocumentRequestSchema,
  CreateMemoResponse,
  CreateMemoResponseSchema,
  CreateTaskInput,
  CreateTaskInputSchema,
  DocumentListResponseSchema,
  DocumentResponseSchema,
  EncryptedDocumentEntity,
  HEADER_ENCRYPTION_KEY,
  HealthResponse,
  HealthResponseSchema,
  MemoInput,
  MemoInputSchema,
  TaskEntity,
  TaskEntitySchema,
  UpdateDocumentRequest,
  UpdateDocumentRequestSchema,
  UpdateTaskInput,
  UpdateTaskInputSchema,
  VaultKeyBundle,
  VaultKeyBundleResponseSchema,
  VaultKeyBundleSchema,
} from '@oscar/shared';
import { ClientCryptoService } from './ClientCryptoService';
import { getCurrentIdToken } from './firebaseAuth';
import { logger } from '../utils/logger';
import { z } from 'zod';

export const DEFAULT_GATEWAY_URL = 'http://localhost:3000';
export { HEADER_ENCRYPTION_KEY };

export interface GatewayClientOptions {
  baseUrl?: string;
  fetchFn?: typeof fetch;
  getIdToken?: () => Promise<string | null>;
}

export interface GatewayIssue {
  path: string;
  message: string;
  code?: string;
}

/**
 * Structured gateway communication error containing HTTP status and Zod issues.
 */
export class GatewayError extends Error {
  public readonly status: number;
  public readonly issues?: GatewayIssue[];

  constructor(message: string, status = 500, issues?: GatewayIssue[]) {
    super(message);
    this.name = 'GatewayError';
    this.status = status;
    this.issues = issues;
  }
}

/**
 * Typed HTTP Client for communicating with the OSCAR Backend Gateway.
 * Enforces contract schemas, attaches ephemeral session encryption keys,
 * and handles network failures gracefully.
 */
export class GatewayClient {
  public readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly getIdToken: () => Promise<string | null>;

  constructor(options: GatewayClientOptions = {}) {
    const isBrowser = typeof window !== 'undefined';
    const defaultUrl = isBrowser ? '' : DEFAULT_GATEWAY_URL;
    const configuredUrl =
      typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_URL
        ? import.meta.env.VITE_API_URL
        : defaultUrl;
    const rawUrl = options.baseUrl !== undefined ? options.baseUrl : configuredUrl;
    this.baseUrl = rawUrl ? rawUrl.replace(/\/+$/, '') : '';

    this.fetchImpl =
      options.fetchFn ?? (isBrowser && window.fetch ? window.fetch.bind(window) : globalThis.fetch);
    this.getIdToken = options.getIdToken ?? getCurrentIdToken;
  }

  /**
   * Returns current active baseUrl.
   */
  public getBaseUrl(): string {
    return this.baseUrl;
  }

  /**
   * Formats API endpoint cleanly with baseUrl, preventing double slashes and supporting relative proxy routing.
   */
  public formatUrl(endpoint: string): string {
    const cleanEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
    return this.baseUrl ? `${this.baseUrl}${cleanEndpoint}` : cleanEndpoint;
  }

  /**
   * Creates an AbortSignal that aborts after timeoutMs (default 8000ms),
   * optionally combined with a caller-provided AbortSignal.
   */
  private createTimeoutSignal(callerSignal?: AbortSignal, timeoutMs = 8000): AbortSignal {
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    if (callerSignal && typeof AbortSignal.any === 'function') {
      return AbortSignal.any([callerSignal, timeoutSignal]);
    }
    return callerSignal ?? timeoutSignal;
  }

  /**
   * Prepares standard HTTP request headers, injecting the HKDF-derived task subkey
   * only when `options.includeTaskSubkey` is true (memo/task endpoints), and
   * Bearer ID token when Firebase Auth is active.
   */
  private async buildHeaders(
    customHeaders: Record<string, string> = {},
    options: { includeTaskSubkey?: boolean } = {},
  ): Promise<Record<string, string>> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...customHeaders,
    };

    if (options.includeTaskSubkey === true && ClientCryptoService.hasSessionKey()) {
      try {
        headers[HEADER_ENCRYPTION_KEY] = await ClientCryptoService.exportTaskSubkeyForHeader();
      } catch {
        // Continue without header if key cannot be exported
      }
    }

    try {
      const idToken = await this.getIdToken();
      if (idToken) {
        headers['Authorization'] = `Bearer ${idToken}`;
      }
    } catch {
      // Continue without Authorization header if token retrieval fails
    }

    return headers;
  }

  /**
   * Safe JSON parser for HTTP response errors.
   */
  private async parseErrorResponse(
    response: Response,
  ): Promise<{ message: string; issues?: GatewayIssue[] }> {
    try {
      const data = await response.json();
      const message =
        data?.message || data?.error || `Request failed with status code ${response.status}`;
      const issues = Array.isArray(data?.issues) ? data.issues : undefined;
      return { message, issues };
    } catch {
      return { message: `Request failed with status code ${response.status}` };
    }
  }

  /**
   * Submits a confidential memo to the gateway for PII masking, AI task extraction,
   * re-hydration, and envelope encryption at rest.
   *
   * @param content Cleartext user memo string.
   * @param title Optional memo title.
   * @returns CreateMemoResponse conforming to schema contracts.
   */
  public async submitMemo(
    content: string,
    title?: string,
    signal?: AbortSignal,
  ): Promise<CreateMemoResponse> {
    const payload: MemoInput = MemoInputSchema.parse({ content, title });
    const url = this.formatUrl('/api/memos');
    const start = Date.now();
    logger.info('GatewayClient', `Outbound POST ${url}`);

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: 'POST',
        headers: await this.buildHeaders({}, { includeTaskSubkey: true }),
        body: JSON.stringify(payload),
        signal: this.createTimeoutSignal(signal),
      });
    } catch (err: unknown) {
      throw new GatewayError(
        err instanceof Error ? err.message : 'Network failure while connecting to gateway',
        0,
      );
    }

    const duration = Date.now() - start;
    logger.info('GatewayClient', `Incoming POST ${url} -> ${response.status} (${duration}ms)`);

    if (!response.ok) {
      const { message, issues } = await this.parseErrorResponse(response);
      throw new GatewayError(message, response.status, issues);
    }

    const data = await response.json();
    return CreateMemoResponseSchema.parse(data);
  }

  /**
   * Fetches all encrypted task entities persisted on the gateway.
   *
   * @returns Array of TaskEntity records.
   */
  public async fetchTasks(signal?: AbortSignal): Promise<TaskEntity[]> {
    const url = this.formatUrl('/api/tasks');
    const start = Date.now();
    logger.info('GatewayClient', `Outbound GET ${url}`);

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: 'GET',
        headers: await this.buildHeaders({}, { includeTaskSubkey: true }),
        signal: this.createTimeoutSignal(signal),
      });
    } catch (err: unknown) {
      throw new GatewayError(
        err instanceof Error ? err.message : 'Network failure while fetching tasks',
        0,
      );
    }

    const duration = Date.now() - start;
    logger.info('GatewayClient', `Incoming GET ${url} -> ${response.status} (${duration}ms)`);

    if (!response.ok) {
      const { message, issues } = await this.parseErrorResponse(response);
      throw new GatewayError(message, response.status, issues);
    }

    const data = await response.json();
    return z.array(TaskEntitySchema).parse(data);
  }

  /**
   * Manually creates a new task on the gateway.
   *
   * @param input Task properties to persist.
   * @returns Created TaskEntity.
   */
  public async createTask(input: CreateTaskInput, signal?: AbortSignal): Promise<TaskEntity> {
    const payload = CreateTaskInputSchema.parse(input);
    const url = this.formatUrl('/api/tasks');
    const start = Date.now();
    logger.info('GatewayClient', `Outbound POST ${url}`);

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: 'POST',
        headers: await this.buildHeaders({}, { includeTaskSubkey: true }),
        body: JSON.stringify(payload),
        signal: this.createTimeoutSignal(signal),
      });
    } catch (err: unknown) {
      throw new GatewayError(
        err instanceof Error ? err.message : 'Network failure while creating task',
        0,
      );
    }

    const duration = Date.now() - start;
    logger.info('GatewayClient', `Incoming POST ${url} -> ${response.status} (${duration}ms)`);

    if (!response.ok) {
      const { message, issues } = await this.parseErrorResponse(response);
      throw new GatewayError(message, response.status, issues);
    }

    const data = await response.json();
    return TaskEntitySchema.parse(data);
  }

  /**
   * Updates task status, priority, or non-sensitive properties on the gateway.
   *
   * @param id Unique task identifier.
   * @param updates Partial properties to apply.
   * @returns Updated TaskEntity.
   */
  public async updateTask(
    id: string,
    updates: UpdateTaskInput,
    signal?: AbortSignal,
  ): Promise<TaskEntity> {
    const payload = UpdateTaskInputSchema.parse(updates);
    const url = this.formatUrl(`/api/tasks/${encodeURIComponent(id)}`);
    const start = Date.now();
    logger.info('GatewayClient', `Outbound PATCH ${url}`);

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: 'PATCH',
        headers: await this.buildHeaders({}, { includeTaskSubkey: true }),
        body: JSON.stringify(payload),
        signal: this.createTimeoutSignal(signal),
      });
    } catch (err: unknown) {
      throw new GatewayError(
        err instanceof Error ? err.message : 'Network failure while updating task',
        0,
      );
    }

    const duration = Date.now() - start;
    logger.info('GatewayClient', `Incoming PATCH ${url} -> ${response.status} (${duration}ms)`);

    if (!response.ok) {
      const { message, issues } = await this.parseErrorResponse(response);
      throw new GatewayError(message, response.status, issues);
    }

    const data = await response.json();
    return TaskEntitySchema.parse(data);
  }

  /**
   * Updates task status, priority, or non-sensitive properties on the gateway.
   * Alias for updateTask adhering to HTTP PATCH semantics.
   *
   * @param id Unique task identifier.
   * @param updates Partial properties to apply.
   * @returns Updated TaskEntity.
   */
  public async patchTask(
    id: string,
    updates: UpdateTaskInput,
    signal?: AbortSignal,
  ): Promise<TaskEntity> {
    return this.updateTask(id, updates, signal);
  }

  /**
   * Deletes a task by its unique identifier on the gateway.
   *
   * @param id Unique task identifier.
   * @returns True if deletion succeeded.
   */
  public async deleteTask(id: string, signal?: AbortSignal): Promise<boolean> {
    const url = this.formatUrl(`/api/tasks/${encodeURIComponent(id)}`);
    const start = Date.now();
    logger.info('GatewayClient', `Outbound DELETE ${url}`);

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: 'DELETE',
        headers: await this.buildHeaders({}, { includeTaskSubkey: true }),
        signal: this.createTimeoutSignal(signal),
      });
    } catch (err: unknown) {
      throw new GatewayError(
        err instanceof Error ? err.message : 'Network failure while deleting task',
        0,
      );
    }

    const duration = Date.now() - start;
    logger.info('GatewayClient', `Incoming DELETE ${url} -> ${response.status} (${duration}ms)`);

    if (!response.ok) {
      const { message, issues } = await this.parseErrorResponse(response);
      throw new GatewayError(message, response.status, issues);
    }

    return true;
  }

  /**
   * Checks gateway health and readiness.
   *
   * @returns HealthResponse.
   */
  public async healthCheck(signal?: AbortSignal): Promise<HealthResponse> {
    const url = this.formatUrl('/api/health');
    const start = Date.now();
    logger.info('GatewayClient', `Outbound GET ${url}`);

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: 'GET',
        headers: await this.buildHeaders(),
        signal: this.createTimeoutSignal(signal),
      });
    } catch (err: unknown) {
      throw new GatewayError(
        err instanceof Error ? err.message : 'Network failure while pinging healthcheck',
        0,
      );
    }

    const duration = Date.now() - start;
    logger.info('GatewayClient', `Incoming GET ${url} -> ${response.status} (${duration}ms)`);

    if (!response.ok) {
      const { message, issues } = await this.parseErrorResponse(response);
      throw new GatewayError(message, response.status, issues);
    }

    const data = await response.json();
    return HealthResponseSchema.parse(data);
  }

  /**
   * Fetches the user's enrolled VaultKeyBundle from the gateway, or null if not yet enrolled.
   */
  public async getVaultKeyBundle(signal?: AbortSignal): Promise<VaultKeyBundle | null> {
    const url = this.formatUrl('/api/vault/keys');
    const start = Date.now();
    logger.info('GatewayClient', `Outbound GET ${url}`);

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: 'GET',
        headers: await this.buildHeaders(),
        signal: this.createTimeoutSignal(signal),
      });
    } catch (err: unknown) {
      throw new GatewayError(
        err instanceof Error ? err.message : 'Network failure while fetching vault key bundle',
        0,
      );
    }

    const duration = Date.now() - start;
    logger.info('GatewayClient', `Incoming GET ${url} -> ${response.status} (${duration}ms)`);

    if (!response.ok) {
      const { message, issues } = await this.parseErrorResponse(response);
      throw new GatewayError(message, response.status, issues);
    }

    const data = await response.json();
    const parsed = VaultKeyBundleResponseSchema.parse(data);
    return parsed.bundle;
  }

  /**
   * Persists the user's VaultKeyBundle (wrapped key slots only; never plaintext DEK) to the gateway.
   * When `expectedUpdatedAt` is provided, sends it for optimistic concurrency control (HTTP 409 on conflict).
   */
  public async saveVaultKeyBundle(
    bundle: VaultKeyBundle,
    expectedUpdatedAt?: string | null,
    signal?: AbortSignal,
  ): Promise<VaultKeyBundle> {
    const validatedBundle = VaultKeyBundleSchema.parse(bundle);
    const body =
      expectedUpdatedAt !== undefined
        ? { bundle: validatedBundle, expectedUpdatedAt }
        : validatedBundle;
    const url = this.formatUrl('/api/vault/keys');
    const start = Date.now();
    logger.info('GatewayClient', `Outbound PUT ${url}`);

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: 'PUT',
        headers: await this.buildHeaders(),
        body: JSON.stringify(body),
        signal: this.createTimeoutSignal(signal),
      });
    } catch (err: unknown) {
      throw new GatewayError(
        err instanceof Error ? err.message : 'Network failure while saving vault key bundle',
        0,
      );
    }

    const duration = Date.now() - start;
    logger.info('GatewayClient', `Incoming PUT ${url} -> ${response.status} (${duration}ms)`);

    if (!response.ok) {
      const { message, issues } = await this.parseErrorResponse(response);
      throw new GatewayError(message, response.status, issues);
    }

    const data = await response.json();
    const parsed = VaultKeyBundleResponseSchema.parse(data);
    if (!parsed.bundle) {
      throw new GatewayError('Gateway returned empty vault key bundle after save', 500);
    }
    return parsed.bundle;
  }

  /**
   * Lists encrypted document metadata records for the authenticated user.
   */
  public async listVaultDocuments(signal?: AbortSignal): Promise<EncryptedDocumentEntity[]> {
    const url = this.formatUrl('/api/vault/documents');
    const start = Date.now();
    logger.info('GatewayClient', `Outbound GET ${url}`);

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: 'GET',
        headers: await this.buildHeaders(),
        signal: this.createTimeoutSignal(signal),
      });
    } catch (err: unknown) {
      throw new GatewayError(
        err instanceof Error ? err.message : 'Network failure while listing vault documents',
        0,
      );
    }

    const duration = Date.now() - start;
    logger.info('GatewayClient', `Incoming GET ${url} -> ${response.status} (${duration}ms)`);

    if (!response.ok) {
      const { message, issues } = await this.parseErrorResponse(response);
      throw new GatewayError(message, response.status, issues);
    }

    const data = await response.json();
    return DocumentListResponseSchema.parse(data).documents;
  }

  /**
   * Creates an encrypted document metadata record on the gateway.
   */
  public async createVaultDocument(
    input: CreateDocumentRequest,
    signal?: AbortSignal,
  ): Promise<EncryptedDocumentEntity> {
    const payload = CreateDocumentRequestSchema.parse(input);
    const url = this.formatUrl('/api/vault/documents');
    const start = Date.now();
    logger.info('GatewayClient', `Outbound POST ${url}`);

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: 'POST',
        headers: await this.buildHeaders(),
        body: JSON.stringify(payload),
        signal: this.createTimeoutSignal(signal),
      });
    } catch (err: unknown) {
      throw new GatewayError(
        err instanceof Error ? err.message : 'Network failure while creating vault document',
        0,
      );
    }

    const duration = Date.now() - start;
    logger.info('GatewayClient', `Incoming POST ${url} -> ${response.status} (${duration}ms)`);

    if (!response.ok) {
      const { message, issues } = await this.parseErrorResponse(response);
      throw new GatewayError(message, response.status, issues);
    }

    const data = await response.json();
    return DocumentResponseSchema.parse(data).document;
  }

  /**
   * Updates an encrypted document metadata record on the gateway.
   */
  public async updateVaultDocument(
    id: string,
    input: UpdateDocumentRequest,
    signal?: AbortSignal,
  ): Promise<EncryptedDocumentEntity> {
    const payload = UpdateDocumentRequestSchema.parse(input);
    const url = this.formatUrl(`/api/vault/documents/${encodeURIComponent(id)}`);
    const start = Date.now();
    logger.info('GatewayClient', `Outbound PATCH ${url}`);

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: 'PATCH',
        headers: await this.buildHeaders(),
        body: JSON.stringify(payload),
        signal: this.createTimeoutSignal(signal),
      });
    } catch (err: unknown) {
      throw new GatewayError(
        err instanceof Error ? err.message : 'Network failure while updating vault document',
        0,
      );
    }

    const duration = Date.now() - start;
    logger.info('GatewayClient', `Incoming PATCH ${url} -> ${response.status} (${duration}ms)`);

    if (!response.ok) {
      const { message, issues } = await this.parseErrorResponse(response);
      throw new GatewayError(message, response.status, issues);
    }

    const data = await response.json();
    return DocumentResponseSchema.parse(data).document;
  }

  /**
   * Deletes an encrypted document metadata record (and any local fallback blob) on the gateway.
   */
  public async deleteVaultDocument(id: string, signal?: AbortSignal): Promise<boolean> {
    const url = this.formatUrl(`/api/vault/documents/${encodeURIComponent(id)}`);
    const start = Date.now();
    logger.info('GatewayClient', `Outbound DELETE ${url}`);

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: 'DELETE',
        headers: await this.buildHeaders(),
        signal: this.createTimeoutSignal(signal),
      });
    } catch (err: unknown) {
      throw new GatewayError(
        err instanceof Error ? err.message : 'Network failure while deleting vault document',
        0,
      );
    }

    const duration = Date.now() - start;
    logger.info('GatewayClient', `Incoming DELETE ${url} -> ${response.status} (${duration}ms)`);

    if (!response.ok) {
      const { message, issues } = await this.parseErrorResponse(response);
      throw new GatewayError(message, response.status, issues);
    }

    return true;
  }

  /**
   * Uploads encrypted document binary bytes to the local/dev gateway blob fallback endpoint.
   */
  public async uploadVaultDocumentBlob(
    id: string,
    bytes: Uint8Array,
    signal?: AbortSignal,
  ): Promise<void> {
    const url = this.formatUrl(`/api/vault/documents/${encodeURIComponent(id)}/blob`);
    const start = Date.now();
    logger.info('GatewayClient', `Outbound PUT ${url}`);

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: 'PUT',
        headers: await this.buildHeaders({ 'Content-Type': 'application/octet-stream' }),
        body: bytes as unknown as BodyInit,
        signal: this.createTimeoutSignal(signal, 60_000),
      });
    } catch (err: unknown) {
      throw new GatewayError(
        err instanceof Error ? err.message : 'Network failure while uploading vault document blob',
        0,
      );
    }

    const duration = Date.now() - start;
    logger.info('GatewayClient', `Incoming PUT ${url} -> ${response.status} (${duration}ms)`);

    if (!response.ok) {
      const { message, issues } = await this.parseErrorResponse(response);
      throw new GatewayError(message, response.status, issues);
    }
  }

  /**
   * Downloads encrypted document binary bytes from the local/dev gateway blob fallback endpoint.
   */
  public async downloadVaultDocumentBlob(id: string, signal?: AbortSignal): Promise<Uint8Array> {
    const url = this.formatUrl(`/api/vault/documents/${encodeURIComponent(id)}/blob`);
    const start = Date.now();
    logger.info('GatewayClient', `Outbound GET ${url}`);

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: 'GET',
        headers: await this.buildHeaders(),
        signal: this.createTimeoutSignal(signal, 60_000),
      });
    } catch (err: unknown) {
      throw new GatewayError(
        err instanceof Error
          ? err.message
          : 'Network failure while downloading vault document blob',
        0,
      );
    }

    const duration = Date.now() - start;
    logger.info('GatewayClient', `Incoming GET ${url} -> ${response.status} (${duration}ms)`);

    if (!response.ok) {
      const { message, issues } = await this.parseErrorResponse(response);
      throw new GatewayError(message, response.status, issues);
    }

    const buffer = await response.arrayBuffer();
    return new Uint8Array(buffer);
  }

  /**
   * Deletes encrypted document binary bytes from the local/dev gateway blob fallback endpoint.
   */
  public async deleteVaultDocumentBlob(id: string, signal?: AbortSignal): Promise<boolean> {
    const url = this.formatUrl(`/api/vault/documents/${encodeURIComponent(id)}/blob`);
    const start = Date.now();
    logger.info('GatewayClient', `Outbound DELETE ${url}`);

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: 'DELETE',
        headers: await this.buildHeaders(),
        signal: this.createTimeoutSignal(signal),
      });
    } catch (err: unknown) {
      throw new GatewayError(
        err instanceof Error ? err.message : 'Network failure while deleting vault document blob',
        0,
      );
    }

    const duration = Date.now() - start;
    logger.info('GatewayClient', `Incoming DELETE ${url} -> ${response.status} (${duration}ms)`);

    if (!response.ok) {
      const { message, issues } = await this.parseErrorResponse(response);
      throw new GatewayError(message, response.status, issues);
    }

    return true;
  }
}

export const gatewayClient = new GatewayClient();
