import express, { Router, type NextFunction, type Request, type Response } from 'express';
import {
  CreateDocumentRequestSchema,
  DocumentIdSchema,
  DocumentListResponseSchema,
  DocumentResponseSchema,
  LOCAL_BLOB_MAX_BYTES,
  UpdateDocumentRequestSchema,
} from '@oscar/shared';
import { NotFoundError } from '../middleware/errorHandler.js';
import type { IVaultDocumentRepository } from '../store/IVaultDocumentRepository.js';

export interface VaultDocumentsRouterDependencies {
  vaultDocumentStore: IVaultDocumentRepository;
  disableBlobRoutes?: boolean;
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
 * Creates the zero-knowledge confidential document vault router.
 * Handles `/api/vault/documents` and `/api/vault/documents/:id(/blob)`,
 * strictly scoped to `req.auth.uid`.
 */
export function createVaultDocumentsRouter(deps: VaultDocumentsRouterDependencies): Router {
  const router = Router();

  router.get('/vault/documents', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const uid = getAuthenticatedUid(req, res);
      if (!uid) {
        return;
      }

      const documents = await deps.vaultDocumentStore.listDocuments(uid);
      const response = DocumentListResponseSchema.parse({ documents });
      res.status(200).json(response);
    } catch (err: unknown) {
      next(err);
    }
  });

  router.post('/vault/documents', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const uid = getAuthenticatedUid(req, res);
      if (!uid) {
        return;
      }

      const input = CreateDocumentRequestSchema.parse(req.body);
      const document = await deps.vaultDocumentStore.createDocument(uid, input);
      const response = DocumentResponseSchema.parse({ document });
      res.status(201).json(response);
    } catch (err: unknown) {
      next(err);
    }
  });

  router.patch('/vault/documents/:id', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const uid = getAuthenticatedUid(req, res);
      if (!uid) {
        return;
      }

      const id = DocumentIdSchema.parse(req.params.id);
      const input = UpdateDocumentRequestSchema.parse(req.body);
      const updated = await deps.vaultDocumentStore.updateDocument(uid, id, input);
      if (!updated) {
        throw new NotFoundError(`Document ${id} not found`);
      }

      const response = DocumentResponseSchema.parse({ document: updated });
      res.status(200).json(response);
    } catch (err: unknown) {
      next(err);
    }
  });

  router.delete('/vault/documents/:id', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const uid = getAuthenticatedUid(req, res);
      if (!uid) {
        return;
      }

      const id = DocumentIdSchema.parse(req.params.id);
      const deleted = await deps.vaultDocumentStore.deleteDocument(uid, id);
      if (!deleted) {
        throw new NotFoundError(`Document ${id} not found`);
      }

      res.status(200).json({ deleted: true, id });
    } catch (err: unknown) {
      next(err);
    }
  });

  if (!deps.disableBlobRoutes) {
    router.put(
      '/vault/documents/:id/blob',
      express.raw({ type: 'application/octet-stream', limit: LOCAL_BLOB_MAX_BYTES }),
      async (req: Request, res: Response, next: NextFunction) => {
        try {
          const uid = getAuthenticatedUid(req, res);
          if (!uid) {
            return;
          }

          const id = DocumentIdSchema.parse(req.params.id);
          const existing = await deps.vaultDocumentStore.getDocument(uid, id);
          if (!existing) {
            throw new NotFoundError(`Document ${id} not found`);
          }

          if (!Buffer.isBuffer(req.body) || req.body.byteLength === 0) {
            res.status(400).json({
              error: 'Validation failed',
              issues: [
                {
                  path: 'body',
                  message: 'Binary application/octet-stream payload must not be empty',
                  code: 'custom',
                },
              ],
            });
            return;
          }

          await deps.vaultDocumentStore.putBlob(uid, id, new Uint8Array(req.body));
          res.status(200).json({ id, sizeBytes: req.body.byteLength });
        } catch (err: unknown) {
          next(err);
        }
      },
    );

    router.get(
      '/vault/documents/:id/blob',
      async (req: Request, res: Response, next: NextFunction) => {
        try {
          const uid = getAuthenticatedUid(req, res);
          if (!uid) {
            return;
          }

          const id = DocumentIdSchema.parse(req.params.id);
          const existing = await deps.vaultDocumentStore.getDocument(uid, id);
          if (!existing) {
            throw new NotFoundError(`Document ${id} not found`);
          }

          const blob = await deps.vaultDocumentStore.getBlob(uid, id);
          if (!blob) {
            throw new NotFoundError(`Blob for document ${id} not found`);
          }

          res.setHeader('Content-Type', 'application/octet-stream');
          res.status(200).send(Buffer.from(blob));
        } catch (err: unknown) {
          next(err);
        }
      },
    );

    router.delete(
      '/vault/documents/:id/blob',
      async (req: Request, res: Response, next: NextFunction) => {
        try {
          const uid = getAuthenticatedUid(req, res);
          if (!uid) {
            return;
          }

          const id = DocumentIdSchema.parse(req.params.id);
          await deps.vaultDocumentStore.deleteBlob(uid, id);
          res.status(200).json({ deleted: true, id });
        } catch (err: unknown) {
          next(err);
        }
      },
    );
  }

  return router;
}
