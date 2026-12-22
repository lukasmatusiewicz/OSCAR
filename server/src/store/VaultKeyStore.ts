import { VaultKeyBundleSchema, type VaultKeyBundle } from '@oscar/shared';
import { VaultKeyConflictError, type IVaultKeyRepository } from './IVaultKeyRepository.js';

export { VaultKeyConflictError, type IVaultKeyRepository } from './IVaultKeyRepository.js';

/**
 * In-memory fallback repository for zero-knowledge VaultKeyBundle persistence,
 * scoped strictly by user UID.
 */
export class VaultKeyStore implements IVaultKeyRepository {
  private readonly bundles: Map<string, VaultKeyBundle> = new Map();

  /**
   * Retrieves the wrapped vault key bundle for the given user UID, or null if not enrolled.
   */
  public async getKeyBundle(uid: string): Promise<VaultKeyBundle | null> {
    const existing = this.bundles.get(uid);
    return existing ? structuredClone(existing) : null;
  }

  /**
   * Validates and stores the wrapped vault key bundle for the given user UID.
   * Enforces atomic optimistic concurrency when `expectedUpdatedAt !== undefined`.
   */
  public async saveKeyBundle(
    uid: string,
    bundle: VaultKeyBundle,
    expectedUpdatedAt?: string | null,
  ): Promise<VaultKeyBundle> {
    const validated = VaultKeyBundleSchema.parse(bundle);
    if (expectedUpdatedAt !== undefined) {
      const existing = this.bundles.get(uid);
      const currentUpdatedAt = existing?.updatedAt ?? null;
      if (currentUpdatedAt !== expectedUpdatedAt) {
        throw new VaultKeyConflictError();
      }
    }
    this.bundles.set(uid, structuredClone(validated));
    return structuredClone(validated);
  }

  /**
   * Clears all stored vault key bundles.
   */
  public clear(): void {
    this.bundles.clear();
  }
}

export const vaultKeyStore = new VaultKeyStore();
