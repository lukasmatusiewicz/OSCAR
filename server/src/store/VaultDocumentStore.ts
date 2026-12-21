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

export type { IVaultDocumentRepository } from './IVaultDocumentRepository.js';

function assertValidUid(uid: string): string {
  const trimmed = uid.trim();
  if (trimmed.length === 0 || trimmed.includes('/')) {
    throw new Error('Invalid user UID for vault document store');
  }
  return trimmed;
}

/**
 * In-memory fallback repository for zero-knowledge EncryptedDocumentEntity metadata
 * and encrypted binary PDF blobs, scoped strictly by user UID.
 */
export class VaultDocumentStore implements IVaultDocumentRepository {
  private readonly documentsByUid: Map<string, Map<string, EncryptedDocumentEntity>> = new Map();
  private readonly blobsByUid: Map<string, Map<string, Uint8Array>> = new Map();

  private getUserDocuments(uid: string): Map<string, EncryptedDocumentEntity> {
    const validUid = assertValidUid(uid);
    let userDocs = this.documentsByUid.get(validUid);
    if (!userDocs) {
      userDocs = new Map<string, EncryptedDocumentEntity>();
      this.documentsByUid.set(validUid, userDocs);
    }
    return userDocs;
  }

  private getUserBlobs(uid: string): Map<string, Uint8Array> {
    const validUid = assertValidUid(uid);
    let userBlobs = this.blobsByUid.get(validUid);
    if (!userBlobs) {
      userBlobs = new Map<string, Uint8Array>();
      this.blobsByUid.set(validUid, userBlobs);
    }
    return userBlobs;
  }

  public async listDocuments(uid: string): Promise<EncryptedDocumentEntity[]> {
    const validUid = assertValidUid(uid);
    const userDocs = this.documentsByUid.get(validUid);
    if (!userDocs) {
      return [];
    }
    return Array.from(userDocs.values())
      .map((doc) => structuredClone(doc))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  public async getDocument(uid: string, id: string): Promise<EncryptedDocumentEntity | null> {
    const validUid = assertValidUid(uid);
    const validId = DocumentIdSchema.parse(id);
    const existing = this.documentsByUid.get(validUid)?.get(validId);
    return existing ? structuredClone(existing) : null;
  }

  public async createDocument(
    uid: string,
    input: CreateDocumentRequest,
  ): Promise<EncryptedDocumentEntity> {
    const userDocs = this.getUserDocuments(uid);
    const validated = CreateDocumentRequestSchema.parse(input);
    const id = validated.id ?? generateEntityId(DOCUMENT_ID_PREFIX);
    const now = new Date().toISOString();

    const entity = EncryptedDocumentEntitySchema.parse({
      id,
      encryptedMetadata: validated.encryptedMetadata,
      createdAt: now,
      updatedAt: now,
    });

    userDocs.set(id, structuredClone(entity));
    return structuredClone(entity);
  }

  public async updateDocument(
    uid: string,
    id: string,
    input: UpdateDocumentRequest,
  ): Promise<EncryptedDocumentEntity | null> {
    const validUid = assertValidUid(uid);
    const validId = DocumentIdSchema.parse(id);
    const validated = UpdateDocumentRequestSchema.parse(input);

    const userDocs = this.documentsByUid.get(validUid);
    const existing = userDocs?.get(validId);
    if (!userDocs || !existing) {
      return null;
    }

    const updated = EncryptedDocumentEntitySchema.parse({
      ...existing,
      encryptedMetadata: validated.encryptedMetadata,
      updatedAt: new Date().toISOString(),
    });

    userDocs.set(validId, structuredClone(updated));
    return structuredClone(updated);
  }

  public async deleteDocument(uid: string, id: string): Promise<boolean> {
    const validUid = assertValidUid(uid);
    const validId = DocumentIdSchema.parse(id);

    const userDocs = this.documentsByUid.get(validUid);
    if (!userDocs) {
      return false;
    }

    const deleted = userDocs.delete(validId);
    if (deleted) {
      this.blobsByUid.get(validUid)?.delete(validId);
    }
    return deleted;
  }

  public async putBlob(uid: string, id: string, bytes: Uint8Array): Promise<void> {
    const validId = DocumentIdSchema.parse(id);
    const userBlobs = this.getUserBlobs(uid);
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
  }

  public clear(): void {
    this.documentsByUid.clear();
    this.blobsByUid.clear();
  }
}

export const vaultDocumentStore = new VaultDocumentStore();
