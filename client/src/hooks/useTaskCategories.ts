import { useState, useCallback, useEffect } from 'react';
import { TaskCategory, TaskEntity } from '@oscar/shared';
import { logger } from '../utils/logger';

export const TASK_CATEGORIES_STORAGE_KEY = 'oscar_task_categories';
export const CUSTOM_CATEGORY_TAG_PREFIX = 'cat:';
const MAX_TAG_LENGTH = 30;
const MAX_TAGS = 8;
const MAX_TAGS_BEFORE_CATEGORY = MAX_TAGS - 1;
const MAX_CATEGORY_ID_LENGTH = MAX_TAG_LENGTH - CUSTOM_CATEGORY_TAG_PREFIX.length;
const MAX_CATEGORY_LABEL_LENGTH = 40;
const CATEGORY_ID_PATTERN = /^[A-Z0-9_]{1,26}$/;

export interface TaskCategoryItem {
  id: string;
  label: string;
  baseCategory: TaskCategory;
  isDefault: boolean;
}

export interface CategoryMutationResult {
  ok: boolean;
  error?: string;
  category?: TaskCategoryItem;
}

export const DEFAULT_TASK_CATEGORIES: readonly TaskCategoryItem[] = [
  { id: 'WORK', label: 'Work', baseCategory: 'WORK', isDefault: true },
  {
    id: 'INTERVIEW_PREP',
    label: 'Interview Prep',
    baseCategory: 'INTERVIEW_PREP',
    isDefault: true,
  },
  { id: 'FINANCE', label: 'Finance', baseCategory: 'FINANCE', isDefault: true },
  { id: 'PERSONAL', label: 'Personal', baseCategory: 'PERSONAL', isDefault: true },
  { id: 'HEALTH', label: 'Health', baseCategory: 'HEALTH', isDefault: true },
  { id: 'OTHER', label: 'Other', baseCategory: 'OTHER', isDefault: true },
];

const DEFAULT_CATEGORY_IDS = new Set(DEFAULT_TASK_CATEGORIES.map((c) => c.id));
const VALID_BASE_CATEGORIES = new Set<string>(DEFAULT_TASK_CATEGORIES.map((c) => c.baseCategory));

function slugifyCategoryId(label: string, existingIds: Set<string>): string {
  const baseSlug = label
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  const safeBase = (baseSlug || 'CUSTOM').slice(0, MAX_CATEGORY_ID_LENGTH);

  if (!existingIds.has(safeBase)) {
    return safeBase;
  }

  let counter = 2;
  while (counter < 1000) {
    const suffix = `_${counter}`;
    const candidate = `${safeBase.slice(0, MAX_CATEGORY_ID_LENGTH - suffix.length)}${suffix}`;
    if (!existingIds.has(candidate)) {
      return candidate;
    }
    counter += 1;
  }

  return `CAT_${Date.now().toString(36).toUpperCase()}`.slice(0, MAX_CATEGORY_ID_LENGTH);
}

function isValidCategoryItem(value: unknown): value is TaskCategoryItem {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  if (typeof candidate.id !== 'string' || !CATEGORY_ID_PATTERN.test(candidate.id)) {
    return false;
  }
  if (typeof candidate.label !== 'string') {
    return false;
  }
  const trimmedLabel = candidate.label.trim();
  if (trimmedLabel.length < 1 || trimmedLabel.length > MAX_CATEGORY_LABEL_LENGTH) {
    return false;
  }
  return (
    typeof candidate.baseCategory === 'string' &&
    VALID_BASE_CATEGORIES.has(candidate.baseCategory) &&
    typeof candidate.isDefault === 'boolean'
  );
}

function loadCategoriesFromStorage(): TaskCategoryItem[] {
  if (typeof window === 'undefined' || !window.localStorage) {
    return DEFAULT_TASK_CATEGORIES.map((c) => ({ ...c }));
  }

  try {
    const raw = window.localStorage.getItem(TASK_CATEGORIES_STORAGE_KEY);
    if (!raw) {
      return DEFAULT_TASK_CATEGORIES.map((c) => ({ ...c }));
    }
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return DEFAULT_TASK_CATEGORIES.map((c) => ({ ...c }));
    }
    const seenIds = new Set<string>();
    const valid: TaskCategoryItem[] = [];
    for (const item of parsed) {
      if (isValidCategoryItem(item) && !seenIds.has(item.id)) {
        seenIds.add(item.id);
        valid.push(item);
      }
    }
    if (valid.length === 0 || !valid.some((c) => c.id === 'OTHER')) {
      return DEFAULT_TASK_CATEGORIES.map((c) => ({ ...c }));
    }
    return valid;
  } catch (err: unknown) {
    logger.warn(
      'useTaskCategories',
      `Failed to read categories from localStorage: ${err instanceof Error ? err.message : String(err)}`,
    );
    return DEFAULT_TASK_CATEGORIES.map((c) => ({ ...c }));
  }
}

