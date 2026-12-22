import { getApps, initializeApp, type App } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { VaultKeyBundleSchema, type VaultKeyBundle } from '@oscar/shared';
import { VaultKeyConflictError, type IVaultKeyRepository } from './IVaultKeyRepository.js';
import { logger } from '../utils/logger.js';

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
   * Probes Firestore connectivity before the HTTP server accepts traffic.
   * Catches raw SDK/auth errors and rethrows a clean error without leaking secrets.
   */
  public async verifyConnection(): Promise<void> {
    try {
      await this.db.listCollections();
      logger.info('Firestore', 'FirestoreVaultKeyStore connection verified successfully');
    } catch (err: unknown) {
      const errorName = err instanceof Error ? err.name : 'UnknownError';
      logger.error('Firestore', 'FirestoreVaultKeyStore connectivity probe failed', {
        name: errorName,
      });
      throw new Error(
        'FirestoreVaultKeyStore connection verification failed: verify FIREBASE_PROJECT_ID or GOOGLE_CLOUD_PROJECT configuration.',
      );
    }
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
   * Uses a Firestore transaction for optimistic concurrency when `expectedUpdatedAt !== undefined`.
   */
  public async saveKeyBundle(
    uid: string,
    bundle: VaultKeyBundle,
    expectedUpdatedAt?: string | null,
  ): Promise<VaultKeyBundle> {
    const validated = VaultKeyBundleSchema.parse(bundle);
    const docRef = this.db.doc(getBundleDocPath(uid));

    if (expectedUpdatedAt !== undefined) {
      await this.db.runTransaction(async (tx) => {
        const existing = await tx.get(docRef);
        const existingData = existing.exists
          ? (existing.data() as { updatedAt?: string } | undefined)
          : undefined;
        const currentUpdatedAt = existingData?.updatedAt ?? null;
        if (currentUpdatedAt !== expectedUpdatedAt) {
          throw new VaultKeyConflictError();
        }
        tx.set(docRef, validated);
      });
      return validated;
    }

    await docRef.set(validated);
    return validated;
  }
}
