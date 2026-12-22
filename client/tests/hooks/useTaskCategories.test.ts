import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import {
  useTaskCategories,
  DEFAULT_TASK_CATEGORIES,
  TASK_CATEGORIES_STORAGE_KEY,
  buildCategoryTags,
  resolveTaskCategoryIdFromList,
} from '../../src/hooks/useTaskCategories';
import { logger } from '../../src/utils/logger';

describe('useTaskCategories', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it('initializes with default categories and persists to localStorage', () => {
    const { result } = renderHook(() => useTaskCategories());

    expect(result.current.categories).toHaveLength(DEFAULT_TASK_CATEGORIES.length);
    expect(result.current.categories.map((c) => c.id)).toEqual([
      'WORK',
      'INTERVIEW_PREP',
      'FINANCE',
      'PERSONAL',
      'HEALTH',
      'OTHER',
    ]);
    expect(window.localStorage.getItem(TASK_CATEGORIES_STORAGE_KEY)).toBeTruthy();
  });

  it('adds, renames, and deletes custom categories with validation', () => {
    const { result } = renderHook(() => useTaskCategories());

    // Empty / whitespace rejected
    act(() => {
      expect(result.current.addCategory('   ')).toEqual({
        ok: false,
        error: 'Category label cannot be empty.',
      });
    });

    // Too long rejected
    act(() => {
      expect(result.current.addCategory('a'.repeat(41)).ok).toBe(false);
    });

    // Add valid custom category
    let addedId = '';
    act(() => {
      const res = result.current.addCategory('Reading List');
      expect(res.ok).toBe(true);
      expect(res.category?.label).toBe('Reading List');
      expect(res.category?.baseCategory).toBe('OTHER');
      expect(res.category?.isDefault).toBe(false);
      addedId = res.category?.id ?? '';
    });
    expect(addedId).toBe('READING_LIST');

    // Duplicate case-insensitive rejected
    act(() => {
      const res = result.current.addCategory('reading list');
      expect(res.ok).toBe(false);
      expect(res.error).toMatch(/already exists/i);
    });

    // Rename validation & success
    act(() => {
      expect(result.current.renameCategory(addedId, '').ok).toBe(false);
      expect(result.current.renameCategory(addedId, 'x'.repeat(41)).ok).toBe(false);
      expect(result.current.renameCategory('UNKNOWN_ID', 'New').ok).toBe(false);
      expect(result.current.renameCategory(addedId, 'work').ok).toBe(false);
      expect(result.current.renameCategory(addedId, 'Books & Essays').ok).toBe(true);
    });
    expect(result.current.resolveCategoryLabel(addedId)).toBe('Books & Essays');

    // Protect OTHER from deletion
    act(() => {
      const res = result.current.deleteCategory('OTHER');
      expect(res.ok).toBe(false);
      expect(res.error).toMatch(/cannot be deleted/i);
    });

    // Unknown id deletion rejected
    act(() => {
      expect(result.current.deleteCategory('NON_EXISTENT').ok).toBe(false);
    });

    // Delete custom category
    act(() => {
      expect(result.current.deleteCategory(addedId).ok).toBe(true);
    });
    expect(result.current.categories.some((c) => c.id === addedId)).toBe(false);
    expect(result.current.resolveCategoryLabel(addedId)).toBe('Other');
  });

  it('resolves task category ids from cat:* tags and falls back to OTHER', () => {
    const { result } = renderHook(() => useTaskCategories());

    let customId = '';
    act(() => {
      customId = result.current.addCategory('Hobbies').category?.id ?? '';
    });

    expect(
      result.current.resolveTaskCategoryId({ category: 'OTHER', tags: [`cat:${customId}`] }),
    ).toBe(customId);
    expect(result.current.resolveTaskCategoryId({ category: 'FINANCE', tags: [] })).toBe('FINANCE');
    expect(
      result.current.resolveTaskCategoryId({ category: 'OTHER', tags: ['cat:DELETED_CAT'] }),
    ).toBe('OTHER');

    expect(resolveTaskCategoryIdFromList({ category: 'WORK', tags: [] }, [])).toBe('OTHER');
    expect(result.current.getBaseCategory(customId)).toBe('OTHER');
    expect(result.current.getBaseCategory('UNKNOWN')).toBe('OTHER');
    expect(result.current.getBaseCategory('FINANCE')).toBe('FINANCE');
  });

  it('builds category tags cleanly for default and custom categories', () => {
    expect(buildCategoryTags(['urgent', 'cat:OLD_CAT'], 'WORK')).toEqual(['urgent']);
    expect(buildCategoryTags(['urgent', 'cat:OLD_CAT'], 'HOBBIES')).toEqual([
      'urgent',
      'cat:HOBBIES',
    ]);
  });

  it('handles corrupt localStorage data and storage write errors gracefully', () => {
    const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => {});

    window.localStorage.setItem(TASK_CATEGORIES_STORAGE_KEY, '{not-json');
    const { result: corruptResult } = renderHook(() => useTaskCategories());
    expect(corruptResult.current.categories).toHaveLength(DEFAULT_TASK_CATEGORIES.length);
    expect(warnSpy).toHaveBeenCalled();

    window.localStorage.setItem(TASK_CATEGORIES_STORAGE_KEY, JSON.stringify({ invalid: true }));
    const { result: nonArrayResult } = renderHook(() => useTaskCategories());
    expect(nonArrayResult.current.categories).toHaveLength(DEFAULT_TASK_CATEGORIES.length);

    window.localStorage.setItem(TASK_CATEGORIES_STORAGE_KEY, JSON.stringify([]));
    const { result: emptyResult } = renderHook(() => useTaskCategories());
    expect(emptyResult.current.categories).toHaveLength(DEFAULT_TASK_CATEGORIES.length);

    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('Quota exceeded');
    });
    const { result: writeErrResult } = renderHook(() => useTaskCategories());
    act(() => {
      writeErrResult.current.addCategory('ErrCat');
    });
    expect(warnSpy).toHaveBeenCalledWith(
      'useTaskCategories',
      expect.stringContaining('Quota exceeded'),
    );
  });

  it('loads persisted custom categories from localStorage on mount', () => {
    const stored = [
      ...DEFAULT_TASK_CATEGORIES,
      { id: 'TRAVEL', label: 'Travel', baseCategory: 'OTHER', isDefault: false },
    ];
    window.localStorage.setItem(TASK_CATEGORIES_STORAGE_KEY, JSON.stringify(stored));

    const { result } = renderHook(() => useTaskCategories());
    expect(result.current.categories.some((c) => c.id === 'TRAVEL')).toBe(true);
    expect(result.current.resolveCategoryLabel('TRAVEL')).toBe('Travel');
  });

  it('generates unique slug ids when labels normalize to the same slug', () => {
    const { result } = renderHook(() => useTaskCategories());

    let id1 = '';
    let id2 = '';
    let id3 = '';
    act(() => {
      id1 = result.current.addCategory('Q&A').category?.id ?? '';
    });
    act(() => {
      id2 = result.current.addCategory('Q-A').category?.id ?? '';
    });
    act(() => {
      id3 = result.current.addCategory('!!!').category?.id ?? '';
    });

    expect(id1).toBe('Q_A');
    expect(id2).toBe('Q_A_2');
    expect(id3).toBe('CUSTOM');
  });

  it('rejects invalid baseCategory, prototype-key ids, oversized labels, and deduplicates stored ids', () => {
    const stored = [
      ...DEFAULT_TASK_CATEGORIES,
      { id: '__proto__', label: 'Proto', baseCategory: 'OTHER', isDefault: false },
      { id: 'constructor', label: 'Ctor', baseCategory: 'OTHER', isDefault: false },
      { id: 'BAD_BASE', label: 'Bad Base', baseCategory: 'INVALID_ENUM', isDefault: false },
      { id: 'TOO_LONG_LABEL', label: 'x'.repeat(41), baseCategory: 'OTHER', isDefault: false },
      { id: 'VALID_CUSTOM', label: 'Valid Custom', baseCategory: 'WORK', isDefault: false },
      { id: 'VALID_CUSTOM', label: 'Duplicate Custom', baseCategory: 'WORK', isDefault: false },
    ];
    window.localStorage.setItem(TASK_CATEGORIES_STORAGE_KEY, JSON.stringify(stored));

    const { result } = renderHook(() => useTaskCategories());
    const ids = result.current.categories.map((c) => c.id);

    expect(ids).not.toContain('__proto__');
    expect(ids).not.toContain('constructor');
    expect(ids).not.toContain('BAD_BASE');
    expect(ids).not.toContain('TOO_LONG_LABEL');
    expect(ids.filter((id) => id === 'VALID_CUSTOM')).toHaveLength(1);
    expect(result.current.resolveCategoryLabel('VALID_CUSTOM')).toBe('Valid Custom');
  });
});
