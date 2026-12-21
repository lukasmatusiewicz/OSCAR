import type {
  CreateDocumentRequest,
  EncryptedDocumentEntity,
  UpdateDocumentRequest,
} from '@oscar/shared';

/**
 * Repository contract for zero-knowledge encrypted document metadata and local fallback blobs,
 * scoped strictly by user UID.
 */
export interface IVaultDocumentRepository {
  /**
   * Lists all encrypted document metadata records belonging to the given user UID.
   */
  listDocuments(uid: string): Promise<EncryptedDocumentEntity[]>;

  /**
   * Retrieves a single encrypted document metadata record by ID for the given user UID.
   */
  getDocument(uid: string, id: string): Promise<EncryptedDocumentEntity | null>;

  /**
   * Creates and persists a new encrypted document metadata record for the given user UID.
   */
  createDocument(uid: string, input: CreateDocumentRequest): Promise<EncryptedDocumentEntity>;

  /**
   * Updates the encrypted metadata payload for an existing document owned by the given user UID.
   */
  updateDocument(
    uid: string,
    id: string,
    input: UpdateDocumentRequest,
  ): Promise<EncryptedDocumentEntity | null>;

  /**
   * Deletes an encrypted document metadata record (and any locally stored blob) for the given user UID.
   */
  deleteDocument(uid: string, id: string): Promise<boolean>;

  /**
   * Stores an encrypted binary blob for the given user UID and document ID.
   */
  putBlob(uid: string, id: string, bytes: Uint8Array): Promise<void>;

  /**
   * Retrieves an encrypted binary blob for the given user UID and document ID, or null if absent.
   */
  getBlob(uid: string, id: string): Promise<Uint8Array | null>;

  /**
   * Deletes an encrypted binary blob for the given user UID and document ID.
   */
  deleteBlob(uid: string, id: string): Promise<void>;

  /**
   * Removes all persisted documents and blobs (used for test teardown).
   */
  clear?(): Promise<void> | void;
}
