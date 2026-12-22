import { getApps, initializeApp, type App } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { getStorage, type Storage } from 'firebase-admin/storage';
import {
  CreateDocumentRequestSchema,
  DOCUMENT_ID_PREFIX,
  DocumentIdSchema,
  EncryptedDocumentEntitySchema,
  UpdateDocumentRequestSchema,
  generateEntityId,
  type CreateDocumentRequest,
  type EncryptedDocumentEntity,
  type UpdateDocumentRequest,
} from '@oscar/shared';
import type { IVaultDocumentRepository } from './IVaultDocumentRepository.js';
import { logger } from '../utils/logger.js';

export interface FirestoreVaultDocumentStoreOptions {
  firestore?: Firestore;
  projectId?: string;
  bucketName?: string;
  storage?: Pick<Storage, 'bucket'>;
}

function isStorageNotFoundError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) {
    return false;
  }
  const code = (err as { code?: unknown }).code;
  return code === 404 || code === '404' || code === 'storage/object-not-found';
}

function assertValidUid(uid: string): string {
  const trimmed = uid.trim();
  if (trimmed.length === 0 || trimmed.includes('/')) {
    throw new Error('Invalid user UID for vault document path');
  }
  return trimmed;
}

function getDocumentsCollectionPath(uid: string): string {
  return `users/${assertValidUid(uid)}/vault_documents`;
}

function getDocumentDocPath(uid: string, id: string): string {
  const validId = DocumentIdSchema.parse(id);
  return `${getDocumentsCollectionPath(uid)}/${validId}`;
}

function resolveApp(projectId?: string): App {
  const apps = getApps();
  if (apps.length > 0) {
    return apps[0] as App;
  }
  const resolvedProjectId = projectId ?? process.env.FIREBASE_PROJECT_ID?.trim();
  return resolvedProjectId ? initializeApp({ projectId: resolvedProjectId }) : initializeApp();
}

function resolveFirestore(options?: FirestoreVaultDocumentStoreOptions): Firestore {
  if (options?.firestore) {
    return options.firestore;
  }
  return getFirestore(resolveApp(options?.projectId));
}

/**
 * Firestore persistence implementation of IVaultDocumentRepository.
 * Reads and writes encrypted document metadata at `users/{uid}/vault_documents/{docId}`
 * and maintains an in-memory UID-scoped binary fallback map for local/dev/E2E blob routes.
 */
export class FirestoreVaultDocumentStore implements IVaultDocumentRepository {
  private readonly db: Firestore;
  private readonly bucketNameOption?: string;
  private readonly storageOption?: Pick<Storage, 'bucket'>;
  private readonly blobsByUid: Map<string, Map<string, Uint8Array>> = new Map();

  constructor(options?: FirestoreVaultDocumentStoreOptions) {
    this.db = resolveFirestore(options);
    this.bucketNameOption = options?.bucketName;
    this.storageOption = options?.storage;
  }

  /**
   * Probes Firestore connectivity before the HTTP server accepts traffic.
   * Catches raw SDK/auth errors and rethrows a clean error without leaking secrets.
   */
  public async verifyConnection(): Promise<void> {
    try {
      await this.db.listCollections();
      logger.info('Firestore', 'FirestoreVaultDocumentStore connection verified successfully');
    } catch (err: unknown) {
      const errorName = err instanceof Error ? err.name : 'UnknownError';
      logger.error('Firestore', 'FirestoreVaultDocumentStore connectivity probe failed', {
        name: errorName,
      });
      throw new Error(
        'FirestoreVaultDocumentStore connection verification failed: verify FIREBASE_PROJECT_ID or GOOGLE_CLOUD_PROJECT configuration.',
      );
    }
  }

