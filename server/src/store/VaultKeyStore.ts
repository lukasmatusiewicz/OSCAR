import { VaultKeyBundleSchema, type VaultKeyBundle } from '@oscar/shared';
import type { IVaultKeyRepository } from './IVaultKeyRepository.js';

export type { IVaultKeyRepository } from './IVaultKeyRepository.js';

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
   */
  public async saveKeyBundle(uid: string, bundle: VaultKeyBundle): Promise<VaultKeyBundle> {
    const validated = VaultKeyBundleSchema.parse(bundle);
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
