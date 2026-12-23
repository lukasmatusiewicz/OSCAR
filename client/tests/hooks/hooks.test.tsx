import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { usePrivacyShield } from '../../src/hooks/usePrivacyShield';
import { useTasks } from '../../src/hooks/useTasks';
import { ClientCryptoService } from '../../src/services/ClientCryptoService';
import { gatewayClient } from '../../src/services/GatewayClient';
import { TaskEntity } from '@oscar/shared';

describe('Reactive State Hooks', () => {
  beforeEach(() => {
    ClientCryptoService.initializeSessionKey();
  });

  afterEach(() => {
    ClientCryptoService.logout();
  });

  describe('usePrivacyShield', () => {
    it('manages key state, telemetry aggregation, and risk escalation', () => {
      const { result } = renderHook(() => usePrivacyShield());

      expect(result.current.hasActiveKey).toBe(true);
      expect(result.current.totalTokensMasked).toBe(0);
      expect(result.current.sessionRiskLevel).toBe('NONE');

      act(() => {
        result.current.recordMaskedTokens([{ type: 'EMAIL' }, { type: 'PHONE' }]);
      });

      expect(result.current.totalTokensMasked).toBe(2);
      expect(result.current.tokensByType.EMAIL).toBe(1);
      expect(result.current.tokensByType.PHONE).toBe(1);

      // Record high sensitivity token
      act(() => {
        result.current.recordMaskedTokens([{ type: 'SECRET_KEY' }]);
      });

      expect(result.current.totalTokensMasked).toBe(3);
      expect(result.current.sessionRiskLevel).toBe('HIGH');

      // Logout and zero
      act(() => {
        result.current.logoutAndZeroKey();
      });

      expect(result.current.hasActiveKey).toBe(false);
      expect(ClientCryptoService.hasSessionKey()).toBe(false);

      // Test zero-tokens early return
      act(() => {
        result.current.recordMaskedTokens([]);
      });
      expect(result.current.totalTokensMasked).toBe(3);
    });

    it('calculates MEDIUM risk level when financial tokens are present without secret keys', () => {
      const { result } = renderHook(() => usePrivacyShield());

      act(() => {
        result.current.recordMaskedTokens([{ type: 'IBAN' }, { type: 'AMOUNT_MONEY' }]);
      });

      expect(result.current.sessionRiskLevel).toBe('MEDIUM');
      expect(result.current.totalTokensMasked).toBe(2);
    });

    it('tracks CUSTOMER_ID in tokensByType and escalates single CUSTOMER_ID to MEDIUM risk', () => {
      const { result } = renderHook(() => usePrivacyShield());

      expect(result.current.tokensByType.CUSTOMER_ID).toBe(0);

      act(() => {
        result.current.recordMaskedTokens([{ type: 'CUSTOMER_ID' }]);
      });

      expect(result.current.tokensByType.CUSTOMER_ID).toBe(1);
      expect(result.current.totalTokensMasked).toBe(1);
      expect(result.current.sessionRiskLevel).toBe('MEDIUM');
    });
  });

  describe('useTasks', () => {
    it('stores tasks, updates statuses, updates priorities, and toggles subtasks', async () => {
      const { result } = renderHook(() => useTasks());

      const sampleTask: TaskEntity = {
        id: 'task_001_mock_id_1234567',
        memoId: 'memo_001_mock_id_1234567',
        userId: 'usr_001_mock_id_1234567',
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
        tags: ['test'],
        provenance: 'GEMINI_FLASH',
        modelVersion: 'gemini-2.5',
        createdAt: '2026-11-08T00:00:00.000Z',
        updatedAt: '2026-11-08T00:00:00.000Z',
      };

      act(() => {
        result.current.addTask(sampleTask, {
          title: 'Decrypted Title',
          summary: 'Decrypted Summary',
          subtasks: [{ title: 'Subtask 1', completed: false }],
        });
      });

      expect(result.current.tasks.length).toBe(1);
      expect(result.current.decryptedPayloads['task_001_mock_id_1234567'].title).toBe(
        'Decrypted Title',
      );
      expect(result.current.draftsCount).toBe(1);

      act(() => {
        result.current.updateTaskStatus('task_001_mock_id_1234567', 'COMPLETED');
      });
      expect(result.current.tasks[0].status).toBe('COMPLETED');
      expect(result.current.draftsCount).toBe(0);

      act(() => {
        result.current.updateTaskPriority('task_001_mock_id_1234567', 'URGENT');
      });
      expect(result.current.tasks[0].priority).toBe('URGENT');

      act(() => {
        result.current.toggleSubtask('task_001_mock_id_1234567', 0, true);
        result.current.toggleSubtask('non_existent_task', 0, true);
        result.current.toggleSubtask('task_001_mock_id_1234567', 99, true);
        result.current.updateTaskStatus('non_existent_task', 'COMPLETED');
        result.current.updateTaskPriority('non_existent_task', 'URGENT');
      });
      expect(
        result.current.decryptedPayloads['task_001_mock_id_1234567'].subtasks[0].completed,
      ).toBe(true);

      // Add task with encrypted payload directly (HKDF task subkey) and auto-decrypt
      const taskSubkey = await ClientCryptoService.deriveTaskSubkey();
      const autoEncrypted = await ClientCryptoService.encrypt(
        {
          title: 'Auto Decrypted Task',
          summary: 'Decrypted automatically on arrival',
          subtasks: [{ title: 'Verify auto decryption', completed: false }],
        },
        taskSubkey,
      );
      ClientCryptoService.zeroKey(taskSubkey);

      const autoTask: TaskEntity = {
        ...sampleTask,
        id: 'task_002_auto_decrypt',
        encryptedPayload: autoEncrypted,
      };

      await act(async () => {
        result.current.addTask(autoTask);
      });

      expect(result.current.tasks.length).toBe(2);

      // Test updateTaskPayload with tags and category
      const patchSpy = vi
        .spyOn(gatewayClient, 'patchTask')
        .mockResolvedValue({ ...sampleTask, category: 'OTHER', tags: ['cat:READING'] });
      act(() => {
        result.current.updateTaskPayload(
          'task_001_mock_id_1234567',
          {
            title: 'Modified Title',
            summary: 'Modified Summary',
            subtasks: [{ title: 'Updated subtask', completed: true }],
            location: 'Office 301',
            contactPerson: 'Jane Doe',
            amount: '1000 EUR',
            scheduledTime: '2026-11-20',
          },
          { category: 'OTHER', tags: ['cat:READING'] },
        );
      });
      await waitFor(() => {
        expect(patchSpy).toHaveBeenCalledWith(
          'task_001_mock_id_1234567',
          expect.objectContaining({
            category: 'OTHER',
            tags: ['cat:READING'],
          }),
        );
      });
      patchSpy.mockRestore();
      expect(result.current.decryptedPayloads['task_001_mock_id_1234567'].title).toBe(
        'Modified Title',
      );
      expect(result.current.decryptedPayloads['task_001_mock_id_1234567'].location).toBe(
        'Office 301',
      );
      expect(result.current.decryptedPayloads['task_001_mock_id_1234567'].contactPerson).toBe(
        'Jane Doe',
      );
      const updatedTask1 = result.current.tasks.find((t) => t.id === 'task_001_mock_id_1234567');
      expect(updatedTask1?.tags).toEqual(['cat:READING']);
      expect(updatedTask1).not.toHaveProperty('location');
      expect(updatedTask1).not.toHaveProperty('contactPerson');

      // Test deleteTask
      const deleteSpy = vi.spyOn(gatewayClient, 'deleteTask').mockResolvedValue(true);
      act(() => {
        result.current.deleteTask('task_001_mock_id_1234567');
      });
      expect(result.current.tasks.some((t) => t.id === 'task_001_mock_id_1234567')).toBe(false);
      expect(result.current.decryptedPayloads['task_001_mock_id_1234567']).toBeUndefined();
      expect(deleteSpy).toHaveBeenCalledWith('task_001_mock_id_1234567');
      deleteSpy.mockRestore();

      act(() => {
        result.current.clearDecryptedPayloads();
      });
      expect(result.current.decryptedPayloads['task_001_mock_id_1234567']).toBeUndefined();
    });
  });

  describe('useTasks extended branch coverage', () => {
    it('decrypts task asynchronously when added without decrypted payload', async () => {
      const { result } = renderHook(() => useTasks());

      const taskSubkey = await ClientCryptoService.deriveTaskSubkey();
      const encPayload = await ClientCryptoService.encrypt(
        {
          title: 'Auto Decrypted Task',
          summary: 'Decrypted automatically on add',
          subtasks: [{ title: 'Subtask auto', completed: false }],
        },
        taskSubkey,
      );
      ClientCryptoService.zeroKey(taskSubkey);

      const task: TaskEntity = {
        id: 'task_auto_dec_123',
        memoId: 'memo_auto_dec_123',
        userId: 'usr_mock_session_active',
        encryptedPayload: encPayload,
        category: 'WORK',
        priority: 'MEDIUM',
        status: 'DRAFT',
        scheduledDate: null,
        tags: [],
        provenance: 'GEMINI_FLASH',
        modelVersion: 'gemini-2.5-flash-001',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      await act(async () => {
        result.current.addTask(task);
      });

      await waitFor(() => {
        expect(result.current.decryptedPayloads['task_auto_dec_123']).toBeDefined();
        expect(result.current.decryptedPayloads['task_auto_dec_123']?.title).toBe(
          'Auto Decrypted Task',
        );
      });
    });

    it('deletes task from state and invokes gatewayClient.deleteTask', async () => {
      const deleteSpy = vi.spyOn(gatewayClient, 'deleteTask').mockResolvedValueOnce(true);
      const { result } = renderHook(() => useTasks());

      const encPayload = await ClientCryptoService.encrypt({
        title: 'Task To Delete',
        summary: 'To be removed',
        subtasks: [],
      });

      const task: TaskEntity = {
        id: 'task_delete_target_123',
        memoId: 'memo_del',
        userId: 'usr_mock',
        encryptedPayload: encPayload,
        category: 'WORK',
        priority: 'LOW',
        status: 'PENDING',
        scheduledDate: null,
        tags: [],
        provenance: 'DETERMINISTIC_FALLBACK',
        modelVersion: 'rule-based-v1',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      act(() => {
        result.current.addTask(task, {
          title: 'Task To Delete',
          summary: 'To be removed',
          subtasks: [],
        });
      });

      expect(result.current.tasks.some((t) => t.id === 'task_delete_target_123')).toBe(true);

      act(() => {
        result.current.deleteTask('task_delete_target_123');
      });

      expect(result.current.tasks.some((t) => t.id === 'task_delete_target_123')).toBe(false);
      expect(result.current.decryptedPayloads['task_delete_target_123']).toBeUndefined();
      expect(deleteSpy).toHaveBeenCalledWith('task_delete_target_123');
      deleteSpy.mockRestore();
    });

    it('handles local-only status/priority/delete without gateway calls and surfaces delete syncError', async () => {
      const updateSpy = vi.spyOn(gatewayClient, 'updateTask').mockRejectedValue(new Error('offline'));
      const deleteSpy = vi
        .spyOn(gatewayClient, 'deleteTask')
        .mockRejectedValueOnce(new Error('Delete gateway failed'));

      const { result } = renderHook(() => useTasks());
      const makeMock = (id: string): TaskEntity => ({
        id,
        memoId: `memo_${id}`,
        userId: 'usr_mock',
        encryptedPayload: {
          ciphertext: 'AAAA',
          iv: 'AAAAAAAAAAAAAAAA',
          authTag: 'AAAAAAAAAAAAAAAAAAAAAA==',
          keyId: 'v1',
        },
        category: 'WORK',
        priority: 'LOW',
        status: 'PENDING',
        scheduledDate: null,
        tags: [],
        provenance: 'DETERMINISTIC_FALLBACK',
        modelVersion: 'rule-based-v1',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });

      act(() => {
        result.current.addTask(
          makeMock('task_local_only_1'),
          { title: 'Local', summary: 'S', subtasks: [] },
          { isLocalOnly: true },
        );
        result.current.addTask(makeMock('task_remote_del_1'), {
          title: 'Remote',
          summary: 'S',
          subtasks: [],
        });
      });

      act(() => {
        result.current.updateTaskStatus('task_local_only_1', 'COMPLETED');
        result.current.updateTaskPriority('task_local_only_1', 'HIGH');
        result.current.deleteTask('task_local_only_1');
      });

      expect(result.current.localOnlyIds['task_local_only_1']).toBeUndefined();
      expect(updateSpy).not.toHaveBeenCalled();

      act(() => {
        result.current.deleteTask('task_remote_del_1');
      });

      await waitFor(() => {
        expect(result.current.syncError).toBe('Delete gateway failed');
      });
      expect(deleteSpy).toHaveBeenCalledWith('task_remote_del_1');

      act(() => {
        result.current.clearSyncError();
      });
      expect(result.current.syncError).toBeNull();

      // Priority sync success path + delete of unsynced/undecryptable task
      updateSpy.mockResolvedValueOnce(makeMock('task_unsynced_del'));
      updateSpy.mockRejectedValueOnce(new Error('fail'));
      deleteSpy.mockResolvedValueOnce(true);

      act(() => {
        result.current.addTask(makeMock('task_unsynced_del'));
      });
      await waitFor(() => {
        expect(result.current.undecryptableIds['task_unsynced_del']).toBe(true);
      });
      act(() => {
        result.current.updateTaskPriority('task_unsynced_del', 'HIGH');
      });
      act(() => {
        result.current.updateTaskStatus('task_unsynced_del', 'IN_PROGRESS');
      });
      await waitFor(() => {
        expect(result.current.unsyncedIds['task_unsynced_del']).toBe(true);
      });
      act(() => {
        result.current.deleteTask('task_unsynced_del');
      });
      expect(result.current.undecryptableIds['task_unsynced_del']).toBeUndefined();
      expect(result.current.unsyncedIds['task_unsynced_del']).toBeUndefined();

      updateSpy.mockRestore();
      deleteSpy.mockRestore();
    });

    it('clears undecryptable state on empty task list and surfaces fetch error with non-Error throw', async () => {
      const fetchSpy = vi.spyOn(gatewayClient, 'fetchTasks').mockRejectedValueOnce('raw fetch err');
      const { result } = renderHook(() => useTasks([], true));

      await act(async () => {
        await result.current.fetchTasks();
      });
      expect(result.current.fetchError).toBe('Failed to fetch tasks from gateway');
      expect(result.current.undecryptableIds).toEqual({});
      fetchSpy.mockRestore();
    });

    it('decrypts server-encrypted task payloads with HKDF task subkey and re-encrypts with task subkey on updateTaskPayload', async () => {
      const taskSubkey = await ClientCryptoService.deriveTaskSubkey();
      const serverEncrypted = await ClientCryptoService.encrypt(
        {
          title: 'HKDF Server Task',
          summary: 'Encrypted with derived task subkey',
          subtasks: [{ title: 'Subtask 1', completed: false }],
        },
        taskSubkey,
      );

      // Raw Vault DEK MUST NOT decrypt the task payload
      await expect(ClientCryptoService.decrypt(serverEncrypted)).rejects.toThrow();

      const task: TaskEntity = {
        id: 'task_hkdf_subkey_001',
        memoId: 'memo_hkdf_subkey_001',
        userId: 'usr_mock',
        encryptedPayload: serverEncrypted,
        category: 'WORK',
        priority: 'HIGH',
        status: 'PENDING',
        scheduledDate: null,
        tags: ['hkdf'],
        provenance: 'GEMINI_FLASH',
        modelVersion: 'gemini-2.5-flash-001',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      const patchSpy = vi.spyOn(gatewayClient, 'patchTask').mockResolvedValueOnce(task);
      const { result } = renderHook(() => useTasks([task]));

      await waitFor(() => {
        expect(result.current.decryptedPayloads['task_hkdf_subkey_001']?.title).toBe(
          'HKDF Server Task',
        );
      });
      expect(result.current.undecryptableIds['task_hkdf_subkey_001']).toBeUndefined();

      act(() => {
        result.current.updateTaskPayload('task_hkdf_subkey_001', {
          title: 'HKDF Updated Task',
          summary: 'Re-encrypted with task subkey',
          subtasks: [{ title: 'Subtask 1', completed: true }],
        });
      });

      await waitFor(() => {
        const updatedTask = result.current.tasks.find((t) => t.id === 'task_hkdf_subkey_001');
        expect(updatedTask?.encryptedPayload.ciphertext).not.toBe(serverEncrypted.ciphertext);
      });

      const updatedPayload = result.current.tasks.find(
        (t) => t.id === 'task_hkdf_subkey_001',
      )!.encryptedPayload;
      // Re-encrypted payload must decrypt with HKDF task subkey, NOT raw DEK
      const decWithSubkey = await ClientCryptoService.decrypt<{ title: string }>(
        updatedPayload,
        taskSubkey,
      );
      expect(decWithSubkey.title).toBe('HKDF Updated Task');
      await expect(ClientCryptoService.decrypt(updatedPayload)).rejects.toThrow();

      ClientCryptoService.zeroKey(taskSubkey);
      patchSpy.mockRestore();
    });

    it('handles updateTaskPayload error and re-decrypts when session key becomes active', async () => {
      const patchSpy = vi
        .spyOn(gatewayClient, 'patchTask')
        .mockRejectedValue(new Error('Patch failed'));
      const updateSpy = vi
        .spyOn(gatewayClient, 'updateTask')
        .mockRejectedValue(new Error('Patch failed'));
      ClientCryptoService.logout();

      const { result, rerender } = renderHook(({ hasKey }) => useTasks([], hasKey), {
        initialProps: { hasKey: false },
      });

      const task: TaskEntity = {
        id: 'task_redec_123',
        memoId: 'memo_redec_123',
        userId: 'usr_mock',
        encryptedPayload: {
          ciphertext: 'AAAA',
          iv: 'AAAAAAAAAAAAAAAA',
          authTag: 'AAAAAAAAAAAAAAAAAAAAAA==',
          keyId: 'v1',
        },
        category: 'WORK',
        priority: 'LOW',
        status: 'PENDING',
        scheduledDate: null,
        tags: [],
        provenance: 'DETERMINISTIC_FALLBACK',
        modelVersion: 'rule-based-v1',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      act(() => {
        result.current.addTask(task);
      });
      expect(result.current.undecryptableIds['task_redec_123']).toBeUndefined();

      ClientCryptoService.initializeSessionKey();
      rerender({ hasKey: true });

      await waitFor(() => {
        expect(result.current.undecryptableIds['task_redec_123']).toBe(true);
      });

      act(() => {
        result.current.updateTaskPayload('task_redec_123', {
          title: 'Patched Title',
          summary: 'Patched Summary',
          subtasks: [{ title: 'Subtask', completed: false }],
          scheduledDate: '2026-12-30',
        });
      });

      act(() => {
        result.current.updateTaskStatus('task_redec_123', 'PENDING');
      });
      await waitFor(() => {
        expect(result.current.syncError).toBe('Patch failed');
      });
      patchSpy.mockRestore();
      updateSpy.mockRestore();

      // Clear unsynced via successful PATCH on a task that is already unsynced
      const patchOkSpy = vi.spyOn(gatewayClient, 'updateTask').mockResolvedValueOnce(task);
      act(() => {
        result.current.updateTaskStatus('task_redec_123', 'IN_PROGRESS');
      });
      await waitFor(() => {
        expect(result.current.unsyncedIds['task_redec_123']).toBeUndefined();
      });
      patchOkSpy.mockRestore();

      // Test addTask WITH decrypted payload clearing previous undecryptable error
      act(() => {
        result.current.addTask(
          { ...task, id: 'task_redec_123' },
          { title: 'Cleared', summary: 'Cleared summary', subtasks: [] },
        );
      });
      expect(result.current.undecryptableIds['task_redec_123']).toBeUndefined();

      // Test addTask without decrypted payload clearing previous undecryptable error on decryption success
      const okSubkey = await ClientCryptoService.deriveTaskSubkey();
      const encOk = await ClientCryptoService.encrypt(
        {
          title: 'OK',
          summary: 'OK summary',
          subtasks: [],
        },
        okSubkey,
      );
      ClientCryptoService.zeroKey(okSubkey);
      act(() => {
        result.current.addTask({
          ...task,
          id: 'task_redec_123',
          encryptedPayload: encOk,
        });
      });
      await waitFor(() => {
        expect(result.current.undecryptableIds['task_redec_123']).toBeUndefined();
      });

      // Test deleteTask non-Error rejection & fetchTasks merging localOnly task
      const fetchSpy = vi.spyOn(gatewayClient, 'fetchTasks').mockResolvedValueOnce([]);
      const deleteSpy = vi.spyOn(gatewayClient, 'deleteTask').mockRejectedValueOnce('raw delete err');
      act(() => {
        result.current.addTask(
          { ...task, id: 'task_local_keep_1' },
          { title: 'Local', summary: 'Summary', subtasks: [] },
          { isLocalOnly: true },
        );
      });
      await act(async () => {
        await result.current.fetchTasks();
      });
      expect(result.current.tasks.some((t) => t.id === 'task_local_keep_1')).toBe(true);
      act(() => {
        result.current.deleteTask('task_redec_123');
      });
      await waitFor(() => {
        expect(result.current.syncError).toBe('Failed to delete task on gateway');
      });
      fetchSpy.mockRestore();
      deleteSpy.mockRestore();
    });
  });
});
