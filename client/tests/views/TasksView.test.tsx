import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { TaskEntity } from '@oscar/shared';
import { TasksView } from '../../src/views/TasksView';
import { ClientCryptoService } from '../../src/services/ClientCryptoService';
import { gatewayClient } from '../../src/services/GatewayClient';

describe('TasksView', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    ClientCryptoService.logout();
    ClientCryptoService.initializeSessionKey();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.sessionStorage.clear();
    ClientCryptoService.logout();
  });

  it('validates and creates a manual zero-AI E2EE task via gatewayClient.createTask', async () => {
    const encryptedPayload = await ClientCryptoService.encrypt({
      title: 'Rotate YubiKey backup',
      summary: 'Verify secondary hardware key in Settings',
      subtasks: [{ title: 'Verify backup key', completed: false }],
    });

    const createdTask: TaskEntity = {
      id: 'task_manual_0123456789ab',
      memoId: 'memo_manual_0123456789ab',
      userId: 'usr_local',
      encryptedPayload,
      category: 'WORK',
      priority: 'HIGH',
      status: 'PENDING',
      scheduledDate: '2026-12-31',
      tags: [],
      provenance: 'DETERMINISTIC_FALLBACK',
      modelVersion: 'manual-v1',
      createdAt: '2026-12-21T10:00:00.000Z',
      updatedAt: '2026-12-21T10:00:00.000Z',
    };

    const createSpy = vi.spyOn(gatewayClient, 'createTask').mockResolvedValueOnce(createdTask);
    const onTaskCreated = vi.fn();

    render(
      <TasksView
        tasks={[]}
        decryptedPayloads={{}}
        hasActiveKey={true}
        onTaskCreated={onTaskCreated}
        onStatusChange={vi.fn()}
        onPriorityChange={vi.fn()}
        onSubtaskToggle={vi.fn()}
        onTaskUpdate={vi.fn()}
        onDelete={vi.fn()}
      />,
    );

    // Validation error on short title
    const form = screen.getByRole('form', { name: /create encrypted task/i });
    fireEvent.change(within(form).getByLabelText(/task title/i), { target: { value: 'ab' } });
    fireEvent.click(within(form).getByTestId('create-manual-task-btn'));
    expect(screen.getByTestId('manual-task-error')).toHaveTextContent(/at least 3 characters/i);
    expect(createSpy).not.toHaveBeenCalled();

    // Valid submission
    fireEvent.change(within(form).getByLabelText(/task title/i), {
      target: { value: 'Rotate YubiKey backup' },
    });
    fireEvent.change(within(form).getByLabelText(/priority/i), { target: { value: 'HIGH' } });
    fireEvent.change(within(form).getByLabelText(/category/i), { target: { value: 'WORK' } });
    fireEvent.change(within(form).getByLabelText(/scheduled date/i), {
      target: { value: '2026-12-31' },
    });
    fireEvent.change(within(form).getByLabelText(/summary/i), {
      target: { value: 'Verify secondary hardware key in Settings' },
    });

    fireEvent.click(within(form).getByTestId('create-manual-task-btn'));

    await waitFor(() => {
      expect(createSpy).toHaveBeenCalledWith({
        title: 'Rotate YubiKey backup',
        summary: 'Verify secondary hardware key in Settings',
        priority: 'HIGH',
        category: 'WORK',
        status: 'PENDING',
        scheduledDate: '2026-12-31',
      });
    });
    expect(onTaskCreated).toHaveBeenCalledWith(createdTask);
  });

  it('toggles between List View and Board View and renders status banners', () => {
    const onRetryFetch = vi.fn();
    render(
      <TasksView
        tasks={[]}
        decryptedPayloads={{}}
        hasActiveKey={true}
        undecryptableIds={{ task_old: true }}
        fetchError="Gateway down"
        syncError="Offline sync pending"
        onRetryFetch={onRetryFetch}
        onTaskCreated={vi.fn()}
        onStatusChange={vi.fn()}
        onPriorityChange={vi.fn()}
        onSubtaskToggle={vi.fn()}
        onTaskUpdate={vi.fn()}
        onDelete={vi.fn()}
      />,
    );

    expect(screen.getByTestId('fetch-error-banner')).toHaveTextContent(/gateway down/i);
    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(onRetryFetch).toHaveBeenCalledTimes(1);

    expect(screen.getByTestId('sync-error-banner')).toHaveTextContent(/offline sync pending/i);
    expect(screen.getByTestId('undecryptable-tasks-banner')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /board view/i }));
    expect(screen.getByTestId('taskboard-column-draft')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /list view/i }));
    expect(screen.queryByTestId('taskboard-column-draft')).not.toBeInTheDocument();
  });

  it('handles short summary validation, gateway creation error, and locked state', async () => {
    const createSpy = vi
      .spyOn(gatewayClient, 'createTask')
      .mockRejectedValueOnce(new Error('Gateway create failed'));

    const { rerender } = render(
      <TasksView
        tasks={[]}
        decryptedPayloads={{}}
        hasActiveKey={true}
        onTaskCreated={vi.fn()}
        onStatusChange={vi.fn()}
        onPriorityChange={vi.fn()}
        onSubtaskToggle={vi.fn()}
        onTaskUpdate={vi.fn()}
        onDelete={vi.fn()}
      />,
    );

    const form = screen.getByRole('form', { name: /create encrypted task/i });
    fireEvent.change(within(form).getByLabelText(/task title/i), {
      target: { value: 'Valid Task Title' },
    });
    fireEvent.change(within(form).getByLabelText(/summary/i), {
      target: { value: 'abc' },
    });
    fireEvent.click(within(form).getByTestId('create-manual-task-btn'));
    expect(screen.getByTestId('manual-task-error')).toHaveTextContent(/at least 5 characters/i);

    fireEvent.change(within(form).getByLabelText(/summary/i), {
      target: { value: '' },
    });
    fireEvent.click(within(form).getByTestId('create-manual-task-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('manual-task-error')).toHaveTextContent(/gateway create failed/i);
    });
    expect(createSpy).toHaveBeenCalledTimes(1);

    rerender(
      <TasksView
        tasks={[]}
        decryptedPayloads={{}}
        hasActiveKey={false}
        onTaskCreated={vi.fn()}
        onStatusChange={vi.fn()}
        onPriorityChange={vi.fn()}
        onSubtaskToggle={vi.fn()}
        onTaskUpdate={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    fireEvent.submit(form);
    expect(screen.getByTestId('manual-task-error')).toHaveTextContent(/active encryption key required/i);
  });
});
