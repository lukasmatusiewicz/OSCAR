import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { THEME_STORAGE_KEY, useTheme } from '../../src/hooks/useTheme';

describe('useTheme', () => {
  const originalMatchMedia = window.matchMedia;

  beforeEach(() => {
    window.localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
  });

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
    vi.restoreAllMocks();
    window.localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
  });

  it('persists selected theme in localStorage and applies data-theme on documentElement', () => {
    const { result } = renderHook(() => useTheme());

    expect(result.current.theme).toBe('system');

    act(() => {
      result.current.setTheme('dark');
    });

    expect(result.current.theme).toBe('dark');
    expect(result.current.resolvedTheme).toBe('dark');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');

    act(() => {
      result.current.setTheme('light');
    });

    expect(result.current.theme).toBe('light');
    expect(result.current.resolvedTheme).toBe('light');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
  });

  it('subscribes to prefers-color-scheme changes in system mode and cleans up on unmount', () => {
    let changeHandler: ((event: MediaQueryListEvent) => void) | null = null;
    const addEventListener = vi.fn((_type: string, handler: (event: MediaQueryListEvent) => void) => {
      changeHandler = handler;
    });
    const removeEventListener = vi.fn();

    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener,
      removeEventListener,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));

    const { result, unmount } = renderHook(() => useTheme());
    expect(result.current.resolvedTheme).toBe('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(addEventListener).toHaveBeenCalledWith('change', expect.any(Function));

    act(() => {
      changeHandler?.({ matches: true } as MediaQueryListEvent);
    });
    expect(result.current.resolvedTheme).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');

    unmount();
    expect(removeEventListener).toHaveBeenCalledWith('change', expect.any(Function));
  });

  it('reads stored theme on mount and falls back gracefully when localStorage or matchMedia is unavailable', () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    const { result, unmount } = renderHook(() => useTheme());
    expect(result.current.theme).toBe('dark');
    expect(result.current.resolvedTheme).toBe('dark');
    unmount();

    // Invalid stored value falls back to system
    window.localStorage.setItem(THEME_STORAGE_KEY, 'invalid-mode');
    const { result: res2, unmount: unmount2 } = renderHook(() => useTheme());
    expect(res2.current.theme).toBe('system');
    unmount2();

    // localStorage throws on read/write
    vi.spyOn(window.localStorage, 'getItem').mockImplementation(() => {
      throw new Error('storage blocked');
    });
    vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => {
      throw new Error('storage full');
    });
    const { result: res3 } = renderHook(() => useTheme());
    expect(res3.current.theme).toBe('system');
    act(() => {
      res3.current.setTheme('dark');
    });
    expect(res3.current.resolvedTheme).toBe('dark');
  });

  it('handles matchMedia matching dark mode or omitting matchMedia/addEventListener', () => {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: true,
      media: query,
      onchange: null,
    }));
    const { result, unmount } = renderHook(() => useTheme());
    expect(result.current.resolvedTheme).toBe('dark');
    unmount();

    Object.defineProperty(window, 'matchMedia', {
      value: undefined,
      writable: true,
      configurable: true,
    });
    const { result: res2 } = renderHook(() => useTheme());
    expect(res2.current.resolvedTheme).toBe('light');
  });
});
