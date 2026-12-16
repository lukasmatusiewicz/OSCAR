import { FirebaseApp, getApp, getApps, initializeApp } from 'firebase/app';
import {
  Auth,
  GoogleAuthProvider,
  Unsubscribe,
  User,
  getAuth,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
} from 'firebase/auth';

interface FirebaseClientConfig {
  apiKey: string;
  authDomain?: string;
  projectId?: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId?: string;
}

let cachedAuth: Auth | null = null;

function readEnvString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

/**
 * Returns true iff VITE_FIREBASE_API_KEY is configured as a non-empty string.
 * When false, the client runs in local dev/test mode without Firebase Auth gating.
 */
export function isFirebaseAuthConfigured(): boolean {
  const apiKey = import.meta.env?.VITE_FIREBASE_API_KEY;
  return typeof apiKey === 'string' && apiKey.trim().length > 0;
}

function getFirebaseConfig(): FirebaseClientConfig {
  const apiKey = readEnvString(import.meta.env?.VITE_FIREBASE_API_KEY) ?? '';
  return {
    apiKey,
    authDomain: readEnvString(import.meta.env?.VITE_FIREBASE_AUTH_DOMAIN),
    projectId: readEnvString(import.meta.env?.VITE_FIREBASE_PROJECT_ID),
    storageBucket: readEnvString(import.meta.env?.VITE_FIREBASE_STORAGE_BUCKET),
    messagingSenderId: readEnvString(import.meta.env?.VITE_FIREBASE_MESSAGING_SENDER_ID),
    appId: readEnvString(import.meta.env?.VITE_FIREBASE_APP_ID),
  };
}

/**
 * Lazily initializes and returns the Firebase Auth instance when configured,
 * or null when VITE_FIREBASE_API_KEY is unset.
 */
export function getFirebaseAuth(): Auth | null {
  if (!isFirebaseAuthConfigured()) {
    return null;
  }

  if (cachedAuth) {
    return cachedAuth;
  }

  const app: FirebaseApp = getApps().length > 0 ? getApp() : initializeApp(getFirebaseConfig());
  cachedAuth = getAuth(app);
  return cachedAuth;
}

/**
 * Clears cached Auth instance (intended for isolated unit tests).
 */
export function resetFirebaseAuthForTesting(): void {
  cachedAuth = null;
}

/**
 * Initiates Google Sign-In via Firebase popup flow.
 * Returns null without throwing when Firebase Auth is not configured.
 */
export async function signInWithGoogle(): Promise<User | null> {
  const auth = getFirebaseAuth();
  if (!auth) {
    return null;
  }

  const provider = new GoogleAuthProvider();
  const credential = await signInWithPopup(auth, provider);
  return credential.user;
}

/**
 * Signs out the current Firebase Auth user.
 * No-ops safely when Firebase Auth is not configured.
 */
export async function signOutUser(): Promise<void> {
  const auth = getFirebaseAuth();
  if (!auth) {
    return;
  }

  await signOut(auth);
}

/**
 * Subscribes to Firebase Auth state changes.
 * When Firebase Auth is not configured, invokes callback(null) and returns a no-op unsubscribe.
 */
export function subscribeToAuthState(callback: (user: User | null) => void): Unsubscribe {
  const auth = getFirebaseAuth();
  if (!auth) {
    callback(null);
    return () => {};
  }

  return onAuthStateChanged(auth, callback);
}

/**
 * Resolves the current user's Firebase ID token, or null if unauthenticated/unconfigured.
 */
export async function getCurrentIdToken(): Promise<string | null> {
  const auth = getFirebaseAuth();
  if (!auth?.currentUser) {
    return null;
  }

  const token = await auth.currentUser.getIdToken();
  return token ?? null;
}