  public async listDocuments(uid: string): Promise<EncryptedDocumentEntity[]> {
    const snapshot = await this.db.collection(getDocumentsCollectionPath(uid)).get();
    return snapshot.docs
      .map((doc) => EncryptedDocumentEntitySchema.parse(doc.data()))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  public async getDocument(uid: string, id: string): Promise<EncryptedDocumentEntity | null> {
    const doc = await this.db.doc(getDocumentDocPath(uid, id)).get();
    if (!doc.exists) {
      return null;
    }
    return EncryptedDocumentEntitySchema.parse(doc.data());
  }

  public async createDocument(
    uid: string,
    input: CreateDocumentRequest,
  ): Promise<EncryptedDocumentEntity> {
    const validated = CreateDocumentRequestSchema.parse(input);
    const id = validated.id ?? generateEntityId(DOCUMENT_ID_PREFIX);
    const now = new Date().toISOString();

    const entity = EncryptedDocumentEntitySchema.parse({
      id,
      encryptedMetadata: validated.encryptedMetadata,
      createdAt: now,
      updatedAt: now,
    });

    await this.db.doc(getDocumentDocPath(uid, id)).set(entity);
    return entity;
  }

  public async updateDocument(
    uid: string,
    id: string,
    input: UpdateDocumentRequest,
  ): Promise<EncryptedDocumentEntity | null> {
    const docRef = this.db.doc(getDocumentDocPath(uid, id));
    const existingDoc = await docRef.get();
    if (!existingDoc.exists) {
      return null;
    }

    const existing = EncryptedDocumentEntitySchema.parse(existingDoc.data());
    const validated = UpdateDocumentRequestSchema.parse(input);

    const updated = EncryptedDocumentEntitySchema.parse({
      ...existing,
      encryptedMetadata: validated.encryptedMetadata,
      updatedAt: new Date().toISOString(),
    });

    await docRef.set(updated);
    return updated;
  }

  public async deleteDocument(uid: string, id: string): Promise<boolean> {
    const docRef = this.db.doc(getDocumentDocPath(uid, id));
    const existingDoc = await docRef.get();
    if (!existingDoc.exists) {
      return false;
    }

    await docRef.delete();
    await this.deleteBlob(uid, id);
    return true;
  }

  public async putBlob(uid: string, id: string, bytes: Uint8Array): Promise<void> {
    const validUid = assertValidUid(uid);
    const validId = DocumentIdSchema.parse(id);
    let userBlobs = this.blobsByUid.get(validUid);
    if (!userBlobs) {
      userBlobs = new Map<string, Uint8Array>();
      this.blobsByUid.set(validUid, userBlobs);
    }
    userBlobs.set(validId, new Uint8Array(bytes));
  }

  public async getBlob(uid: string, id: string): Promise<Uint8Array | null> {
    const validUid = assertValidUid(uid);
    const validId = DocumentIdSchema.parse(id);
    const existing = this.blobsByUid.get(validUid)?.get(validId);
    return existing ? new Uint8Array(existing) : null;
  }

  public async deleteBlob(uid: string, id: string): Promise<void> {
    const validUid = assertValidUid(uid);
    const validId = DocumentIdSchema.parse(id);
    this.blobsByUid.get(validUid)?.delete(validId);

    const bucketName =
      this.bucketNameOption?.trim() ||
      process.env.FIREBASE_STORAGE_BUCKET?.trim() ||
      process.env.VITE_FIREBASE_STORAGE_BUCKET?.trim();

    if (!bucketName) {
      return;
    }

    const blobPath = `users/${validUid}/vault/blobs/${validId}.enc`;
    try {
      const storage = this.storageOption ?? getStorage(resolveApp());
      await storage.bucket(bucketName).file(blobPath).delete({ ignoreNotFound: true });
    } catch (err: unknown) {
      if (isStorageNotFoundError(err)) {
        return;
      }
      const errorName = err instanceof Error ? err.name : 'UnknownError';
      logger.error('Firestore', `Failed to delete encrypted blob ${blobPath} from Cloud Storage`, {
        name: errorName,
        bucketName,
      });
      throw err;
    }
  }

  public clear(): void {
    this.blobsByUid.clear();
  }
}
