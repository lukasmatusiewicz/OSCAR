import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, renderHook, act } from '@testing-library/react';
import { TaskCard } from '../../src/components/organisms/TaskCard';
import { useTasks } from '../../src/hooks/useTasks';
import { GatewayClient, gatewayClient } from '../../src/services/GatewayClient';
import { ClientCryptoService } from '../../src/services/ClientCryptoService';
import { App } from '../../src/App';
import { TaskEntity } from '@oscar/shared';

const makeTask = (id: string, overrides: Partial<TaskEntity> = {}): TaskEntity => ({
  id,
  memoId: `memo_${id}`,
  userId: 'usr_001',
  encryptedPayload: {
    ciphertext: 'AAAA',
    iv: 'AAAAAAAAAAAAAAAA',
    authTag: 'AAAAAAAAAAAAAAAAAAAAAA==',
    keyId: 'v1',
  },
  category: 'WORK',
  priority: 'MEDIUM',
  status: 'PENDING',
  scheduledDate: null,
  tags: ['test'],
  provenance: 'GEMINI_FLASH',
  modelVersion: 'gemini-2.5-flash-001',
  createdAt: '2026-11-13T00:00:00.000Z',
  updatedAt: '2026-11-13T00:00:00.000Z',
  ...overrides,
});

describe('PR 5: Key-Loss UX, Timeouts/Errors, Offline Simulation & F-12', () => {
  beforeEach(() => {
    ClientCryptoService.initializeSessionKey();
  });

  afterEach(() => {
    ClientCryptoService.logout();
    vi.restoreAllMocks();
  });

  describe('TaskCard undecryptable & unsynced states', () => {
    it('shows previous-session-key message and keeps Delete accessible when isUndecryptable is true', () => {
      const handleDelete = vi.fn();
      const task = makeTask('task_undecryptable_1');

      render(
        <TaskCard
          task={task}
          isDecrypted={true}
          isUndecryptable={true}
          onDelete={handleDelete}
        />,
      );

      expect(
        screen.getByText(/cannot decrypt: encrypted with a previous session key \(lost on page reload\)\./i),
      ).toBeInTheDocument();
      expect(
        screen.queryByText(/active session key required to view cleartext/i),
      ).not.toBeInTheDocument();

      const deleteBtn = screen.getByRole('button', { name: /delete task/i });
      expect(deleteBtn).toBeEnabled();
      fireEvent.click(deleteBtn);
      expect(handleDelete).toHaveBeenCalledWith('task_undecryptable_1');
    });

    it('renders Not synced badge when isUnsynced is true', () => {
      const task = makeTask('task_unsynced_1');
      render(
        <TaskCard
          task={task}
          isDecrypted={true}
          isUnsynced={true}
          decryptedPayload={{
            title: 'Local Edit',
            summary: 'Not yet synced',
            subtasks: [{ title: 'Item', completed: false }],
          }}
        />,
      );

      expect(screen.getByTestId('task-unsynced-badge-task_unsynced_1')).toHaveTextContent(
        /not synced/i,
      );
    });
  });

  describe('useTasks undecryptableIds, fetchError, and unsyncedIds', () => {
    it('tracks undecryptableIds on key mismatch and clears on logout/re-evaluation', async () => {
      const encryptedWithOldKey = await ClientCryptoService.encrypt({
        title: 'Old Session Secret',
        summary: 'Encrypted with key 1',
        subtasks: [{ title: 'Step 1', completed: false }],
      });
      ClientCryptoService.logout();
      ClientCryptoService.initializeSessionKey(); // New different key

      const staleTask = makeTask('task_stale_key', { encryptedPayload: encryptedWithOldKey });
      const { result } = renderHook(() => useTasks([staleTask]));

      await waitFor(() => {
        expect(result.current.undecryptableIds['task_stale_key']).toBe(true);
      });

      act(() => {
        result.current.clearDecryptedPayloads();
      });

      expect(result.current.undecryptableIds).toEqual({});
    });

    it('surfaces fetchError on fetchTasks failure and clears on successful retry', async () => {
      const fetchSpy = vi
        .spyOn(gatewayClient, 'fetchTasks')
        .mockRejectedValueOnce(new Error('Gateway timeout (8000ms)'))
        .mockResolvedValueOnce([]);

      const { result } = renderHook(() => useTasks());

      await act(async () => {
        await result.current.fetchTasks();
      });

      expect(result.current.isLoading).toBe(false);
      expect(result.current.fetchError).toBe('Gateway timeout (8000ms)');

      await act(async () => {
        await result.current.fetchTasks();
      });

      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(result.current.fetchError).toBeNull();
    });

    it('marks task in unsyncedIds and sets syncError when mutation fails, then clears on success', async () => {
      const updateSpy = vi
        .spyOn(gatewayClient, 'updateTask')
        .mockRejectedValueOnce(new Error('Network offline'))
        .mockResolvedValueOnce(makeTask('task_sync_1', { status: 'COMPLETED' }));

      const task = makeTask('task_sync_1');
      const { result } = renderHook(() => useTasks());

      act(() => {
        result.current.addTask(task, {
          title: 'Sync Test',
          summary: 'Summary',
          subtasks: [{ title: 'Sub', completed: false }],
        });
      });

      act(() => {
        result.current.updateTaskStatus('task_sync_1', 'IN_PROGRESS');
      });

      await waitFor(() => {
        expect(result.current.unsyncedIds['task_sync_1']).toBe(true);
        expect(result.current.syncError).toBe('Network offline');
      });

      act(() => {
        result.current.updateTaskStatus('task_sync_1', 'COMPLETED');
      });

      await waitFor(() => {
        expect(result.current.unsyncedIds['task_sync_1']).toBeUndefined();
      });
      expect(updateSpy).toHaveBeenCalledTimes(2);
    });
  });

  describe('GatewayClient AbortSignal.timeout(8000)', () => {
    it('attaches an AbortSignal with timeout(8000) to fetch requests', async () => {
      const timeoutSpy = vi.spyOn(AbortSignal, 'timeout');
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => [],
      });

      const client = new GatewayClient({ baseUrl: 'http://localhost:3000', fetchFn: mockFetch });
      await client.fetchTasks();

      expect(timeoutSpy).toHaveBeenCalledWith(8000);
      expect(mockFetch).toHaveBeenCalledTimes(1);
      const [, init] = mockFetch.mock.calls[0];
      expect(init.signal).toBeInstanceOf(AbortSignal);
    });
  });

  describe('App fetchError Retry & TaskCard metadata', () => {
    it('App surfaces fetchError with Retry in Tasks tab', async () => {
      const fetchSpy = vi
        .spyOn(gatewayClient, 'fetchTasks')
        .mockRejectedValueOnce(new Error('503 Service Unavailable'))
        .mockResolvedValueOnce([]);
      vi.spyOn(gatewayClient, 'listVaultDocuments').mockResolvedValue([]);

      render(<App />);

      // R-34: fetchError alert + Retry button in Tasks tab
      fireEvent.click(screen.getByRole('button', { name: /^tasks$/i }));
      await waitFor(() => {
        expect(screen.getByTestId('fetch-error-banner')).toHaveTextContent(
          /503 service unavailable/i,
        );
      });

      fireEvent.click(screen.getByRole('button', { name: /retry/i }));
      await waitFor(() => {
        expect(fetchSpy).toHaveBeenCalledTimes(2);
        expect(screen.queryByTestId('fetch-error-banner')).not.toBeInTheDocument();
      });
    });

    it('TaskCard renders location, contactPerson, and amount from decryptedPayload without outer TaskEntity fields', () => {
      const task = makeTask('task_dec_meta_1');
      render(
        <TaskCard
          task={task}
          decryptedPayload={{
            title: 'Client Audit',
            summary: 'Audit details',
            subtasks: [{ title: 'Verify', completed: false }],
            location: 'Berlin Tech Hub',
            contactPerson: 'Dr. Klaus Schmidt',
            amount: '5000 EUR',
          }}
        />,
      );

      expect(screen.getByTestId('metadata-chip-location')).toHaveTextContent('Berlin Tech Hub');
      expect(screen.getByText(/Dr\. Klaus Schmidt/)).toBeInTheDocument();
      expect(screen.getByTestId('metadata-chip-amount')).toHaveTextContent('5000 EUR');
    });
  });
});
