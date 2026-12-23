import React, { useMemo, useState } from 'react';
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
import { useTaskCategories } from '../hooks/useTaskCategories';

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
    updates?: { category?: TaskCategory; tags?: string[] },
  ) => void;
  onDelete: (taskId: string) => void;
}

const PRIORITIES: TaskPriority[] = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'];

/**
 * Manual E2EE Tasks workspace.
 * Creates tasks directly via POST /api/tasks encrypted client-side,
 * supports editable custom categories with accessible filter tabs,
 * and switches between List and Kanban Board views.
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
  const {
    categories,
    addCategory,
    renameCategory,
    deleteCategory,
    resolveTaskCategoryId,
    resolveCategoryLabel,
    buildCategoryTags,
    getBaseCategory,
  } = useTaskCategories();

  const [viewMode, setViewMode] = useState<'list' | 'board'>('list');
  const [activeCategoryTab, setActiveCategoryTab] = useState<string>('ALL');
  const [showManageCategories, setShowManageCategories] = useState(false);
  const [newCategoryLabel, setNewCategoryLabel] = useState('');
  const [editingCategoryId, setEditingCategoryId] = useState<string | null>(null);
  const [editingCategoryLabel, setEditingCategoryLabel] = useState('');
  const [categoryError, setCategoryError] = useState<string | null>(null);

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState<TaskPriority>('MEDIUM');
  const [categoryId, setCategoryId] = useState<string>('WORK');
  const [scheduledDate, setScheduledDate] = useState('');
  const [scheduledTime, setScheduledTime] = useState('');
  const [isCreating, setIsCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const hasUndecryptableTasks = Object.values(undecryptableIds).some(Boolean);

  const effectiveActiveTab =
    activeCategoryTab === 'ALL' || categories.some((c) => c.id === activeCategoryTab)
      ? activeCategoryTab
      : 'ALL';

  const effectiveFormCategoryId = categories.some((c) => c.id === categoryId)
    ? categoryId
    : 'OTHER';

  const categoryCounts = useMemo(() => {
    const counts = new Map<string, number>([['ALL', tasks.length]]);
    for (const cat of categories) {
      counts.set(cat.id, 0);
    }
    for (const task of tasks) {
      const resolvedId = resolveTaskCategoryId(task);
      counts.set(resolvedId, (counts.get(resolvedId) ?? 0) + 1);
    }
    return counts;
  }, [categories, resolveTaskCategoryId, tasks]);

  const tabFilteredTasks = useMemo(() => {
    if (effectiveActiveTab === 'ALL') {
      return tasks;
    }
    return tasks.filter((task) => resolveTaskCategoryId(task) === effectiveActiveTab);
  }, [effectiveActiveTab, resolveTaskCategoryId, tasks]);

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError(null);

    if (!hasActiveKey) {
      setCreateError('Active encryption key required to create an encrypted task.');
      return;
    }

    const trimmedTitle = title.trim();
    const trimmedDescription = description.trim();
    if (trimmedTitle.length < 3) {
      setCreateError('Task title must be at least 3 characters.');
      return;
    }
    if (trimmedDescription.length > 0 && trimmedDescription.length < 5) {
      setCreateError('Description must be at least 5 characters if provided.');
      return;
    }

    const baseCategory = getBaseCategory(effectiveFormCategoryId);
    const categoryTags = buildCategoryTags([], effectiveFormCategoryId);

    setIsCreating(true);
    try {
      const created = await gatewayClient.createTask({
        title: trimmedTitle,
        summary: trimmedDescription.length >= 5 ? trimmedDescription : undefined,
        priority,
        category: baseCategory,
        status: 'PENDING',
        scheduledDate: scheduledDate ? scheduledDate : null,
        ...(scheduledTime ? { scheduledTime } : {}),
        ...(categoryTags.length > 0 ? { tags: categoryTags } : {}),
      });
      onTaskCreated(created);
      setTitle('');
      setDescription('');
      setScheduledDate('');
      setScheduledTime('');
    } catch (err: unknown) {
      setCreateError(err instanceof Error ? err.message : 'Failed to create encrypted task.');
    } finally {
      setIsCreating(false);
    }
  };

  const handleAddCategory = (e: React.FormEvent) => {
    e.preventDefault();
    setCategoryError(null);
    const result = addCategory(newCategoryLabel);
    if (!result.ok) {
      setCategoryError(result.error ?? 'Could not add category.');
      return;
    }
    setNewCategoryLabel('');
  };

  const handleSaveRename = (id: string) => {
    setCategoryError(null);
    const result = renameCategory(id, editingCategoryLabel);
    if (!result.ok) {
      setCategoryError(result.error ?? 'Could not rename category.');
      return;
    }
    setEditingCategoryId(null);
    setEditingCategoryLabel('');
  };

  const handleDeleteCategory = (id: string) => {
    setCategoryError(null);
    const result = deleteCategory(id);
    if (!result.ok) {
      setCategoryError(result.error ?? 'Could not delete category.');
      return;
    }
    if (activeCategoryTab === id) {
      setActiveCategoryTab('ALL');
    }
    if (categoryId === id) {
      setCategoryId('OTHER');
    }
    if (editingCategoryId === id) {
      setEditingCategoryId(null);
      setEditingCategoryLabel('');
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
      {/* Manual E2EE Task Creation Form */}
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
              Encrypted Tasks
            </h2>
            <p
              style={{
                margin: '0.2rem 0 0',
                fontSize: '0.84rem',
                color: 'var(--oscar-text-muted)',
              }}
            >
              Create and manage AES-256-GCM encrypted tasks locally.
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
            display: 'flex',
            flexDirection: 'column',
            gap: '0.85rem',
          }}
        >
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
              gap: '0.75rem',
              alignItems: 'end',
            }}
          >
            <div style={{ gridColumn: '1 / -1' }}>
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
                Title
              </label>
              <input
                id="manual-task-title"
                type="text"
                required
                value={title}
                disabled={!hasActiveKey || isCreating}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Renew hardware security key backup"
                style={{
                  width: '100%',
                  padding: '0.5rem 0.65rem',
                  borderRadius: '6px',
                  border: '1px solid var(--oscar-border-strong)',
                  backgroundColor: 'var(--oscar-surface)',
                  color: 'var(--oscar-text)',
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
                  color: 'var(--oscar-text)',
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
                value={effectiveFormCategoryId}
                disabled={!hasActiveKey || isCreating}
                onChange={(e) => setCategoryId(e.target.value)}
                style={{
                  width: '100%',
                  padding: '0.5rem 0.65rem',
                  borderRadius: '6px',
                  border: '1px solid var(--oscar-border-strong)',
                  fontSize: '0.875rem',
                  backgroundColor: 'var(--oscar-surface)',
                  color: 'var(--oscar-text)',
                }}
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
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
                  backgroundColor: 'var(--oscar-surface)',
                  color: 'var(--oscar-text)',
                  fontSize: '0.875rem',
                }}
              />
            </div>

            <div>
              <label
                htmlFor="manual-task-time"
                style={{
                  display: 'block',
                  fontSize: '0.8rem',
                  fontWeight: 600,
                  color: 'var(--oscar-text-muted)',
                  marginBottom: '0.25rem',
                }}
              >
                Scheduled Time (optional)
              </label>
              <input
                id="manual-task-time"
                type="time"
                value={scheduledTime}
                disabled={!hasActiveKey || isCreating}
                onChange={(e) => setScheduledTime(e.target.value)}
                style={{
                  width: '100%',
                  padding: '0.46rem 0.65rem',
                  borderRadius: '6px',
                  border: '1px solid var(--oscar-border-strong)',
                  backgroundColor: 'var(--oscar-surface)',
                  color: 'var(--oscar-text)',
                  fontSize: '0.875rem',
                }}
              />
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              gap: '0.75rem',
              flexWrap: 'wrap',
              alignItems: 'end',
            }}
          >
            <div style={{ flex: 1, minWidth: '240px' }}>
              <label
                htmlFor="manual-task-description"
                style={{
                  display: 'block',
                  fontSize: '0.8rem',
                  fontWeight: 600,
                  color: 'var(--oscar-text-muted)',
                  marginBottom: '0.25rem',
                }}
              >
                Description (optional)
              </label>
              <textarea
                id="manual-task-description"
                rows={2}
                value={description}
                disabled={!hasActiveKey || isCreating}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Encrypted task details..."
                style={{
                  width: '100%',
                  padding: '0.5rem 0.65rem',
                  borderRadius: '6px',
                  border: '1px solid var(--oscar-border-strong)',
                  backgroundColor: 'var(--oscar-surface)',
                  color: 'var(--oscar-text)',
                  fontSize: '0.875rem',
                  resize: 'vertical',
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
                backgroundColor:
                  !hasActiveKey || isCreating
                    ? 'var(--oscar-surface-elevated)'
                    : 'var(--oscar-primary-active)',
                color:
                  !hasActiveKey || isCreating
                    ? 'var(--oscar-text-muted)'
                    : 'var(--oscar-primary-text)',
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

      {/* Category Filter Tabs & Editable Category Manager */}
      <section
        aria-label="Task categories"
        style={{
          backgroundColor: 'var(--oscar-surface)',
          borderRadius: '10px',
          border: '1px solid var(--oscar-border)',
          padding: '0.85rem 1rem',
          display: 'flex',
          flexDirection: 'column',
          gap: '0.75rem',
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '0.6rem',
          }}
        >
          <div
            role="tablist"
            aria-label="Filter tasks by category"
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: '0.4rem',
              alignItems: 'center',
            }}
          >
            <button
              type="button"
              role="tab"
              aria-selected={effectiveActiveTab === 'ALL'}
              data-testid="category-tab-ALL"
              onClick={() => setActiveCategoryTab('ALL')}
              style={{
                padding: '0.35rem 0.75rem',
                borderRadius: '9999px',
                border: '1px solid',
                borderColor:
                  effectiveActiveTab === 'ALL'
                    ? 'var(--oscar-primary-active)'
                    : 'var(--oscar-border-strong)',
                backgroundColor:
                  effectiveActiveTab === 'ALL'
                    ? 'var(--oscar-primary-active)'
                    : 'var(--oscar-surface-muted)',
                color:
                  effectiveActiveTab === 'ALL' ? 'var(--oscar-primary-text)' : 'var(--oscar-text)',
                fontSize: '0.8rem',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              All ({categoryCounts.get('ALL') ?? 0})
            </button>
            {categories.map((cat) => {
              const isSelected = effectiveActiveTab === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  data-testid={`category-tab-${cat.id}`}
                  onClick={() => setActiveCategoryTab(cat.id)}
                  style={{
                    padding: '0.35rem 0.75rem',
                    borderRadius: '9999px',
                    border: '1px solid',
                    borderColor: isSelected
                      ? 'var(--oscar-primary-active)'
                      : 'var(--oscar-border-strong)',
                    backgroundColor: isSelected
                      ? 'var(--oscar-primary-active)'
                      : 'var(--oscar-surface-muted)',
                    color: isSelected ? 'var(--oscar-primary-text)' : 'var(--oscar-text)',
                    fontSize: '0.8rem',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  {cat.label} ({categoryCounts.get(cat.id) ?? 0})
                </button>
              );
            })}
          </div>

          <button
            type="button"
            className="oscar-btn"
            aria-expanded={showManageCategories}
            data-testid="manage-categories-toggle"
            onClick={() => {
              setCategoryError(null);
              setShowManageCategories((prev) => !prev);
            }}
            style={{
              padding: '0.35rem 0.75rem',
              borderRadius: '6px',
              border: '1px solid var(--oscar-border-strong)',
              backgroundColor: 'var(--oscar-surface-muted)',
              color: 'var(--oscar-text)',
              fontSize: '0.8rem',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Manage Categories
          </button>
        </div>

        {showManageCategories && (
          <div
            data-testid="manage-categories-panel"
            style={{
              borderTop: '1px solid var(--oscar-border)',
              paddingTop: '0.75rem',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.75rem',
            }}
          >
            {categoryError && (
              <div
                role="alert"
                data-testid="category-error"
                style={{
                  padding: '0.5rem 0.75rem',
                  borderRadius: '6px',
                  backgroundColor: 'var(--oscar-danger-bg)',
                  border: '1px solid var(--oscar-danger-border)',
                  color: 'var(--oscar-danger-text)',
                  fontSize: '0.8rem',
                }}
              >
                {categoryError}
              </div>
            )}

            <form
              onSubmit={handleAddCategory}
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: '0.5rem',
                alignItems: 'center',
              }}
            >
              <label
                htmlFor="new-category-label"
                style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--oscar-text-muted)' }}
              >
                New Category
              </label>
              <input
                id="new-category-label"
                type="text"
                value={newCategoryLabel}
                onChange={(e) => setNewCategoryLabel(e.target.value)}
                placeholder="e.g., Reading List"
                style={{
                  flex: '1 1 180px',
                  maxWidth: '280px',
                  padding: '0.4rem 0.6rem',
                  borderRadius: '6px',
                  border: '1px solid var(--oscar-border-strong)',
                  backgroundColor: 'var(--oscar-surface)',
                  color: 'var(--oscar-text)',
                  fontSize: '0.8125rem',
                }}
              />
              <button
                type="submit"
                className="oscar-btn"
                data-testid="add-category-btn"
                style={{
                  padding: '0.4rem 0.85rem',
                  borderRadius: '6px',
                  border: 'none',
                  backgroundColor: 'var(--oscar-primary-active)',
                  color: 'var(--oscar-primary-text)',
                  fontSize: '0.8125rem',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Add Category
              </button>
            </form>

            <ul
              style={{
                listStyle: 'none',
                margin: 0,
                padding: 0,
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
                gap: '0.5rem',
              }}
            >
              {categories.map((cat) => {
                const isEditingRow = editingCategoryId === cat.id;
                const isProtected = cat.id === 'OTHER';
                return (
                  <li
                    key={cat.id}
                    data-testid={`category-row-${cat.id}`}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '0.4rem',
                      padding: '0.4rem 0.6rem',
                      borderRadius: '6px',
                      backgroundColor: 'var(--oscar-surface-muted)',
                      border: '1px solid var(--oscar-border)',
                    }}
                  >
                    {isEditingRow ? (
                      <div
                        style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flex: 1 }}
                      >
                        <input
                          type="text"
                          aria-label={`Rename ${cat.label}`}
                          value={editingCategoryLabel}
                          onChange={(e) => setEditingCategoryLabel(e.target.value)}
                          style={{
                            flex: 1,
                            minWidth: 0,
                            padding: '0.25rem 0.45rem',
                            borderRadius: '4px',
                            border: '1px solid var(--oscar-border-strong)',
                            backgroundColor: 'var(--oscar-surface)',
                            color: 'var(--oscar-text)',
                            fontSize: '0.8rem',
                          }}
                        />
                        <button
                          type="button"
                          onClick={() => handleSaveRename(cat.id)}
                          aria-label={`Save ${cat.label}`}
                          style={{
                            padding: '0.25rem 0.5rem',
                            borderRadius: '4px',
                            border: 'none',
                            backgroundColor: 'var(--oscar-primary-active)',
                            color: 'var(--oscar-primary-text)',
                            fontSize: '0.75rem',
                            fontWeight: 600,
                            cursor: 'pointer',
                          }}
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingCategoryId(null);
                            setEditingCategoryLabel('');
                            setCategoryError(null);
                          }}
                          style={{
                            padding: '0.25rem 0.5rem',
                            borderRadius: '4px',
                            border: '1px solid var(--oscar-border-strong)',
                            backgroundColor: 'var(--oscar-surface)',
                            color: 'var(--oscar-text)',
                            fontSize: '0.75rem',
                            cursor: 'pointer',
                          }}
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <>
                        <span
                          style={{
                            fontSize: '0.8125rem',
                            fontWeight: 600,
                            color: 'var(--oscar-text)',
                            minWidth: 0,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {cat.label}
                        </span>
                        <div style={{ display: 'flex', gap: '0.3rem', flexShrink: 0 }}>
                          <button
                            type="button"
                            onClick={() => {
                              setCategoryError(null);
                              setEditingCategoryId(cat.id);
                              setEditingCategoryLabel(cat.label);
                            }}
                            aria-label={`Rename category ${cat.label}`}
                            style={{
                              padding: '0.2rem 0.45rem',
                              borderRadius: '4px',
                              border: '1px solid var(--oscar-border-strong)',
                              backgroundColor: 'var(--oscar-surface)',
                              color: 'var(--oscar-text)',
                              fontSize: '0.72rem',
                              fontWeight: 600,
                              cursor: 'pointer',
                            }}
                          >
                            Rename
                          </button>
                          {!isProtected && (
                            <button
                              type="button"
                              onClick={() => handleDeleteCategory(cat.id)}
                              aria-label={`Delete category ${cat.label}`}
                              style={{
                                padding: '0.2rem 0.45rem',
                                borderRadius: '4px',
                                border: '1px solid var(--oscar-danger-border)',
                                backgroundColor: 'var(--oscar-danger-bg)',
                                color: 'var(--oscar-danger-text)',
                                fontSize: '0.72rem',
                                fontWeight: 600,
                                cursor: 'pointer',
                              }}
                            >
                              Delete
                            </button>
                          )}
                        </div>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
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
                backgroundColor: 'var(--oscar-danger-solid)',
                color: 'var(--oscar-primary-text)',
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
          tasks={tabFilteredTasks}
          decryptedPayloads={decryptedPayloads}
          isDecrypted={hasActiveKey}
          undecryptableIds={undecryptableIds}
          unsyncedIds={unsyncedIds}
          categories={categories}
          resolveTaskCategoryId={resolveTaskCategoryId}
          resolveCategoryLabel={resolveCategoryLabel}
          onStatusChange={onStatusChange}
          onPriorityChange={onPriorityChange}
          onSubtaskToggle={onSubtaskToggle}
          onTaskUpdate={onTaskUpdate}
          onDelete={onDelete}
        />
      ) : (
        <TaskBoard
          tasks={tabFilteredTasks}
          decryptedPayloads={decryptedPayloads}
          isDecrypted={hasActiveKey}
          undecryptableIds={undecryptableIds}
          unsyncedIds={unsyncedIds}
          categories={categories}
          resolveTaskCategoryId={resolveTaskCategoryId}
          resolveCategoryLabel={resolveCategoryLabel}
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
