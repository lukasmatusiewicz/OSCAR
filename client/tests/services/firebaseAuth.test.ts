import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const mockInitializeApp = vi.fn();
const mockGetApp = vi.fn();
const mockGetApps = vi.fn();
const mockGetAuth = vi.fn();
const mockSignInWithPopup = vi.fn();
const mockSignOut = vi.fn();
const mockOnAuthStateChanged = vi.fn();
const mockGoogleAuthProvider = vi.fn();

vi.mock('firebase/app', () => ({
  initializeApp: (...args: unknown[]) => mockInitializeApp(...args),
  getApp: (...args: unknown[]) => mockGetApp(...args),
  getApps: (...args: unknown[]) => mockGetApps(...args),
}));

vi.mock('firebase/auth', () => ({
  getAuth: (...args: unknown[]) => mockGetAuth(...args),
  signInWithPopup: (...args: unknown[]) => mockSignInWithPopup(...args),
  signOut: (...args: unknown[]) => mockSignOut(...args),
  onAuthStateChanged: (...args: unknown[]) => mockOnAuthStateChanged(...args),
  GoogleAuthProvider: function GoogleAuthProviderMock(this: object) {
    mockGoogleAuthProvider();
    return this;
  },
}));

import {
  getCurrentIdToken,
  getFirebaseAuth,
  isFirebaseAuthConfigured,
  resetFirebaseAuthForTesting,
  signInWithGoogle,
  signOutUser,
  subscribeToAuthState,
} from '../../src/services/firebaseAuth';

describe('firebaseAuth service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    resetFirebaseAuthForTesting();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    resetFirebaseAuthForTesting();
  });

  describe('when VITE_FIREBASE_API_KEY is unset or blank', () => {
    it('isFirebaseAuthConfigured returns false when unset or whitespace', () => {
      vi.stubEnv('VITE_FIREBASE_API_KEY', '');
      expect(isFirebaseAuthConfigured()).toBe(false);

      vi.stubEnv('VITE_FIREBASE_API_KEY', '   ');
      expect(isFirebaseAuthConfigured()).toBe(false);
    });

    it('degrades all helpers safely without initializing Firebase', async () => {
      vi.stubEnv('VITE_FIREBASE_API_KEY', '');

      expect(getFirebaseAuth()).toBeNull();
      expect(await signInWithGoogle()).toBeNull();
      await expect(signOutUser()).resolves.toBeUndefined();
      expect(await getCurrentIdToken()).toBeNull();

      const callback = vi.fn();
      const unsubscribe = subscribeToAuthState(callback);
      expect(callback).toHaveBeenCalledWith(null);
      expect(() => unsubscribe()).not.toThrow();

      expect(mockInitializeApp).not.toHaveBeenCalled();
      expect(mockGetAuth).not.toHaveBeenCalled();
      expect(mockSignInWithPopup).not.toHaveBeenCalled();
      expect(mockSignOut).not.toHaveBeenCalled();
      expect(mockOnAuthStateChanged).not.toHaveBeenCalled();
    });
  });

  describe('when VITE_FIREBASE_API_KEY is configured', () => {
    beforeEach(() => {
      vi.stubEnv('VITE_FIREBASE_API_KEY', 'test-api-key');
      vi.stubEnv('VITE_FIREBASE_AUTH_DOMAIN', 'oscar-test.firebaseapp.com');
      vi.stubEnv('VITE_FIREBASE_PROJECT_ID', 'oscar-test');
    });

    it('isFirebaseAuthConfigured returns true', () => {
      expect(isFirebaseAuthConfigured()).toBe(true);
    });

    it('lazily initializes Firebase App and caches Auth instance', () => {
      const fakeApp = { name: '[DEFAULT]' };
      const fakeAuth = { currentUser: null };
      mockGetApps.mockReturnValue([]);
      mockInitializeApp.mockReturnValue(fakeApp);
      mockGetAuth.mockReturnValue(fakeAuth);

      const auth1 = getFirebaseAuth();
      const auth2 = getFirebaseAuth();

      expect(auth1).toBe(fakeAuth);
      expect(auth2).toBe(fakeAuth);
      expect(mockInitializeApp).toHaveBeenCalledTimes(1);
      expect(mockInitializeApp).toHaveBeenCalledWith(
        expect.objectContaining({
          apiKey: 'test-api-key',
          authDomain: 'oscar-test.firebaseapp.com',
          projectId: 'oscar-test',
        }),
      );
      expect(mockGetAuth).toHaveBeenCalledWith(fakeApp);
    });

    it('reuses existing Firebase App when getApps() is non-empty', () => {
      const existingApp = { name: '[DEFAULT]' };
      const fakeAuth = { currentUser: null };
      mockGetApps.mockReturnValue([existingApp]);
      mockGetApp.mockReturnValue(existingApp);
      mockGetAuth.mockReturnValue(fakeAuth);

      const auth = getFirebaseAuth();

      expect(auth).toBe(fakeAuth);
      expect(mockInitializeApp).not.toHaveBeenCalled();
      expect(mockGetApp).toHaveBeenCalledTimes(1);
      expect(mockGetAuth).toHaveBeenCalledWith(existingApp);
    });

    it('signInWithGoogle opens popup with GoogleAuthProvider and returns user', async () => {
      const fakeUser = { uid: 'user-123', email: 'user@example.com' };
      const fakeAuth = { currentUser: fakeUser };
      mockGetApps.mockReturnValue([{}]);
      mockGetApp.mockReturnValue({});
      mockGetAuth.mockReturnValue(fakeAuth);
      mockSignInWithPopup.mockResolvedValue({ user: fakeUser });

      const result = await signInWithGoogle();

      expect(result).toBe(fakeUser);
      expect(mockGoogleAuthProvider).toHaveBeenCalledTimes(1);
      expect(mockSignInWithPopup).toHaveBeenCalledWith(fakeAuth, expect.any(Object));
    });

    it('signOutUser delegates to Firebase signOut', async () => {
      const fakeAuth = { currentUser: null };
      mockGetApps.mockReturnValue([{}]);
      mockGetApp.mockReturnValue({});
      mockGetAuth.mockReturnValue(fakeAuth);
      mockSignOut.mockResolvedValue(undefined);

      await signOutUser();

      expect(mockSignOut).toHaveBeenCalledWith(fakeAuth);
    });

    it('subscribeToAuthState delegates to onAuthStateChanged', () => {
      const fakeAuth = { currentUser: null };
      const unsubscribeMock = vi.fn();
      const callback = vi.fn();
      mockGetApps.mockReturnValue([{}]);
      mockGetApp.mockReturnValue({});
      mockGetAuth.mockReturnValue(fakeAuth);
      mockOnAuthStateChanged.mockReturnValue(unsubscribeMock);

      const unsubscribe = subscribeToAuthState(callback);

      expect(mockOnAuthStateChanged).toHaveBeenCalledWith(fakeAuth, callback);
      expect(unsubscribe).toBe(unsubscribeMock);
    });

    it('getCurrentIdToken returns null when currentUser is null and returns token when signed in', async () => {
      const fakeAuth: { currentUser: { getIdToken: () => Promise<string | null> } | null } = {
        currentUser: null,
      };
      mockGetApps.mockReturnValue([{}]);
      mockGetApp.mockReturnValue({});
      mockGetAuth.mockReturnValue(fakeAuth);

      expect(await getCurrentIdToken()).toBeNull();

      fakeAuth.currentUser = {
        getIdToken: vi.fn().mockResolvedValue('firebase-id-token-abc'),
      };
      expect(await getCurrentIdToken()).toBe('firebase-id-token-abc');
    });
  });
});
