import React, { useState } from 'react';
import {
  DecryptedTaskPayload,
  TaskCategory,
  TaskEntity,
  TaskPriority,
  TaskStatus,
} from '@oscar/shared';
import { TaskList } from '../components/organisms/TaskList';
import { TaskBoard } from './TaskBoard';
import { gatewayClient } from '../services/GatewayClient';

export interface TasksViewProps {
  tasks: TaskEntity[];
  decryptedPayloads: Record<string, DecryptedTaskPayload>;
  hasActiveKey: boolean;
  undecryptableIds?: Record<string, boolean>;
  unsyncedIds?: Record<string, boolean>;
  isLoadingTasks?: boolean;
  fetchError?: string | null;
  syncError?: string | null;
  onRetryFetch?: () => void;
  onTaskCreated: (
    task: TaskEntity,
    decrypted?: DecryptedTaskPayload,
    meta?: { isLocalOnly?: boolean },
  ) => void;
  onStatusChange: (taskId: string, newStatus: TaskStatus) => void;
  onPriorityChange: (taskId: string, newPriority: TaskPriority) => void;
  onSubtaskToggle: (taskId: string, subtaskIndex: number, completed: boolean) => void;
  onTaskUpdate: (
    taskId: string,
    updatedPayload: DecryptedTaskPayload,
    updates?: { category?: TaskCategory },
  ) => void;
  onDelete: (taskId: string) => void;
}

const PRIORITIES: TaskPriority[] = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'];
const CATEGORIES: TaskCategory[] = [
  'WORK',
  'INTERVIEW_PREP',
  'FINANCE',
  'PERSONAL',
  'HEALTH',
  'OTHER',
];

/**
 * Manual zero-AI E2EE Tasks workspace (v1.5c).
 * Decoupled from Gemini memo extraction: creates tasks directly via POST /api/tasks
 * encrypted client-side and supports switching between List and Kanban Board views.
 */
