import type { VaultKeyBundle } from '@oscar/shared';

/**
 * Error thrown when a conditional `saveKeyBundle` detects a concurrent modification
 * (`expectedUpdatedAt` does not match the currently persisted `updatedAt`).
 */
export class VaultKeyConflictError extends Error {
  public readonly status = 409;
  public readonly code = 'BUNDLE_CONFLICT';

  constructor(
    message = 'Vault key bundle was modified concurrently. Please refresh and try again.',
  ) {
    super(message);
    this.name = 'VaultKeyConflictError';
  }
}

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
   * When `expectedUpdatedAt` is provided (including `null` for initial creation),
   * performs an atomic compare-and-swap and throws `VaultKeyConflictError` on mismatch.
   */
  saveKeyBundle(
    uid: string,
    bundle: VaultKeyBundle,
    expectedUpdatedAt?: string | null,
  ): Promise<VaultKeyBundle>;

  /**
   * Removes all persisted key bundles (used for test teardown).
   */
  clear?(): Promise<void> | void;
}
