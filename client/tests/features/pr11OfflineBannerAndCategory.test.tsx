import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, renderHook, act } from '@testing-library/react';
import { TaskCard } from '../../src/components/organisms/TaskCard';
import { useTasks } from '../../src/hooks/useTasks';
import { gatewayClient } from '../../src/services/GatewayClient';
import { ClientCryptoService } from '../../src/services/ClientCryptoService';
import { DecryptedTaskPayload, TaskEntity } from '@oscar/shared';

const makeTask = (id: string, overrides: Partial<TaskEntity> = {}): TaskEntity => ({
  id,
  memoId: 'memo_pr11_test_1',
  userId: 'usr_pr11_test_1',
  encryptedPayload: {
    ciphertext: 'cipher',
    iv: 'iv',
    authTag: 'tag',
    keyId: 'v1',
  },
  category: 'WORK',
  priority: 'MEDIUM',
  status: 'PENDING',
  scheduledDate: null,
  tags: ['test'],
  provenance: 'GEMINI_FLASH',
  modelVersion: 'gemini-2.5-flash',
  createdAt: '2026-11-13T10:00:00.000Z',
  updatedAt: '2026-11-13T10:00:00.000Z',
  ...overrides,
});

const makePayload = (overrides: Partial<DecryptedTaskPayload> = {}): DecryptedTaskPayload => ({
  title: 'Review Q4 budget',
  summary: 'Verify Q4 budget allocations and vendor contracts.',
  subtasks: [{ title: 'Check line items', completed: false }],
  location: null,
  contactPerson: null,
  amount: null,
  scheduledTime: null,
  scheduledDate: null,
  ...overrides,
});

describe('PR 11: Local-Only Guard & Category Edit', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    ClientCryptoService.initializeSessionKey();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    ClientCryptoService.logout();
    window.sessionStorage.clear();
  });

  it('useTasks skips gateway PATCH for local-only tasks and sends category in PATCH for server-backed tasks', async () => {
    const serverTask = makeTask('task_server_1234567890');
    const localTask = makeTask('task_local_12345678901');
    const patchSpy = vi
      .spyOn(gatewayClient, 'patchTask')
      .mockResolvedValue({ ...serverTask, category: 'HEALTH' });

    const { result } = renderHook(() => useTasks([], true));

    act(() => {
      result.current.addTask(serverTask, makePayload(), { isLocalOnly: false });
      result.current.addTask(localTask, makePayload(), { isLocalOnly: true });
    });

    expect(result.current.localOnlyIds[localTask.id]).toBe(true);
    expect(result.current.localOnlyIds[serverTask.id]).toBeUndefined();

    // Update local-only task -> no gateway call
    await act(async () => {
      result.current.updateTaskPayload(localTask.id, makePayload({ title: 'Local Edit' }), {
        category: 'PERSONAL',
      });
    });
    expect(patchSpy).not.toHaveBeenCalled();
    expect(result.current.tasks.find((t) => t.id === localTask.id)?.category).toBe('PERSONAL');

    // Update server-backed task -> PATCH includes category
    await act(async () => {
      result.current.updateTaskPayload(serverTask.id, makePayload({ title: 'Server Edit' }), {
        category: 'HEALTH',
      });
    });
    await waitFor(() => {
      expect(patchSpy).toHaveBeenCalledWith(
        serverTask.id,
        expect.objectContaining({
          title: 'Server Edit',
          category: 'HEALTH',
        }),
      );
    });
    expect(result.current.tasks.find((t) => t.id === serverTask.id)?.category).toBe('HEALTH');
  });

  it('TaskCard edit mode renders category selector with all categories and passes updated category on save', () => {
    const task = makeTask('task_cat_edit_12345678');
    const payload = makePayload();
    const onTaskUpdate = vi.fn();

    render(
      <TaskCard
        task={task}
        decryptedPayload={payload}
        isDecrypted={true}
        onTaskUpdate={onTaskUpdate}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /edit task/i }));

    const categorySelect = screen.getByLabelText(/^category$/i) as HTMLSelectElement;
    expect(categorySelect.value).toBe('WORK');

    const optionValues = Array.from(categorySelect.options).map((o) => o.value);
    expect(optionValues).toEqual(
      expect.arrayContaining(['WORK', 'FINANCE', 'HEALTH', 'PERSONAL', 'OTHER']),
    );

    fireEvent.change(categorySelect, { target: { value: 'HEALTH' } });
    expect(categorySelect.value).toBe('HEALTH');

    fireEvent.click(screen.getByRole('button', { name: /confirm & save task/i }));

    expect(onTaskUpdate).toHaveBeenCalledWith(
      task.id,
      expect.objectContaining({ title: payload.title }),
      { category: 'HEALTH' },
    );
  });
});