function persistCategoriesToStorage(categories: TaskCategoryItem[]): void {
  if (typeof window === 'undefined' || !window.localStorage) {
    return;
  }

  try {
    window.localStorage.setItem(TASK_CATEGORIES_STORAGE_KEY, JSON.stringify(categories));
  } catch (err: unknown) {
    logger.warn(
      'useTaskCategories',
      `Failed to persist categories to localStorage: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

export function buildCategoryTags(
  existingTags: readonly string[] | undefined,
  categoryId: string,
): string[] {
  const cleaned = (existingTags ?? []).filter(
    (tag) => !tag.toLowerCase().startsWith(CUSTOM_CATEGORY_TAG_PREFIX),
  );
  if (DEFAULT_CATEGORY_IDS.has(categoryId)) {
    return cleaned;
  }
  const tagValue = `${CUSTOM_CATEGORY_TAG_PREFIX}${categoryId}`.slice(0, MAX_TAG_LENGTH);
  return [...cleaned.slice(0, MAX_TAGS_BEFORE_CATEGORY), tagValue];
}

export function resolveTaskCategoryIdFromList(
  task: Pick<TaskEntity, 'category' | 'tags'>,
  categories: readonly TaskCategoryItem[],
): string {
  const ids = new Set(categories.map((c) => c.id));
  const tags = task.tags ?? [];
  for (const tag of tags) {
    if (tag.toLowerCase().startsWith(CUSTOM_CATEGORY_TAG_PREFIX)) {
      const catId = tag.slice(CUSTOM_CATEGORY_TAG_PREFIX.length);
      if (ids.has(catId)) {
        return catId;
      }
    }
  }
  if (ids.has(task.category)) {
    return task.category;
  }
  return 'OTHER';
}

/**
 * Manages built-in and user-editable custom task categories persisted in localStorage.
 * Custom categories map onto a valid server-side TaskCategory base enum plus a `cat:<id>` tag.
 */
export function useTaskCategories() {
  const [categories, setCategories] = useState<TaskCategoryItem[]>(loadCategoriesFromStorage);

  useEffect(() => {
    persistCategoriesToStorage(categories);
  }, [categories]);

  const addCategory = useCallback(
    (label: string): CategoryMutationResult => {
      const trimmed = label.trim();
      if (!trimmed) {
        return { ok: false, error: 'Category label cannot be empty.' };
      }
      if (trimmed.length > MAX_CATEGORY_LABEL_LENGTH) {
        return {
          ok: false,
          error: `Category label must be at most ${MAX_CATEGORY_LABEL_LENGTH} characters.`,
        };
      }
      const lower = trimmed.toLowerCase();
      if (categories.some((c) => c.label.toLowerCase() === lower)) {
        return { ok: false, error: 'A category with this label already exists.' };
      }
      const existingIds = new Set(categories.map((c) => c.id));
      const newCategory: TaskCategoryItem = {
        id: slugifyCategoryId(trimmed, existingIds),
        label: trimmed,
        baseCategory: 'OTHER',
        isDefault: false,
      };
      setCategories((prev) => [...prev, newCategory]);
      return { ok: true, category: newCategory };
    },
    [categories],
  );

  const renameCategory = useCallback(
    (id: string, newLabel: string): CategoryMutationResult => {
      const trimmed = newLabel.trim();
      if (!trimmed) {
        return { ok: false, error: 'Category label cannot be empty.' };
      }
      if (trimmed.length > MAX_CATEGORY_LABEL_LENGTH) {
        return {
          ok: false,
          error: `Category label must be at most ${MAX_CATEGORY_LABEL_LENGTH} characters.`,
        };
      }
      const target = categories.find((c) => c.id === id);
      if (!target) {
        return { ok: false, error: 'Category not found.' };
      }
      const lower = trimmed.toLowerCase();
      if (categories.some((c) => c.id !== id && c.label.toLowerCase() === lower)) {
        return { ok: false, error: 'A category with this label already exists.' };
      }
      const updated: TaskCategoryItem = { ...target, label: trimmed };
      setCategories((prev) => prev.map((c) => (c.id === id ? updated : c)));
      return { ok: true, category: updated };
    },
    [categories],
  );

  const deleteCategory = useCallback(
    (id: string): CategoryMutationResult => {
      if (id === 'OTHER') {
        return { ok: false, error: 'The Other category cannot be deleted.' };
      }
      const target = categories.find((c) => c.id === id);
      if (!target) {
        return { ok: false, error: 'Category not found.' };
      }
      setCategories((prev) => prev.filter((c) => c.id !== id));
      return { ok: true };
    },
    [categories],
  );

  const resolveTaskCategoryId = useCallback(
    (task: Pick<TaskEntity, 'category' | 'tags'>): string =>
      resolveTaskCategoryIdFromList(task, categories),
    [categories],
  );

  const resolveCategoryLabel = useCallback(
    (id: string): string => categories.find((c) => c.id === id)?.label ?? 'Other',
    [categories],
  );

  const getBaseCategory = useCallback(
    (categoryId: string): TaskCategory =>
      categories.find((c) => c.id === categoryId)?.baseCategory ?? 'OTHER',
    [categories],
  );

  return {
    categories,
    addCategory,
    renameCategory,
    deleteCategory,
    resolveTaskCategoryId,
    resolveCategoryLabel,
    buildCategoryTags,
    getBaseCategory,
  };
}
