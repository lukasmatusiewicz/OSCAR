import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { TaskEntity } from '@oscar/shared';
import { TasksView } from '../../src/views/TasksView';
import { ClientCryptoService } from '../../src/services/ClientCryptoService';
import { gatewayClient } from '../../src/services/GatewayClient';

describe('TasksView', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    window.localStorage.clear();
    ClientCryptoService.logout();
    ClientCryptoService.initializeSessionKey();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.sessionStorage.clear();
    window.localStorage.clear();
    ClientCryptoService.logout();
  });

  it('validates and creates a manual E2EE task via gatewayClient.createTask', async () => {
    const taskSubkey = await ClientCryptoService.deriveTaskSubkey();
    const encryptedPayload = await ClientCryptoService.encrypt(
      {
        title: 'Rotate YubiKey backup',
        summary: 'Verify secondary hardware key in Settings',
        subtasks: [{ title: 'Verify backup key', completed: false }],
      },
      taskSubkey,
    );
    ClientCryptoService.zeroKey(taskSubkey);

    const createdTask: TaskEntity = {
      id: 'task_manual_0123456789ab',
      memoId: 'memo_manual_0123456789ab',
      userId: 'usr_local',
      encryptedPayload,
      category: 'WORK',
      priority: 'HIGH',
      status: 'PENDING',
      scheduledDate: '2026-12-31',
      scheduledTime: '09:30',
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
    fireEvent.change(within(form).getByLabelText(/^title$/i), { target: { value: 'ab' } });
    fireEvent.click(within(form).getByTestId('create-manual-task-btn'));
    expect(screen.getByTestId('manual-task-error')).toHaveTextContent(/at least 3 characters/i);
    expect(createSpy).not.toHaveBeenCalled();

    // Label explicitly indicates Scheduled Date is optional
    expect(within(form).getByLabelText(/scheduled date \(optional\)/i)).toBeInTheDocument();
    expect(within(form).getByLabelText(/scheduled time \(optional\)/i)).toBeInTheDocument();

    // Valid submission
    fireEvent.change(within(form).getByLabelText(/^title$/i), {
      target: { value: 'Rotate YubiKey backup' },
    });
    fireEvent.change(within(form).getByLabelText(/priority/i), { target: { value: 'HIGH' } });
    fireEvent.change(within(form).getByLabelText(/category/i), { target: { value: 'WORK' } });
    fireEvent.change(within(form).getByLabelText(/scheduled date/i), {
      target: { value: '2026-12-31' },
    });
    fireEvent.change(within(form).getByLabelText(/scheduled time/i), {
      target: { value: '09:30' },
    });
    fireEvent.change(within(form).getByLabelText(/description/i), {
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
        scheduledTime: '09:30',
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

    // View mode switcher lives in the Tasks (N found) results header row
    const resultsHeader = screen.getByTestId('tasks-results-header');
    expect(within(resultsHeader).getByRole('button', { name: /list view/i })).toBeInTheDocument();
    expect(within(resultsHeader).getByRole('button', { name: /board view/i })).toBeInTheDocument();

    fireEvent.click(within(resultsHeader).getByRole('button', { name: /board view/i }));
    expect(screen.getByTestId('taskboard-column-pending')).toBeInTheDocument();
    expect(screen.queryByTestId('taskboard-column-draft')).not.toBeInTheDocument();

    const boardResultsHeader = screen.getByTestId('tasks-results-header');
    expect(
      within(boardResultsHeader).getByRole('button', { name: /list view/i }),
    ).toBeInTheDocument();
    fireEvent.click(within(boardResultsHeader).getByRole('button', { name: /list view/i }));
    expect(screen.queryByTestId('taskboard-column-pending')).not.toBeInTheDocument();
  });

  it('handles short description validation, gateway creation error, and locked state', async () => {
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
    fireEvent.change(within(form).getByLabelText(/^title$/i), {
      target: { value: 'Valid Task Title' },
    });
    fireEvent.change(within(form).getByLabelText(/description/i), {
      target: { value: 'abc' },
    });
    fireEvent.click(within(form).getByTestId('create-manual-task-btn'));
    expect(screen.getByTestId('manual-task-error')).toHaveTextContent(/at least 5 characters/i);

    fireEvent.change(within(form).getByLabelText(/description/i), {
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
    expect(screen.getByTestId('manual-task-error')).toHaveTextContent(
      /active encryption key required/i,
    );
  });

  it('supports accessible category tabs with live counts and editable custom categories', () => {
    const workTask: TaskEntity = {
      id: 'task_work_1',
      memoId: 'memo_manual_work_1',
      userId: 'usr_local',
      encryptedPayload: { ciphertext: 'ct', iv: 'iv', authTag: 'tag', keyId: 'v1' },
      category: 'WORK',
      priority: 'MEDIUM',
      status: 'PENDING',
      scheduledDate: null,
      tags: [],
      provenance: 'DETERMINISTIC_FALLBACK',
      modelVersion: 'manual-v1',
      createdAt: '2026-12-21T10:00:00.000Z',
      updatedAt: '2026-12-21T10:00:00.000Z',
    };

    const customTask: TaskEntity = {
      ...workTask,
      id: 'task_custom_1',
      memoId: 'memo_manual_custom_1',
      category: 'OTHER',
      tags: ['cat:READING_LIST'],
    };

    render(
      <TasksView
        tasks={[workTask, customTask]}
        decryptedPayloads={{
          task_work_1: {
            title: 'Work Item',
            summary: 'Quarterly planning checklist',
            subtasks: [{ title: 'Prepare deck', completed: false }],
          },
          task_custom_1: {
            title: 'Read Spec',
            summary: 'Review cryptography standard',
            subtasks: [{ title: 'Take notes', completed: false }],
          },
        }}
        hasActiveKey={true}
        onTaskCreated={vi.fn()}
        onStatusChange={vi.fn()}
        onPriorityChange={vi.fn()}
        onSubtaskToggle={vi.fn()}
        onTaskUpdate={vi.fn()}
        onDelete={vi.fn()}
      />,
    );

    expect(screen.getByTestId('category-tab-ALL')).toHaveTextContent('All (2)');
    expect(screen.getByTestId('category-tab-WORK')).toHaveTextContent('Work (1)');

    // Open Manage Categories panel
    fireEvent.click(screen.getByTestId('manage-categories-toggle'));
    expect(screen.getByTestId('manage-categories-panel')).toBeInTheDocument();

    // Add Reading List custom category
    fireEvent.change(screen.getByLabelText(/new category/i), {
      target: { value: 'Reading List' },
    });
    fireEvent.click(screen.getByTestId('add-category-btn'));

    expect(screen.getByTestId('category-tab-READING_LIST')).toHaveTextContent('Reading List (1)');

    // Select custom category in form AND filter tab, then delete it so both fall back
    const form = screen.getByRole('form', { name: /create encrypted task/i });
    fireEvent.change(within(form).getByLabelText(/category/i), {
      target: { value: 'READING_LIST' },
    });
    fireEvent.click(screen.getByTestId('category-tab-READING_LIST'));
    expect(screen.getByText('Read Spec')).toBeInTheDocument();
    expect(screen.queryByText('Work Item')).not.toBeInTheDocument();

    // Rename custom category
    fireEvent.click(screen.getByRole('button', { name: /rename category reading list/i }));
    fireEvent.change(screen.getByLabelText(/rename reading list/i), {
      target: { value: 'Books' },
    });
    fireEvent.click(screen.getByRole('button', { name: /save reading list/i }));
    expect(screen.getByTestId('category-tab-READING_LIST')).toHaveTextContent('Books (1)');

    // Delete custom category while it is active tab & form selection -> falls back to All and Other (1)
    fireEvent.click(screen.getByRole('button', { name: /delete category books/i }));
    expect(screen.queryByTestId('category-tab-READING_LIST')).not.toBeInTheDocument();
    expect(screen.getByTestId('category-tab-OTHER')).toHaveTextContent('Other (1)');
    expect(screen.getByTestId('category-tab-ALL')).toHaveAttribute('aria-selected', 'true');
    expect((within(form).getByLabelText(/category/i) as HTMLSelectElement).value).toBe('OTHER');

    // Error paths inside Manage Categories: empty add, empty rename, cancel rename
    fireEvent.change(screen.getByLabelText(/new category/i), { target: { value: '   ' } });
    fireEvent.click(screen.getByTestId('add-category-btn'));
    expect(screen.getByTestId('category-error')).toHaveTextContent(/cannot be empty/i);

    fireEvent.click(screen.getByRole('button', { name: /rename category work/i }));
    fireEvent.change(screen.getByLabelText(/rename work/i), { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: /save work/i }));
    expect(screen.getByTestId('category-error')).toHaveTextContent(/cannot be empty/i);
    fireEvent.click(screen.getByRole('button', { name: /^cancel$/i }));
    expect(screen.queryByLabelText(/rename work/i)).not.toBeInTheDocument();

    // Board View renders with custom category helpers and loading indicator
    fireEvent.click(screen.getByRole('button', { name: /board view/i }));
    expect(screen.getByTestId('taskboard-column-pending')).toHaveTextContent('Work Item');

    // Switch back to All tab from Work tab
    fireEvent.click(screen.getByTestId('category-tab-WORK'));
    fireEvent.click(screen.getByTestId('category-tab-ALL'));
    expect(screen.getByTestId('category-tab-ALL')).toHaveAttribute('aria-selected', 'true');
  });

  it('renders loading indicator when isLoadingTasks is true', () => {
    render(
      <TasksView
        tasks={[]}
        decryptedPayloads={{}}
        hasActiveKey={true}
        isLoadingTasks={true}
        onTaskCreated={vi.fn()}
        onStatusChange={vi.fn()}
        onPriorityChange={vi.fn()}
        onSubtaskToggle={vi.fn()}
        onTaskUpdate={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    expect(screen.getByTestId('tasks-loading-indicator')).toBeInTheDocument();
  });
});
