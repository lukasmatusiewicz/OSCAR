import { Router, type NextFunction, type Request, type Response } from 'express';
import {
  SaveVaultKeyBundleRequestSchema,
  VaultKeyBundleResponseSchema,
  VaultKeyBundleSchema,
  type VaultKeyBundle,
} from '@oscar/shared';
import { VaultKeyConflictError, type IVaultKeyRepository } from '../store/IVaultKeyRepository.js';

export interface VaultKeysRouterDependencies {
  vaultKeyStore: IVaultKeyRepository;
}

function getAuthenticatedUid(req: Request, res: Response): string | null {
  const uid = req.auth?.uid?.trim();
  if (!uid) {
    res.status(401).json({
      error: 'Unauthorized',
      code: 'UNAUTHORIZED',
      message: 'Authentication required',
    });
    return null;
  }
  return uid;
}

/**
 * Creates the zero-knowledge vault key bundle router.
 * Handles `GET /api/vault/keys` and `PUT /api/vault/keys`, strictly scoped to `req.auth.uid`.
 */
export function createVaultKeysRouter(deps: VaultKeysRouterDependencies): Router {
  const router = Router();

  /**
   * GET /api/vault/keys
   * Returns `{ bundle: VaultKeyBundle | null }` for the authenticated user.
   */
  router.get('/vault/keys', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const uid = getAuthenticatedUid(req, res);
      if (!uid) {
        return;
      }

      const bundle = await deps.vaultKeyStore.getKeyBundle(uid);
      const response = VaultKeyBundleResponseSchema.parse({ bundle });
      res.status(200).json(response);
    } catch (err: unknown) {
      next(err);
    }
  });

  /**
   * PUT /api/vault/keys
   * Validates and persists a VaultKeyBundle (requiring `slots.min(1)`) for the authenticated user.
   * Supports both `{ bundle, expectedUpdatedAt }` (optimistic concurrency) and raw `VaultKeyBundle`.
   */
  router.put('/vault/keys', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const uid = getAuthenticatedUid(req, res);
      if (!uid) {
        return;
      }

      let bundle: VaultKeyBundle;
      let expectedUpdatedAt: string | null | undefined;
      if (req.body && typeof req.body === 'object' && 'bundle' in req.body) {
        const parsedRequest = SaveVaultKeyBundleRequestSchema.parse(req.body);
        bundle = parsedRequest.bundle;
        expectedUpdatedAt = parsedRequest.expectedUpdatedAt;
      } else {
        bundle = VaultKeyBundleSchema.parse(req.body);
      }

      const saved = await deps.vaultKeyStore.saveKeyBundle(uid, bundle, expectedUpdatedAt);
      const response = VaultKeyBundleResponseSchema.parse({ bundle: saved });
      res.status(200).json(response);
    } catch (err: unknown) {
      if (err instanceof VaultKeyConflictError) {
        res.status(409).json({
          error: 'Conflict',
          code: err.code,
          message: err.message,
        });
        return;
      }
      next(err);
    }
  });

  return router;
}
