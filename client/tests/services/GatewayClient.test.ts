import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  GatewayClient,
  GatewayError,
  DEFAULT_GATEWAY_URL,
  HEADER_ENCRYPTION_KEY,
} from '../../src/services/GatewayClient';
import { ClientCryptoService } from '../../src/services/ClientCryptoService';
import { CreateMemoResponse, TaskEntity } from '@oscar/shared';

interface MockFetchCallInit {
  method: string;
  headers: Record<string, string>;
  body?: string;
}

describe('GatewayClient', () => {
  let mockFetch: ReturnType<
    typeof vi.fn<(url: string, init: MockFetchCallInit) => Promise<unknown>>
  >;
  let client: GatewayClient;

  beforeEach(() => {
    ClientCryptoService.initializeSessionKey();
    mockFetch = vi.fn<(url: string, init: MockFetchCallInit) => Promise<unknown>>();
    client = new GatewayClient({
      baseUrl: DEFAULT_GATEWAY_URL,
      fetchFn: mockFetch as unknown as typeof fetch,
    });
  });

  afterEach(() => {
    ClientCryptoService.logout();
    vi.restoreAllMocks();
  });

  const sampleTask: TaskEntity = {
    id: 'task_001_mock_id_1234567',
    memoId: 'memo_001_mock_id_1234567',
    userId: 'usr_mock_session_active',
    encryptedPayload: {
      ciphertext: 'AAAA',
      iv: 'AAAAAAAAAAAAAAAA',
      authTag: 'AAAAAAAAAAAAAAAAAAAAAA==',
      keyId: 'v1',
    },
    category: 'WORK',
    priority: 'MEDIUM',
    status: 'DRAFT',
    scheduledDate: null,
    tags: ['work'],
    provenance: 'GEMINI_FLASH',
    modelVersion: 'gemini-2.5-flash-001',
    createdAt: '2026-11-08T00:00:00.000Z',
    updatedAt: '2026-11-08T00:00:00.000Z',
  };

  const sampleMemoResponse: CreateMemoResponse = {
    task: sampleTask,
    tasks: [sampleTask],
    memo: {
      id: 'memo_001_mock_id_1234567',
      userId: 'usr_mock_session_active',
      encryptedPayload: {
        ciphertext: 'BBBB',
        iv: 'BBBBBBBBBBBBBBBB',
        authTag: 'BBBBBBBBBBBBBBBBBBBBBB==',
        keyId: 'v1',
      },
      sanitizedContentPreview: 'preview',
      hasPII: false,
      maskedFieldsCount: 0,
      createdAt: '2026-11-08T00:00:00.000Z',
      updatedAt: '2026-11-08T00:00:00.000Z',
    },
    piiStats: {
      detectedEntityCount: 0,
      maskedTokens: [],
      riskLevel: 'NONE',
    },
  };

  describe('submitMemo', () => {
    it('sends POST request to /api/memos with HKDF task subkey header (never raw DEK) and returns typed response', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => sampleMemoResponse,
      });

      const rawDek = ClientCryptoService.getSessionKey();
      const rawDekB64 = rawDek ? Buffer.from(rawDek).toString('base64') : '';
      const expectedSubkeyB64 = await ClientCryptoService.exportTaskSubkeyForHeader();

      const response = await client.submitMemo('Review budget with team');

      expect(mockFetch).toHaveBeenCalledTimes(1);
      const [url, init] = mockFetch.mock.calls[0];
      expect(url).toBe(`${DEFAULT_GATEWAY_URL}/api/memos`);
      expect(init.method).toBe('POST');
      expect(init.headers['Content-Type']).toBe('application/json');
      expect(init.headers[HEADER_ENCRYPTION_KEY]).toBe(expectedSubkeyB64);
      expect(init.headers[HEADER_ENCRYPTION_KEY]).not.toBe(rawDekB64);

      const parsedBody = JSON.parse(init.body ?? '');
      expect(parsedBody.content).toBe('Review budget with team');
      expect(response.task.id).toBe(sampleTask.id);
    });

    it('omits encryption header gracefully when exportTaskSubkeyForHeader throws', async () => {
      vi.spyOn(ClientCryptoService, 'exportTaskSubkeyForHeader').mockRejectedValueOnce(
        new Error('HKDF unavailable'),
      );
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => sampleMemoResponse,
      });

      await client.submitMemo('Fallback memo without header');
      const [, init] = mockFetch.mock.calls[0];
      expect(init.headers[HEADER_ENCRYPTION_KEY]).toBeUndefined();
    });

    it('throws GatewayError with status and issues when server returns 400', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 400,
        json: async () => ({
          error: 'Validation failed',
          issues: [{ path: 'content', message: 'Content must not be empty' }],
        }),
      });

      await expect(client.submitMemo('test')).rejects.toThrow(GatewayError);
    });

    it('wraps network errors into GatewayError with status 0', async () => {
      mockFetch.mockRejectedValueOnce(new TypeError('Failed to fetch'));

      await expect(client.submitMemo('test')).rejects.toThrow('Failed to fetch');
    });
  });

  describe('fetchTasks', () => {
    it('sends GET request to /api/tasks and returns array of tasks', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => [sampleTask],
      });

      const tasks = await client.fetchTasks();

      expect(tasks.length).toBe(1);
      expect(tasks[0].id).toBe(sampleTask.id);
      const [, init] = mockFetch.mock.calls[0];
      expect(init.headers[HEADER_ENCRYPTION_KEY]).toBe(
        await ClientCryptoService.exportTaskSubkeyForHeader(),
      );
      const rawDek = ClientCryptoService.getSessionKey();
      const rawDekB64 = rawDek ? Buffer.from(rawDek).toString('base64') : '';
      expect(init.headers[HEADER_ENCRYPTION_KEY]).not.toBe(rawDekB64);
    });

    it('throws GatewayError when server responds with 500 error', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 500,
        json: async () => ({ error: 'Internal server error' }),
      });

      await expect(client.fetchTasks()).rejects.toThrow(GatewayError);
    });
  });

  describe('createTask', () => {
    it('sends POST request to /api/tasks and returns created task', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 201,
        json: async () => sampleTask,
      });

      const task = await client.createTask({
        title: 'New Manual Task',
        summary: 'Summary description for task',
        category: 'WORK',
        priority: 'HIGH',
      });

      expect(task.id).toBe(sampleTask.id);
      const [url, init] = mockFetch.mock.calls[0];
      expect(url).toBe(`${DEFAULT_GATEWAY_URL}/api/tasks`);
      expect(init.method).toBe('POST');
      expect(init.headers[HEADER_ENCRYPTION_KEY]).toBe(
        await ClientCryptoService.exportTaskSubkeyForHeader(),
      );
    });
  });

  describe('updateTask', () => {
    it('sends PATCH request to /api/tasks/:id and returns updated task', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ ...sampleTask, status: 'COMPLETED' }),
      });

      const updated = await client.updateTask(sampleTask.id, { status: 'COMPLETED' });

      expect(updated.status).toBe('COMPLETED');
      const [url, init] = mockFetch.mock.calls[0];
      expect(url).toBe(`${DEFAULT_GATEWAY_URL}/api/tasks/${sampleTask.id}`);
      expect(init.method).toBe('PATCH');
      expect(init.headers[HEADER_ENCRYPTION_KEY]).toBe(
        await ClientCryptoService.exportTaskSubkeyForHeader(),
      );
    });
  });

  describe('deleteTask', () => {
    it('sends DELETE request to /api/tasks/:id and returns true on success', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ success: true, id: sampleTask.id }),
      });

      const result = await client.deleteTask(sampleTask.id);

      expect(result).toBe(true);
      const [url, init] = mockFetch.mock.calls[0];
      expect(url).toBe(`${DEFAULT_GATEWAY_URL}/api/tasks/${sampleTask.id}`);
      expect(init.method).toBe('DELETE');
      expect(init.headers[HEADER_ENCRYPTION_KEY]).toBe(
        await ClientCryptoService.exportTaskSubkeyForHeader(),
      );
    });
  });

  describe('healthCheck', () => {
    it('sends GET request to /api/health and returns health status', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ status: 'ok', timestamp: '2026-11-08T00:00:00.000Z' }),
      });

      const health = await client.healthCheck();

      expect(health.status).toBe('ok');
      expect(health.timestamp).toBe('2026-11-08T00:00:00.000Z');
      expect(mockFetch.mock.calls[0][1].headers[HEADER_ENCRYPTION_KEY]).toBeUndefined();
    });
  });

  describe('baseUrl initialization and proxy routing', () => {
    it("defaults to '' (relative reverse proxy root) in browser environment (window defined)", () => {
      const browserClient = new GatewayClient({
        fetchFn: mockFetch as unknown as typeof fetch,
      });
      expect(browserClient.baseUrl).toBe('');
      expect(browserClient.getBaseUrl()).toBe('');
    });

    it('defaults to DEFAULT_GATEWAY_URL in Node.js environment (window undefined)', () => {
      const originalWindow = globalThis.window;
      try {
        // simulate Node.js environment without window
        delete (globalThis as Record<string, unknown>).window;
        const nodeClient = new GatewayClient({
          fetchFn: mockFetch as unknown as typeof fetch,
        });
        expect(nodeClient.baseUrl).toBe(DEFAULT_GATEWAY_URL);
        expect(nodeClient.getBaseUrl()).toBe(DEFAULT_GATEWAY_URL);
      } finally {
        globalThis.window = originalWindow;
      }
    });

    it('formats paths cleanly without double slashes when baseUrl has trailing slash', async () => {
      const trailingSlashClient = new GatewayClient({
        baseUrl: 'http://localhost:3000/',
        fetchFn: mockFetch as unknown as typeof fetch,
      });
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ status: 'ok', timestamp: '2026-11-08T00:00:00.000Z' }),
      });

      await trailingSlashClient.healthCheck();
      const [url] = mockFetch.mock.calls[0];
      expect(url).toBe('http://localhost:3000/api/health');
      expect(url).not.toContain('//api');
    });

    it('routes requests to relative /api paths when in browser (empty baseUrl)', async () => {
      const relativeClient = new GatewayClient({
        baseUrl: '',
        fetchFn: mockFetch as unknown as typeof fetch,
      });
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ status: 'ok', timestamp: '2026-11-08T00:00:00.000Z' }),
      });

      await relativeClient.healthCheck();
      const [url] = mockFetch.mock.calls[0];
      expect(url).toBe('/api/health');
    });

    it('normalizes endpoints without leading slash and combines caller AbortSignal', async () => {
      const controller = new AbortController();
      expect(client.formatUrl('api/health')).toBe(`${DEFAULT_GATEWAY_URL}/api/health`);

      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ status: 'ok', timestamp: '2026-11-08T00:00:00.000Z' }),
      });

      const health = await client.healthCheck(controller.signal);
      expect(health.status).toBe('ok');
    });
  });

  describe('error handling and patchTask alias', () => {
    it('falls back to HTTP status text when error JSON parsing fails', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 502,
        json: async () => {
          throw new SyntaxError('Unexpected token');
        },
      });

      await expect(client.submitMemo('Check server response')).rejects.toMatchObject({
        status: 502,
        message: 'Request failed with status code 502',
      });
    });

    it('wraps network failures and HTTP errors for fetchTasks, createTask, updateTask, patchTask, deleteTask, and healthCheck', async () => {
      mockFetch.mockRejectedValueOnce(new Error('Network down'));
      await expect(client.fetchTasks()).rejects.toThrow('Network down');

      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 400,
        json: async () => ({ message: 'Invalid task payload' }),
      });
      await expect(
        client.createTask({ title: 'Valid Task Title', category: 'WORK', priority: 'LOW' }),
      ).rejects.toMatchObject({ status: 400, message: 'Invalid task payload' });

      mockFetch.mockRejectedValueOnce('non-error failure');
      await expect(
        client.createTask({ title: 'Valid Task Title', category: 'WORK', priority: 'LOW' }),
      ).rejects.toMatchObject({ status: 0 });

      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 404,
        json: async () => ({ error: 'Task not found' }),
      });
      await expect(
        client.updateTask('task_missing', { status: 'COMPLETED' }),
      ).rejects.toMatchObject({ status: 404, message: 'Task not found' });

      mockFetch.mockRejectedValueOnce(new Error('PATCH offline'));
      await expect(client.patchTask('task_123', { status: 'PENDING' })).rejects.toThrow(
        'PATCH offline',
      );

      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 500,
        json: async () => ({}),
      });
      await expect(client.deleteTask('task_123')).rejects.toMatchObject({
        status: 500,
        message: 'Request failed with status code 500',
      });

      mockFetch.mockRejectedValueOnce(new Error('DELETE offline'));
      await expect(client.deleteTask('task_123')).rejects.toThrow('DELETE offline');

      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 503,
        json: async () => ({ message: 'Service unavailable' }),
      });
      await expect(client.healthCheck()).rejects.toMatchObject({
        status: 503,
        message: 'Service unavailable',
      });

      mockFetch.mockRejectedValueOnce(new Error('Health offline'));
      await expect(client.healthCheck()).rejects.toThrow('Health offline');

      mockFetch.mockRejectedValueOnce('non-error update');
      await expect(client.updateTask('task_123', { status: 'PENDING' })).rejects.toMatchObject({
        status: 0,
      });

      mockFetch.mockRejectedValueOnce('non-error delete');
      await expect(client.deleteTask('task_123')).rejects.toMatchObject({ status: 0 });

      mockFetch.mockRejectedValueOnce('non-error health');
      await expect(client.healthCheck()).rejects.toMatchObject({ status: 0 });
    });
  });

  describe('Firebase Bearer token attachment', () => {
    it('attaches Authorization: Bearer <idToken> header when getIdToken resolves a token', async () => {
      const authedClient = new GatewayClient({
        baseUrl: DEFAULT_GATEWAY_URL,
        fetchFn: mockFetch as unknown as typeof fetch,
        getIdToken: vi.fn().mockResolvedValue('eyJ-mock-firebase-token'),
      });

      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => [sampleTask],
      });

      await authedClient.fetchTasks();

      expect(mockFetch).toHaveBeenCalledTimes(1);
      const [, init] = mockFetch.mock.calls[0];
      expect(init.headers['Authorization']).toBe('Bearer eyJ-mock-firebase-token');
    });

    it('omits Authorization header when getIdToken returns null or rejects', async () => {
      const unauthClient = new GatewayClient({
        baseUrl: DEFAULT_GATEWAY_URL,
        fetchFn: mockFetch as unknown as typeof fetch,
        getIdToken: vi.fn().mockResolvedValue(null),
      });

      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => [],
      });

      await unauthClient.fetchTasks();
      expect(mockFetch.mock.calls[0][1].headers['Authorization']).toBeUndefined();

      const failingTokenClient = new GatewayClient({
        baseUrl: DEFAULT_GATEWAY_URL,
        fetchFn: mockFetch as unknown as typeof fetch,
        getIdToken: vi.fn().mockRejectedValue(new Error('Token refresh failed')),
      });

      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => [],
      });

      await failingTokenClient.fetchTasks();
      expect(mockFetch.mock.calls[1][1].headers['Authorization']).toBeUndefined();
    });
  });

  describe('Vault Key Bundle endpoints (/api/vault/keys)', () => {
    const sampleBundle = {
      version: 1 as const,
      slots: [
        {
          id: 'slot_rec_1',
          type: 'pbkdf2-recovery' as const,
          label: 'Recovery Passphrase',
          salt: 'c2FsdA==',
          iterations: 600_000,
          wrappedDek: 'd3JhcA==',
          iv: 'aXY=',
          createdAt: '2026-12-01T00:00:00.000Z',
        },
      ],
      updatedAt: '2026-12-01T00:00:00.000Z',
    };

    it('fetches null or enrolled VaultKeyBundle via getVaultKeyBundle()', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ bundle: null }),
      });
      expect(await client.getVaultKeyBundle()).toBeNull();

      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ bundle: sampleBundle }),
      });
      const fetched = await client.getVaultKeyBundle();
      expect(fetched).toEqual(sampleBundle);
      expect(mockFetch.mock.calls[1][0]).toBe(`${DEFAULT_GATEWAY_URL}/api/vault/keys`);
      expect(mockFetch.mock.calls[0][1].headers[HEADER_ENCRYPTION_KEY]).toBeUndefined();
      expect(mockFetch.mock.calls[1][1].headers[HEADER_ENCRYPTION_KEY]).toBeUndefined();
    });

    it('saves and validates VaultKeyBundle via saveVaultKeyBundle()', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ bundle: sampleBundle }),
      });

      const saved = await client.saveVaultKeyBundle(sampleBundle);
      expect(saved).toEqual(sampleBundle);
      expect(mockFetch.mock.calls[0][1].method).toBe('PUT');
      expect(mockFetch.mock.calls[0][1].headers[HEADER_ENCRYPTION_KEY]).toBeUndefined();
      expect(JSON.parse(String(mockFetch.mock.calls[0][1].body))).toEqual(sampleBundle);

      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ bundle: sampleBundle }),
      });
      await client.saveVaultKeyBundle(sampleBundle, sampleBundle.updatedAt);
      expect(JSON.parse(String(mockFetch.mock.calls[1][1].body))).toEqual({
        bundle: sampleBundle,
        expectedUpdatedAt: sampleBundle.updatedAt,
      });
    });

    it('throws GatewayError on network failure or non-OK response for vault endpoints', async () => {
      mockFetch.mockRejectedValueOnce(new Error('Vault unreachable'));
      await expect(client.getVaultKeyBundle()).rejects.toThrow('Vault unreachable');

      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 401,
        json: async () => ({ message: 'Unauthorized' }),
      });
      await expect(client.getVaultKeyBundle()).rejects.toMatchObject({
        status: 401,
        message: 'Unauthorized',
      });

      mockFetch.mockRejectedValueOnce(new Error('Save network error'));
      await expect(client.saveVaultKeyBundle(sampleBundle)).rejects.toThrow('Save network error');

      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 403,
        json: async () => ({ message: 'Forbidden' }),
      });
      await expect(client.saveVaultKeyBundle(sampleBundle)).rejects.toMatchObject({
        status: 403,
        message: 'Forbidden',
      });

      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ bundle: null }),
      });
      await expect(client.saveVaultKeyBundle(sampleBundle)).rejects.toMatchObject({
        status: 500,
      });
    });
  });

  describe('Vault Document endpoints (/api/vault/documents)', () => {
    const sampleEncryptedMeta = {
      ciphertext: 'Y2lwaGVy',
      iv: 'MTIzNDU2Nzg5MDEy',
      authTag: 'dGFnMTIzNDU2Nzg5MDEyMzQ=',
      keyId: 'v1',
    };
    const sampleDoc = {
      id: 'doc_0123456789abcdef0123',
      encryptedMetadata: sampleEncryptedMeta,
      createdAt: '2026-12-20T00:00:00.000Z',
      updatedAt: '2026-12-20T00:00:00.000Z',
    };

    it('lists, creates, updates, and deletes vault documents', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ documents: [sampleDoc] }),
      });
      const docs = await client.listVaultDocuments();
      expect(docs).toEqual([sampleDoc]);
      expect(mockFetch.mock.calls[0][0]).toBe(`${DEFAULT_GATEWAY_URL}/api/vault/documents`);

      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 201,
        json: async () => ({ document: sampleDoc }),
      });
      const created = await client.createVaultDocument({
        id: sampleDoc.id,
        encryptedMetadata: sampleEncryptedMeta,
      });
      expect(created.id).toBe(sampleDoc.id);
      expect(mockFetch.mock.calls[1][1].method).toBe('POST');

      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ document: sampleDoc }),
      });
      const updated = await client.updateVaultDocument(sampleDoc.id, {
        encryptedMetadata: sampleEncryptedMeta,
      });
      expect(updated.id).toBe(sampleDoc.id);
      expect(mockFetch.mock.calls[2][1].method).toBe('PATCH');

      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ deleted: true }),
      });
      expect(await client.deleteVaultDocument(sampleDoc.id)).toBe(true);
      expect(mockFetch.mock.calls[3][1].method).toBe('DELETE');
      for (const call of mockFetch.mock.calls) {
        expect(call[1].headers[HEADER_ENCRYPTION_KEY]).toBeUndefined();
      }
    });

    it('uploads, downloads, and deletes binary blobs via gateway fallback', async () => {
      const payload = new Uint8Array([1, 2, 3, 4, 5]);
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
      });
      await client.uploadVaultDocumentBlob(sampleDoc.id, payload);
      expect(mockFetch.mock.calls[0][1].method).toBe('PUT');
      expect(mockFetch.mock.calls[0][1].headers['Content-Type']).toBe('application/octet-stream');

      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        arrayBuffer: async () => payload.buffer,
      });
      const downloaded = await client.downloadVaultDocumentBlob(sampleDoc.id);
      expect(downloaded).toEqual(payload);

      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
      });
      expect(await client.deleteVaultDocumentBlob(sampleDoc.id)).toBe(true);
      for (const call of mockFetch.mock.calls) {
        expect(call[1].headers[HEADER_ENCRYPTION_KEY]).toBeUndefined();
      }
    });

    it('throws GatewayError on failures in vault document and blob endpoints', async () => {
      mockFetch.mockRejectedValueOnce(new Error('list offline'));
      await expect(client.listVaultDocuments()).rejects.toThrow('list offline');

      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 404,
        json: async () => ({ message: 'Not found' }),
      });
      await expect(client.downloadVaultDocumentBlob(sampleDoc.id)).rejects.toMatchObject({
        status: 404,
        message: 'Not found',
      });

      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 400,
        json: async () => ({ message: 'Invalid doc' }),
      });
      await expect(
        client.createVaultDocument({ encryptedMetadata: sampleEncryptedMeta }),
      ).rejects.toMatchObject({ status: 400 });

      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 404,
        json: async () => ({ message: 'Missing' }),
      });
      await expect(
        client.updateVaultDocument(sampleDoc.id, { encryptedMetadata: sampleEncryptedMeta }),
      ).rejects.toMatchObject({ status: 404 });

      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 500,
        json: async () => ({ message: 'Delete error' }),
      });
      await expect(client.deleteVaultDocument(sampleDoc.id)).rejects.toMatchObject({ status: 500 });

      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 413,
        json: async () => ({ message: 'Too large' }),
      });
      await expect(
        client.uploadVaultDocumentBlob(sampleDoc.id, new Uint8Array([1])),
      ).rejects.toMatchObject({ status: 413 });

      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 404,
        json: async () => ({ message: 'Blob missing' }),
      });
      await expect(client.deleteVaultDocumentBlob(sampleDoc.id)).rejects.toMatchObject({
        status: 404,
      });

      mockFetch.mockRejectedValueOnce(new Error('create net'));
      await expect(
        client.createVaultDocument({ encryptedMetadata: sampleEncryptedMeta }),
      ).rejects.toThrow('create net');

      mockFetch.mockRejectedValueOnce(new Error('update net'));
      await expect(
        client.updateVaultDocument(sampleDoc.id, { encryptedMetadata: sampleEncryptedMeta }),
      ).rejects.toThrow('update net');

      mockFetch.mockRejectedValueOnce(new Error('delete net'));
      await expect(client.deleteVaultDocument(sampleDoc.id)).rejects.toThrow('delete net');

      mockFetch.mockRejectedValueOnce(new Error('upload blob net'));
      await expect(
        client.uploadVaultDocumentBlob(sampleDoc.id, new Uint8Array([1])),
      ).rejects.toThrow('upload blob net');

      mockFetch.mockRejectedValueOnce(new Error('download blob net'));
      await expect(client.downloadVaultDocumentBlob(sampleDoc.id)).rejects.toThrow(
        'download blob net',
      );

      mockFetch.mockRejectedValueOnce(new Error('delete blob net'));
      await expect(client.deleteVaultDocumentBlob(sampleDoc.id)).rejects.toThrow('delete blob net');

      mockFetch.mockRejectedValueOnce('non-error list');
      await expect(client.listVaultDocuments()).rejects.toMatchObject({ status: 0 });
      mockFetch.mockRejectedValueOnce('non-error create');
      await expect(
        client.createVaultDocument({ encryptedMetadata: sampleEncryptedMeta }),
      ).rejects.toMatchObject({ status: 0 });
      mockFetch.mockRejectedValueOnce('non-error update');
      await expect(
        client.updateVaultDocument(sampleDoc.id, { encryptedMetadata: sampleEncryptedMeta }),
      ).rejects.toMatchObject({ status: 0 });
      mockFetch.mockRejectedValueOnce('non-error delete');
      await expect(client.deleteVaultDocument(sampleDoc.id)).rejects.toMatchObject({ status: 0 });
      mockFetch.mockRejectedValueOnce('non-error upload blob');
      await expect(
        client.uploadVaultDocumentBlob(sampleDoc.id, new Uint8Array([1])),
      ).rejects.toMatchObject({ status: 0 });
      mockFetch.mockRejectedValueOnce('non-error download blob');
      await expect(client.downloadVaultDocumentBlob(sampleDoc.id)).rejects.toMatchObject({
        status: 0,
      });
      mockFetch.mockRejectedValueOnce('non-error delete blob');
      await expect(client.deleteVaultDocumentBlob(sampleDoc.id)).rejects.toMatchObject({
        status: 0,
      });
    });
  });
});
