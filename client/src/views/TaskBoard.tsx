import React from 'react';
import {
  DecryptedTaskPayload,
  TaskCategory,
  TaskEntity,
  TaskPriority,
  TaskStatus,
} from '@oscar/shared';
import { TaskCard } from '../components/organisms/TaskCard';
import { TaskCategoryItem } from '../hooks/useTaskCategories';

export interface TaskBoardProps {
  tasks: TaskEntity[];
  decryptedPayloads?: Record<string, DecryptedTaskPayload>;
  isDecrypted?: boolean;
  undecryptableIds?: Record<string, boolean>;
  unsyncedIds?: Record<string, boolean>;
  categories?: readonly TaskCategoryItem[];
  resolveTaskCategoryId?: (task: Pick<TaskEntity, 'category' | 'tags'>) => string;
  resolveCategoryLabel?: (id: string) => string;
  headerAction?: React.ReactNode;
  onStatusChange?: (taskId: string, newStatus: TaskStatus) => void;
  onPriorityChange?: (taskId: string, newPriority: TaskPriority) => void;
  onSubtaskToggle?: (taskId: string, subtaskIndex: number, completed: boolean) => void;
  onTaskUpdate?: (
    taskId: string,
    updatedPayload: DecryptedTaskPayload,
    updates?: { category?: TaskCategory; tags?: string[] },
  ) => void;
  onDelete?: (taskId: string) => void;
  className?: string;
}

export const TaskBoard: React.FC<TaskBoardProps> = ({
  tasks,
  decryptedPayloads = {},
  isDecrypted = true,
  undecryptableIds = {},
  unsyncedIds = {},
  categories,
  resolveTaskCategoryId,
  resolveCategoryLabel,
  headerAction,
  onStatusChange,
  onPriorityChange,
  onSubtaskToggle,
  onTaskUpdate,
  onDelete,
  className = '',
}) => {
  const columns: {
    status: TaskStatus;
    title: string;
    color: string;
    badgeBg: string;
    badgeBorder: string;
  }[] = [
    {
      status: 'PENDING',
      title: '📋 Active Backlog',
      color: 'var(--oscar-info-text)',
      badgeBg: 'var(--oscar-info-bg)',
      badgeBorder: 'var(--oscar-info-border)',
    },
    {
      status: 'IN_PROGRESS',
      title: '⚡ In Progress',
      color: 'var(--oscar-info-text)',
      badgeBg: 'var(--oscar-info-bg)',
      badgeBorder: 'var(--oscar-info-border)',
    },
    {
      status: 'COMPLETED',
      title: '✅ Done',
      color: 'var(--oscar-success-text)',
      badgeBg: 'var(--oscar-success-bg)',
      badgeBorder: 'var(--oscar-success-border)',
    },
  ];

  return (
    <section
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '1rem',
        width: '100%',
        maxWidth: '100%',
        minWidth: 0,
        boxSizing: 'border-box',
      }}
    >
      {/* Results Header */}
      <div
        data-testid="tasks-results-header"
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '0.5rem',
          padding: '0 0.25rem',
        }}
      >
        <h3
          style={{ margin: 0, fontSize: '0.9375rem', fontWeight: 600, color: 'var(--oscar-text)' }}
        >
          Tasks ({tasks.length} {tasks.length === 1 ? 'task' : 'tasks'} found)
        </h3>
        {headerAction}
      </div>

      <div
        className={`oscar-task-board ${className}`.trim()}
        style={{
          maxWidth: '1440px',
          margin: '0 auto',
          width: '100%',
          boxSizing: 'border-box',
        }}
      >
        {columns.map((col) => {
          const colTasks = tasks.filter((t) => t.status === col.status);
          return (
            <div
              key={col.status}
              data-testid={`taskboard-column-${col.status.toLowerCase()}`}
              style={{
                backgroundColor: 'var(--oscar-surface-muted)',
                borderRadius: '12px',
                border: '1px solid var(--oscar-border)',
                padding: '1rem',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.75rem',
                minHeight: '400px',
              }}
            >
              {/* Column Header */}
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  paddingBottom: '0.5rem',
                  borderBottom: '1px solid var(--oscar-border-strong)',
                }}
              >
                <h3
                  style={{
                    margin: 0,
                    fontSize: '0.9375rem',
                    fontWeight: 700,
                    color: 'var(--oscar-text)',
                  }}
                >
                  {col.title}
                </h3>
                <span
                  style={{
                    fontSize: '0.75rem',
                    fontWeight: 700,
                    padding: '0.15rem 0.5rem',
                    borderRadius: '9999px',
                    backgroundColor: col.badgeBg,
                    color: col.color,
                    border: `1px solid ${col.badgeBorder}`,
                  }}
                >
                  {colTasks.length}
                </span>
              </div>

              {/* Task list in column */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                {colTasks.length === 0 ? (
                  <div
                    style={{
                      textAlign: 'center',
                      padding: '2rem 0.5rem',
                      color: 'var(--oscar-text-muted)',
                      fontSize: '0.8125rem',
                    }}
                  >
                    No tasks
                  </div>
                ) : (
                  colTasks.map((t) => {
                    const catId = resolveTaskCategoryId ? resolveTaskCategoryId(t) : undefined;
                    const catLabel =
                      catId && resolveCategoryLabel ? resolveCategoryLabel(catId) : undefined;
                    return (
                      <TaskCard
                        key={t.id}
                        task={t}
                        decryptedPayload={decryptedPayloads[t.id]}
                        isDecrypted={isDecrypted}
                        isUndecryptable={Boolean(undecryptableIds[t.id])}
                        isUnsynced={Boolean(unsyncedIds[t.id])}
                        categories={categories}
                        resolvedCategoryId={catId}
                        resolvedCategoryLabel={catLabel}
                        onStatusChange={onStatusChange}
                        onPriorityChange={onPriorityChange}
                        onSubtaskToggle={onSubtaskToggle}
                        onTaskUpdate={onTaskUpdate}
                        onDelete={onDelete}
                      />
                    );
                  })
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
};
