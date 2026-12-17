import type { VaultKeyBundle } from '@oscar/shared';

/**
 * Repository contract for zero-knowledge wrapped vault key bundle persistence.
 * Implementations store only wrapped DEK slots, salts, IVs, and public metadata.
 */
export interface IVaultKeyRepository {
  /**
   * Retrieves the wrapped vault key bundle for the given user UID, or null if not enrolled.
   */
  getKeyBundle(uid: string): Promise<VaultKeyBundle | null>;

  /**
   * Persists or updates the wrapped vault key bundle for the given user UID.
   */
  saveKeyBundle(uid: string, bundle: VaultKeyBundle): Promise<VaultKeyBundle>;

  /**
   * Removes all persisted key bundles (used for test teardown).
   */
  clear?(): Promise<void> | void;
}
