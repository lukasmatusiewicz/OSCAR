import { getApps, initializeApp, type App } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { VaultKeyBundleSchema, type VaultKeyBundle } from '@oscar/shared';
import type { IVaultKeyRepository } from './IVaultKeyRepository.js';

export interface FirestoreVaultKeyStoreOptions {
  firestore?: Firestore;
  projectId?: string;
}

function getBundleDocPath(uid: string): string {
  const trimmed = uid.trim();
  if (trimmed.length === 0 || trimmed.includes('/')) {
    throw new Error('Invalid user UID for vault key bundle path');
  }
  return `users/${trimmed}/vault/keyBundle`;
}

function resolveFirestore(options?: FirestoreVaultKeyStoreOptions): Firestore {
  if (options?.firestore) {
    return options.firestore;
  }
  const apps = getApps();
  if (apps.length > 0) {
    return getFirestore(apps[0] as App);
  }
  const projectId = options?.projectId ?? process.env.FIREBASE_PROJECT_ID?.trim();
  const app = projectId ? initializeApp({ projectId }) : initializeApp();
  return getFirestore(app);
}

/**
 * Firestore persistence implementation of IVaultKeyRepository.
 * Reads and writes zero-knowledge wrapped key bundles at `users/{uid}/vault/keyBundle`.
 */
export class FirestoreVaultKeyStore implements IVaultKeyRepository {
  private readonly db: Firestore;

  constructor(options?: FirestoreVaultKeyStoreOptions) {
    this.db = resolveFirestore(options);
  }

  /**
   * Retrieves and validates the user's wrapped VaultKeyBundle from `users/{uid}/vault/keyBundle`.
   */
  public async getKeyBundle(uid: string): Promise<VaultKeyBundle | null> {
    const doc = await this.db.doc(getBundleDocPath(uid)).get();
    if (!doc.exists) {
      return null;
    }
    return VaultKeyBundleSchema.parse(doc.data());
  }

  /**
   * Validates and persists the user's wrapped VaultKeyBundle at `users/{uid}/vault/keyBundle`.
   */
  public async saveKeyBundle(uid: string, bundle: VaultKeyBundle): Promise<VaultKeyBundle> {
    const validated = VaultKeyBundleSchema.parse(bundle);
    await this.db.doc(getBundleDocPath(uid)).set(validated);
    return validated;
  }
}
