import '@testing-library/jest-dom';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();

  return {
    get length(): number {
      return store.size;
    },
    clear(): void {
      store.clear();
    },
    getItem(key: string): string | null {
      return store.has(key) ? (store.get(key) ?? null) : null;
    },
    key(index: number): string | null {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string): void {
      store.delete(key);
    },
    setItem(key: string, value: string): void {
      store.set(key, String(value));
    },
  };
}

function hasWorkingLocalStorage(target: object): boolean {
  try {
    if (!('localStorage' in target)) {
      return false;
    }

    const storage = (target as { localStorage?: unknown }).localStorage;
    if (typeof storage !== 'object' || storage === null) {
      return false;
    }

    const candidate = storage as Partial<
      Record<'getItem' | 'setItem' | 'removeItem' | 'clear', unknown>
    >;
    return (
      typeof candidate.getItem === 'function' &&
      typeof candidate.setItem === 'function' &&
      typeof candidate.removeItem === 'function' &&
      typeof candidate.clear === 'function'
    );
  } catch {
    return false;
  }
}

// Ensure WebCrypto is available in jsdom environment from Node's globalThis.crypto
if (!globalThis.window.crypto || !globalThis.window.crypto.subtle) {
  Object.defineProperty(globalThis.window, 'crypto', {
    value: globalThis.crypto,
    writable: true,
    configurable: true,
  });
}

// Ensure localStorage is available in jsdom when Node's experimental localStorage overrides or omits it
if (!hasWorkingLocalStorage(globalThis.window) || !hasWorkingLocalStorage(globalThis)) {
  const memoryStorage = createMemoryStorage();
  Object.defineProperty(globalThis.window, 'localStorage', {
    value: memoryStorage,
    writable: true,
    configurable: true,
  });
  Object.defineProperty(globalThis, 'localStorage', {
    value: memoryStorage,
    writable: true,
    configurable: true,
  });
}