export const TasksView: React.FC<TasksViewProps> = ({
  tasks,
  decryptedPayloads,
  hasActiveKey,
  undecryptableIds = {},
  unsyncedIds = {},
  isLoadingTasks = false,
  fetchError = null,
  syncError = null,
  onRetryFetch,
  onTaskCreated,
  onStatusChange,
  onPriorityChange,
  onSubtaskToggle,
  onTaskUpdate,
  onDelete,
}) => {
  const [viewMode, setViewMode] = useState<'list' | 'board'>('list');
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [priority, setPriority] = useState<TaskPriority>('MEDIUM');
  const [category, setCategory] = useState<TaskCategory>('WORK');
  const [scheduledDate, setScheduledDate] = useState('');
  const [isCreating, setIsCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const hasUndecryptableTasks = Object.values(undecryptableIds).some(Boolean);

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError(null);

    if (!hasActiveKey) {
      setCreateError('Active encryption key required to create an encrypted task.');
      return;
    }

    const trimmedTitle = title.trim();
    const trimmedSummary = summary.trim();
    if (trimmedTitle.length < 3) {
      setCreateError('Task title must be at least 3 characters.');
      return;
    }
    if (trimmedSummary.length > 0 && trimmedSummary.length < 5) {
      setCreateError('Task summary must be at least 5 characters if provided.');
      return;
    }

    setIsCreating(true);
    try {
      const created = await gatewayClient.createTask({
        title: trimmedTitle,
        summary: trimmedSummary.length >= 5 ? trimmedSummary : undefined,
        priority,
        category,
        status: 'PENDING',
        scheduledDate: scheduledDate ? scheduledDate : null,
      });
      onTaskCreated(created);
      setTitle('');
      setSummary('');
      setScheduledDate('');
    } catch (err: unknown) {
      setCreateError(err instanceof Error ? err.message : 'Failed to create encrypted task.');
    } finally {
      setIsCreating(false);
    }
  };

  return (
    <div
      data-testid="tasks-view"
      style={{
        maxWidth: '1280px',
        margin: '0 auto',
        padding: '1rem',
        display: 'flex',
        flexDirection: 'column',
        gap: '1.25rem',
        width: '100%',
        boxSizing: 'border-box',
      }}
    >
      {/* Manual Zero-AI E2EE Task Creation Form */}
      <section
        style={{
          backgroundColor: 'var(--oscar-surface)',
          borderRadius: '12px',
          border: '1px solid var(--oscar-border)',
          padding: '1.25rem',
          boxShadow: '0 1px 3px rgba(15, 23, 42, 0.08)',
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '0.75rem',
            marginBottom: '0.85rem',
          }}
        >
          <div>
            <h2
              style={{
                margin: 0,
                fontSize: '1.15rem',
                fontWeight: 700,
                color: 'var(--oscar-text)',
              }}
            >
              Encrypted Tasks (Zero-AI)
            </h2>
            <p
              style={{
                margin: '0.2rem 0 0',
                fontSize: '0.84rem',
                color: 'var(--oscar-text-muted)',
              }}
            >
              Create and manage AES-256-GCM encrypted tasks directly without AI extraction.
            </p>
          </div>

          <div
            role="group"
            aria-label="Task view mode"
            style={{
              display: 'inline-flex',
              gap: '0.35rem',
              backgroundColor: 'var(--oscar-surface-muted)',
              padding: '0.25rem',
              borderRadius: '8px',
            }}
          >
            <button
              type="button"
              aria-pressed={viewMode === 'list'}
              onClick={() => setViewMode('list')}
              style={{
                padding: '0.35rem 0.85rem',
                borderRadius: '6px',
                border: 'none',
                backgroundColor: viewMode === 'list' ? 'var(--oscar-surface)' : 'transparent',
                color: 'var(--oscar-text)',
                fontWeight: 600,
                fontSize: '0.8125rem',
                cursor: 'pointer',
                boxShadow: viewMode === 'list' ? '0 1px 2px rgba(15, 23, 42, 0.08)' : 'none',
              }}
            >
              List View
            </button>
            <button
              type="button"
              aria-pressed={viewMode === 'board'}
              onClick={() => setViewMode('board')}
              style={{
                padding: '0.35rem 0.85rem',
                borderRadius: '6px',
                border: 'none',
                backgroundColor: viewMode === 'board' ? 'var(--oscar-surface)' : 'transparent',
                color: 'var(--oscar-text)',
                fontWeight: 600,
                fontSize: '0.8125rem',
                cursor: 'pointer',
                boxShadow: viewMode === 'board' ? '0 1px 2px rgba(15, 23, 42, 0.08)' : 'none',
              }}
            >
              Board View
            </button>
          </div>
        </div>

        {createError && (
          <div
            role="alert"
            data-testid="manual-task-error"
            style={{
              padding: '0.7rem 1rem',
              borderRadius: '8px',
              backgroundColor: 'var(--oscar-danger-bg)',
              border: '1px solid var(--oscar-danger-border)',
              color: 'var(--oscar-danger-text)',
              fontSize: '0.84rem',
              marginBottom: '0.85rem',
            }}
          >
            {createError}
          </div>
        )}

        <form
          onSubmit={(e) => void handleCreateTask(e)}
          aria-label="Create encrypted task"
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
            gap: '0.75rem',
            alignItems: 'end',
          }}
        >
          <div style={{ gridColumn: 'span 2' }}>
            <label
              htmlFor="manual-task-title"
              style={{
                display: 'block',
                fontSize: '0.8rem',
                fontWeight: 600,
                color: 'var(--oscar-text-muted)',
                marginBottom: '0.25rem',
              }}
            >
              Task Title
            </label>
            <input
              id="manual-task-title"
              type="text"
              value={title}
              disabled={!hasActiveKey || isCreating}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., Renew hardware security key backup"
              style={{
                width: '100%',
                padding: '0.5rem 0.65rem',
                borderRadius: '6px',
                border: '1px solid var(--oscar-border-strong)',
                fontSize: '0.875rem',
              }}
            />
          </div>

          <div>
            <label
              htmlFor="manual-task-priority"
              style={{
                display: 'block',
                fontSize: '0.8rem',
                fontWeight: 600,
                color: 'var(--oscar-text-muted)',
                marginBottom: '0.25rem',
              }}
            >
              Priority
            </label>
            <select
              id="manual-task-priority"
              value={priority}
              disabled={!hasActiveKey || isCreating}
              onChange={(e) => setPriority(e.target.value as TaskPriority)}
              style={{
                width: '100%',
                padding: '0.5rem 0.65rem',
                borderRadius: '6px',
                border: '1px solid var(--oscar-border-strong)',
                fontSize: '0.875rem',
                backgroundColor: 'var(--oscar-surface)',
              }}
            >
              {PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="manual-task-category"
              style={{
                display: 'block',
                fontSize: '0.8rem',
                fontWeight: 600,
                color: 'var(--oscar-text-muted)',
                marginBottom: '0.25rem',
              }}
            >
              Category
            </label>
            <select
              id="manual-task-category"
              value={category}
              disabled={!hasActiveKey || isCreating}
              onChange={(e) => setCategory(e.target.value as TaskCategory)}
              style={{
                width: '100%',
                padding: '0.5rem 0.65rem',
                borderRadius: '6px',
                border: '1px solid var(--oscar-border-strong)',
                fontSize: '0.875rem',
                backgroundColor: 'var(--oscar-surface)',
              }}
            >
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="manual-task-date"
              style={{
                display: 'block',
                fontSize: '0.8rem',
                fontWeight: 600,
                color: 'var(--oscar-text-muted)',
                marginBottom: '0.25rem',
              }}
            >
              Scheduled Date
            </label>
            <input
              id="manual-task-date"
              type="date"
              value={scheduledDate}
              disabled={!hasActiveKey || isCreating}
              onChange={(e) => setScheduledDate(e.target.value)}
              style={{
                width: '100%',
                padding: '0.46rem 0.65rem',
                borderRadius: '6px',
                border: '1px solid var(--oscar-border-strong)',
                fontSize: '0.875rem',
              }}
            />
          </div>

          <div
            style={{
              gridColumn: '1 / -1',
              display: 'flex',
              gap: '0.75rem',
              flexWrap: 'wrap',
              alignItems: 'end',
            }}
          >
            <div style={{ flex: 1, minWidth: '240px' }}>
              <label
                htmlFor="manual-task-summary"
                style={{
                  display: 'block',
                  fontSize: '0.8rem',
                  fontWeight: 600,
                  color: 'var(--oscar-text-muted)',
                  marginBottom: '0.25rem',
                }}
              >
                Summary (optional)
              </label>
              <input
                id="manual-task-summary"
                type="text"
                value={summary}
                disabled={!hasActiveKey || isCreating}
                onChange={(e) => setSummary(e.target.value)}
                placeholder="Encrypted task details..."
                style={{
                  width: '100%',
                  padding: '0.5rem 0.65rem',
                  borderRadius: '6px',
                  border: '1px solid var(--oscar-border-strong)',
                  fontSize: '0.875rem',
                }}
              />
            </div>

            <button
              type="submit"
              disabled={!hasActiveKey || isCreating}
              className="oscar-btn"
              data-testid="create-manual-task-btn"
              style={{
                padding: '0.55rem 1.1rem',
                borderRadius: '6px',
                border: 'none',
                backgroundColor: !hasActiveKey || isCreating ? '#94a3b8' : '#2563eb',
                color: '#ffffff',
                fontWeight: 600,
                fontSize: '0.875rem',
                cursor: !hasActiveKey || isCreating ? 'not-allowed' : 'pointer',
              }}
            >
              {isCreating ? 'Encrypting...' : 'Create Encrypted Task'}
            </button>
          </div>
        </form>
      </section>

      {isLoadingTasks && (
        <div
          role="status"
          data-testid="tasks-loading-indicator"
          style={{
            padding: '0.65rem 1rem',
            borderRadius: '8px',
            backgroundColor: 'var(--oscar-info-bg)',
            border: '1px solid var(--oscar-info-border)',
            fontSize: '0.8125rem',
            color: 'var(--oscar-info-text)',
            fontWeight: 500,
          }}
        >
          Loading encrypted tasks from gateway...
        </div>
      )}

      {fetchError && (
        <div
          role="alert"
          data-testid="fetch-error-banner"
          style={{
            padding: '0.75rem 1rem',
            borderRadius: '8px',
            backgroundColor: 'var(--oscar-danger-bg)',
            border: '1px solid var(--oscar-danger-border)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '0.75rem',
            fontSize: '0.8125rem',
            color: 'var(--oscar-danger-text)',
          }}
        >
          <span>
            <strong>Failed to load tasks:</strong> {fetchError}
          </span>
          {onRetryFetch && (
            <button
              type="button"
              onClick={() => void onRetryFetch()}
              style={{
                backgroundColor: '#dc2626',
                color: '#ffffff',
                border: 'none',
                borderRadius: '6px',
                padding: '0.35rem 0.75rem',
                fontSize: '0.75rem',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Retry
            </button>
          )}
        </div>
      )}

      {syncError && (
        <div
          role="alert"
          data-testid="sync-error-banner"
          style={{
            padding: '0.75rem 1rem',
            borderRadius: '8px',
            backgroundColor: 'var(--oscar-warning-bg)',
            border: '1px solid var(--oscar-warning-border)',
            fontSize: '0.8125rem',
            color: 'var(--oscar-warning-text)',
          }}
        >
          <strong>Sync warning:</strong> {syncError} Changes are kept locally but not synced with
          the gateway.
        </div>
      )}

      {hasUndecryptableTasks && (
        <div
          role="status"
          data-testid="undecryptable-tasks-banner"
          style={{
            padding: '0.75rem 1rem',
            borderRadius: '8px',
            backgroundColor: 'var(--oscar-warning-bg)',
            border: '1px solid var(--oscar-warning-border)',
            fontSize: '0.8125rem',
            color: 'var(--oscar-warning-text)',
          }}
        >
          Some tasks were encrypted with a previous session key (lost on page reload) and cannot be
          decrypted. You can delete stale tasks.
        </div>
      )}

      {viewMode === 'list' ? (
        <TaskList
          tasks={tasks}
          decryptedPayloads={decryptedPayloads}
          isDecrypted={hasActiveKey}
          undecryptableIds={undecryptableIds}
          unsyncedIds={unsyncedIds}
          onStatusChange={onStatusChange}
          onPriorityChange={onPriorityChange}
          onSubtaskToggle={onSubtaskToggle}
          onTaskUpdate={onTaskUpdate}
          onDelete={onDelete}
        />
      ) : (
        <TaskBoard
          tasks={tasks}
          decryptedPayloads={decryptedPayloads}
          isDecrypted={hasActiveKey}
          undecryptableIds={undecryptableIds}
          unsyncedIds={unsyncedIds}
          onStatusChange={onStatusChange}
          onPriorityChange={onPriorityChange}
          onSubtaskToggle={onSubtaskToggle}
          onTaskUpdate={onTaskUpdate}
          onDelete={onDelete}
        />
      )}
    </div>
  );
};
