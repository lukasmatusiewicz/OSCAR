import { describe, it, expect } from 'vitest';
import {
  validateContract,
  MemoInputSchema,
  TaskEntitySchema,
  CreateTaskInputSchema,
  UpdateTaskInputSchema,
  FirestoreTimestampSchema,
  HealthResponseSchema,
  EntityIdSchema,
  TASK_ID_PREFIX,
  MEMO_ID_PREFIX,
  MANUAL_MEMO_ID_PREFIX,
  AUDIT_ID_PREFIX,
  ENTITY_ID_RANDOM_LENGTH,
  generateEntityId,
  PIITypeSchema,
  PIITokenMapSchema,
  MemoPIIStatsSchema,
  TRUST_DEVICE_DEFAULT_TTL_DAYS,
  PBKDF2_MIN_ITERATIONS,
  WebAuthnPrfKeySlotSchema,
  Pbkdf2RecoveryKeySlotSchema,
  VaultKeySlotSchema,
  VaultKeyBundleSchema,
  VaultKeyBundleResponseSchema,
  DOCUMENT_ID_PREFIX,
  MAX_DOCUMENT_BLOB_BYTES,
  LOCAL_BLOB_MAX_BYTES,
  SUPPORTED_VAULT_MIME_TYPES,
  SupportedVaultMimeTypeSchema,
  DocumentIdSchema,
  DocumentMetadataPayloadSchema,
  EncryptedDocumentEntitySchema,
  CreateDocumentRequestSchema,
  UpdateDocumentRequestSchema,
  DocumentListResponseSchema,
  DocumentResponseSchema,
  DocumentChunkSchema,
  DocumentIndexSchema,
  ChunkSearchResultSchema,
  RAG_MAX_CHUNK_TEXT_LENGTH,
  RAG_MAX_QUESTION_LENGTH,
  RAG_MAX_CHUNKS,
  VISION_MAX_IMAGE_BYTES,
  RagChunkInputSchema,
  RagAskRequestSchema,
  RagCitationSchema,
  RagAskResponseSchema,
  VisionPageRequestSchema,
  VisionPageResponseSchema,
  EMBED_MAX_TEXTS_PER_BATCH,
  EMBED_MAX_TEXT_LENGTH,
  EmbedModeSchema,
  EmbedRequestSchema,
  EmbedResponseSchema,
} from '@oscar/shared';

describe('Shared Domain Contracts Suite', () => {
  const validId = 'task_001_valid_entity_id_1234';
  const validMemoId = 'memo_001_valid_entity_id_1234';
  const validUserId = 'usr_001_valid_entity_id_12345';

  describe('validateContract', () => {
    it('returns success with parsed data for valid MemoInput', () => {
      const result = validateContract(MemoInputSchema, {
        content: 'Prepare quarterly financial summary',
        title: 'Q4 Summary',
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.content).toBe('Prepare quarterly financial summary');
        expect(result.data.title).toBe('Q4 Summary');
      }
    });

    it('returns structured ZodError on validation failure', () => {
      const result = validateContract(MemoInputSchema, { content: '' });
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.errors.issues.length).toBeGreaterThan(0);
      }
    });
  });

  describe('TaskEntitySchema', () => {
    it('validates complete encrypted task entities and rejects plaintext leakage in IDs', () => {
      const validEntity = {
        id: validId,
        memoId: validMemoId,
        userId: validUserId,
        encryptedPayload: {
          ciphertext: 'base64Ciphertext==',
          iv: 'base64Iv==',
          authTag: 'base64AuthTag==',
          keyId: 'v1',
        },
        category: 'WORK',
        priority: 'HIGH',
        status: 'DRAFT',
        scheduledDate: '2026-11-15',
        tags: ['operations'],
        provenance: 'GEMINI_FLASH',
        modelVersion: 'gemini-2.5-flash-001',
        createdAt: '2026-11-15T12:00:00.000Z',
        updatedAt: new Date('2026-11-15T12:00:00.000Z'),
      };

      const parsed = TaskEntitySchema.safeParse(validEntity);
      expect(parsed.success).toBe(true);

      const invalidId = TaskEntitySchema.safeParse({ ...validEntity, id: 'short' });
      expect(invalidId.success).toBe(false);
    });
  });

  describe('FirestoreTimestampSchema', () => {
    it('normalizes ISO strings, Date instances, and Firestore {seconds, nanoseconds} objects', () => {
      const fromIso = FirestoreTimestampSchema.parse('2026-11-15T12:00:00.000Z');
      expect(fromIso).toBe('2026-11-15T12:00:00.000Z');

      const fromDate = FirestoreTimestampSchema.parse(new Date('2026-11-15T12:00:00.000Z'));
      expect(fromDate).toBe('2026-11-15T12:00:00.000Z');

      const fromFirestore = FirestoreTimestampSchema.parse({ seconds: 1700000000, nanoseconds: 0 });
      expect(fromFirestore).toBe(new Date(1700000000 * 1000).toISOString());
    });
  });

  describe('API Input & Health Contracts', () => {
    it('applies defaults on CreateTaskInputSchema and validates partial UpdateTaskInputSchema', () => {
      const created = CreateTaskInputSchema.parse({ title: 'Review security audit' });
      expect(created.category).toBe('OTHER');
      expect(created.priority).toBe('MEDIUM');
      expect(created.status).toBe('DRAFT');
      expect(created.scheduledDate).toBeNull();
      expect(created.tags).toEqual([]);

      const updated = UpdateTaskInputSchema.parse({ status: 'COMPLETED' });
      expect(updated.status).toBe('COMPLETED');
    });

    it('validates HealthResponseSchema', () => {
      expect(
        HealthResponseSchema.safeParse({ status: 'ok', timestamp: '2026-11-15T12:00:00.000Z' })
          .success,
      ).toBe(true);
      expect(
        HealthResponseSchema.safeParse({ status: 'error', timestamp: '2026-11-15T12:00:00.000Z' })
          .success,
      ).toBe(false);
    });
  });

  describe('generateEntityId', () => {
    it('generates EntityIdSchema-compliant IDs with deterministic lengths for all prefixes', () => {
      const cases = [
        { prefix: TASK_ID_PREFIX, expectedLength: 25 },
        { prefix: MEMO_ID_PREFIX, expectedLength: 25 },
        { prefix: MANUAL_MEMO_ID_PREFIX, expectedLength: 32 },
        { prefix: AUDIT_ID_PREFIX, expectedLength: 26 },
      ];

      for (const { prefix, expectedLength } of cases) {
        const id = generateEntityId(prefix);
        expect(id.startsWith(prefix)).toBe(true);
        expect(id.length).toBe(prefix.length + ENTITY_ID_RANDOM_LENGTH);
        expect(id.length).toBe(expectedLength);
        expect(EntityIdSchema.parse(id)).toBe(id);
      }
    });
  });

  describe('PIITypeSchema (10 Categories)', () => {
    it('accepts all 10 PII categories including CUSTOMER_ID and rejects unknown categories', () => {
      const expectedTypes = [
        'SECRET_KEY',
        'IBAN',
        'EMAIL',
        'PHONE',
        'AMOUNT_MONEY',
        'PERSON',
        'ADDRESS',
        'HEALTH_DATA',
        'NATIONAL_ID',
        'CUSTOMER_ID',
      ];
      expect(PIITypeSchema.options).toEqual(expectedTypes);

      for (const piiType of expectedTypes) {
        expect(PIITypeSchema.safeParse(piiType).success).toBe(true);
        expect(
          PIITokenMapSchema.safeParse({
            token: `[${piiType}_1]`,
            type: piiType,
            originalValue: 'synthetic-value',
            startIndex: 0,
            endIndex: 15,
          }).success,
        ).toBe(true);
      }

      expect(PIITypeSchema.safeParse('UNKNOWN_PII').success).toBe(false);
      expect(
        MemoPIIStatsSchema.safeParse({
          detectedEntityCount: 1,
          maskedTokens: [{ token: '[CUSTOMER_ID_1]', type: 'CUSTOMER_ID' }],
          riskLevel: 'MEDIUM',
        }).success,
      ).toBe(true);
    });
  });

  describe('Vault Key Bundle & Recovery Contracts (v1.5b)', () => {
    const validWebAuthnSlot = {
      id: 'slot_webauthn_01',
      type: 'webauthn-prf' as const,
      label: '  Primary Passkey  ',
      credentialId: 'Y3JlZGVudGlhbC1pZC0x',
      prfSalt: 'cHJmLXNhbHQtMDE=',
      wrappedDek: 'd3JhcHBlZC1kZWstMDE=',
      iv: 'aXYtOTYtYml0LTAx',
      createdAt: '2026-12-17T07:40:00.000Z',
    };

    const validPbkdf2Slot = {
      id: 'slot_recovery_01',
      type: 'pbkdf2-recovery' as const,
      label: 'Recovery Passphrase',
      salt: 'c2FsdC1wYmtkZjItMDE=',
      iterations: PBKDF2_MIN_ITERATIONS,
      wrappedDek: 'd3JhcHBlZC1kZWstMDI=',
      iv: 'aXYtOTYtYml0LTAy',
      createdAt: '2026-12-17T07:41:00.000Z',
    };

    it('exports expected security and TTL constants', () => {
      expect(TRUST_DEVICE_DEFAULT_TTL_DAYS).toBe(30);
      expect(PBKDF2_MIN_ITERATIONS).toBe(600_000);
    });

    it('validates WebAuthnPrfKeySlotSchema and trims label whitespace', () => {
      const parsed = WebAuthnPrfKeySlotSchema.parse(validWebAuthnSlot);
      expect(parsed.label).toBe('Primary Passkey');
      expect(parsed.transports).toBeUndefined();

      const withTransports = WebAuthnPrfKeySlotSchema.parse({
        ...validWebAuthnSlot,
        transports: ['usb', 'nfc', 'ble'],
      });
      expect(withTransports.transports).toEqual(['usb', 'nfc', 'ble']);

      expect(
        WebAuthnPrfKeySlotSchema.safeParse({
          ...validWebAuthnSlot,
          transports: ['invalid-transport'],
        }).success,
      ).toBe(false);

      expect(
        WebAuthnPrfKeySlotSchema.safeParse({
          ...validWebAuthnSlot,
          label: '   ',
        }).success,
      ).toBe(false);

      expect(
        WebAuthnPrfKeySlotSchema.safeParse({
          ...validWebAuthnSlot,
          createdAt: 'not-a-datetime',
        }).success,
      ).toBe(false);
    });

    it('validates Pbkdf2RecoveryKeySlotSchema and enforces PBKDF2_MIN_ITERATIONS', () => {
      expect(Pbkdf2RecoveryKeySlotSchema.safeParse(validPbkdf2Slot).success).toBe(true);
      expect(
        Pbkdf2RecoveryKeySlotSchema.safeParse({
          ...validPbkdf2Slot,
          iterations: 750_000,
        }).success,
      ).toBe(true);

      expect(
        Pbkdf2RecoveryKeySlotSchema.safeParse({
          ...validPbkdf2Slot,
          iterations: PBKDF2_MIN_ITERATIONS - 1,
        }).success,
      ).toBe(false);

      expect(
        Pbkdf2RecoveryKeySlotSchema.safeParse({
          ...validPbkdf2Slot,
          iterations: 600_000.5,
        }).success,
      ).toBe(false);

      expect(
        Pbkdf2RecoveryKeySlotSchema.safeParse({
          ...validPbkdf2Slot,
          iterations: 10_000_000,
        }).success,
      ).toBe(true);

      expect(
        Pbkdf2RecoveryKeySlotSchema.safeParse({
          ...validPbkdf2Slot,
          iterations: 10_000_001,
        }).success,
      ).toBe(false);
    });

    it('validates VaultKeySlotSchema discriminated union and rejects unknown slot types', () => {
      expect(VaultKeySlotSchema.safeParse(validWebAuthnSlot).success).toBe(true);
      expect(VaultKeySlotSchema.safeParse(validPbkdf2Slot).success).toBe(true);
      expect(
        VaultKeySlotSchema.safeParse({
          ...validWebAuthnSlot,
          type: 'unknown-slot',
        }).success,
      ).toBe(false);
    });

    it('validates VaultKeyBundleSchema with mixed slots and rejects empty slots array', () => {
      const validBundle = {
        version: 1 as const,
        slots: [validWebAuthnSlot, validPbkdf2Slot],
        updatedAt: '2026-12-17T07:42:00.000Z',
      };

      const parsed = VaultKeyBundleSchema.parse(validBundle);
      expect(parsed.slots).toHaveLength(2);
      expect(parsed.slots[0]?.label).toBe('Primary Passkey');

      expect(
        VaultKeyBundleSchema.safeParse({
          ...validBundle,
          slots: [],
        }).success,
      ).toBe(false);

      expect(
        VaultKeyBundleSchema.safeParse({
          ...validBundle,
          version: 2,
        }).success,
      ).toBe(false);
    });

    it('validates VaultKeyBundleResponseSchema for both null and populated bundle', () => {
      expect(VaultKeyBundleResponseSchema.safeParse({ bundle: null }).success).toBe(true);
      expect(
        VaultKeyBundleResponseSchema.safeParse({
          bundle: {
            version: 1,
            slots: [validPbkdf2Slot],
            updatedAt: '2026-12-17T07:42:00.000Z',
          },
        }).success,
      ).toBe(true);
      expect(VaultKeyBundleResponseSchema.safeParse({}).success).toBe(false);
    });
  });

  describe('Encrypted Document Vault Contracts (v1.5c)', () => {
    const validDocId = 'doc_001_valid_entity_id_1234';
    const validEncryptedMetadata = {
      ciphertext: 'base64DocumentCiphertext==',
      iv: 'base64DocumentIv==',
      authTag: 'base64DocumentTag==',
      keyId: 'v1',
    };
    const validDocumentEntity = {
      id: validDocId,
      encryptedMetadata: validEncryptedMetadata,
      createdAt: '2026-12-21T10:00:00.000Z',
      updatedAt: '2026-12-21T10:05:00.000Z',
    };

    it('exports expected document constants', () => {
      expect(DOCUMENT_ID_PREFIX).toBe('doc_');
      expect(MAX_DOCUMENT_BLOB_BYTES).toBe(200 * 1024 * 1024);
      expect(LOCAL_BLOB_MAX_BYTES).toBe(32 * 1024 * 1024);
    });

    it('exports and validates SUPPORTED_VAULT_MIME_TYPES and SupportedVaultMimeTypeSchema', () => {
      expect(SUPPORTED_VAULT_MIME_TYPES).toEqual(['application/pdf', 'application/epub+zip']);
      expect(SupportedVaultMimeTypeSchema.options).toEqual([
        'application/pdf',
        'application/epub+zip',
      ]);

      for (const mimeType of SUPPORTED_VAULT_MIME_TYPES) {
        expect(SupportedVaultMimeTypeSchema.safeParse(mimeType).success).toBe(true);
      }

      expect(SupportedVaultMimeTypeSchema.safeParse('text/plain').success).toBe(false);
      expect(SupportedVaultMimeTypeSchema.safeParse('image/png').success).toBe(false);
      expect(SupportedVaultMimeTypeSchema.safeParse('application/json').success).toBe(false);
      expect(SupportedVaultMimeTypeSchema.safeParse('').success).toBe(false);
    });

    it('validates DocumentIdSchema and compatibility with EntityIdSchema', () => {
      const generatedId = generateEntityId(DOCUMENT_ID_PREFIX);
      expect(DocumentIdSchema.parse(generatedId)).toBe(generatedId);
      expect(EntityIdSchema.parse(generatedId)).toBe(generatedId);
      expect(DocumentIdSchema.safeParse(validDocId).success).toBe(true);

      expect(DocumentIdSchema.safeParse('task_001_valid_entity_id_1234').success).toBe(false);
      expect(DocumentIdSchema.safeParse('doc_short').success).toBe(false);
      expect(DocumentIdSchema.safeParse(`doc_${'a'.repeat(33)}`).success).toBe(false);
      expect(DocumentIdSchema.safeParse('doc_invalid!chars_123456').success).toBe(false);
    });

    it('validates DocumentMetadataPayloadSchema with defaults, trimming, and bounds', () => {
      const minimal = DocumentMetadataPayloadSchema.parse({
        title: '  Lab Results 2026  ',
        fileName: '  lab-results.pdf  ',
        mimeType: 'application/pdf',
        sizeBytes: 4096,
        storagePath: 'opfs://vault/doc_001.enc',
        createdAt: '2026-12-21T10:00:00.000Z',
        updatedAt: '2026-12-21T10:00:00.000Z',
      });

      expect(minimal.title).toBe('Lab Results 2026');
      expect(minimal.fileName).toBe('lab-results.pdf');
      expect(minimal.collection).toBe('General');
      expect(minimal.tags).toEqual([]);

      expect(
        DocumentMetadataPayloadSchema.safeParse({
          ...minimal,
          title: '   ',
        }).success,
      ).toBe(false);

      expect(
        DocumentMetadataPayloadSchema.safeParse({
          ...minimal,
          sizeBytes: 0,
        }).success,
      ).toBe(false);

      expect(
        DocumentMetadataPayloadSchema.safeParse({
          ...minimal,
          sizeBytes: 12.5,
        }).success,
      ).toBe(false);

      expect(
        DocumentMetadataPayloadSchema.safeParse({
          ...minimal,
          tags: Array.from({ length: 21 }, (_, idx) => `tag-${idx}`),
        }).success,
      ).toBe(false);

      expect(
        DocumentMetadataPayloadSchema.safeParse({
          ...minimal,
          createdAt: 'invalid-date',
        }).success,
      ).toBe(false);
    });

    it('validates EncryptedDocumentEntitySchema', () => {
      expect(EncryptedDocumentEntitySchema.safeParse(validDocumentEntity).success).toBe(true);
      expect(
        EncryptedDocumentEntitySchema.safeParse({
          ...validDocumentEntity,
          id: 'memo_001_valid_entity_id_1234',
        }).success,
      ).toBe(false);
      expect(
        EncryptedDocumentEntitySchema.safeParse({
          ...validDocumentEntity,
          updatedAt: 'not-iso',
        }).success,
      ).toBe(false);
    });

    it('validates CreateDocumentRequestSchema with and without optional id', () => {
      expect(
        CreateDocumentRequestSchema.safeParse({
          encryptedMetadata: validEncryptedMetadata,
        }).success,
      ).toBe(true);

      expect(
        CreateDocumentRequestSchema.safeParse({
          id: validDocId,
          encryptedMetadata: validEncryptedMetadata,
        }).success,
      ).toBe(true);

      expect(
        CreateDocumentRequestSchema.safeParse({
          id: 'bad_id',
          encryptedMetadata: validEncryptedMetadata,
        }).success,
      ).toBe(false);
    });

    it('validates UpdateDocumentRequestSchema', () => {
      expect(
        UpdateDocumentRequestSchema.safeParse({
          encryptedMetadata: validEncryptedMetadata,
        }).success,
      ).toBe(true);

      expect(
        UpdateDocumentRequestSchema.safeParse({
          encryptedMetadata: { ...validEncryptedMetadata, ciphertext: '' },
        }).success,
      ).toBe(false);
    });

    it('validates DocumentListResponseSchema and DocumentResponseSchema', () => {
      expect(DocumentListResponseSchema.safeParse({ documents: [] }).success).toBe(true);
      expect(
        DocumentListResponseSchema.safeParse({ documents: [validDocumentEntity] }).success,
      ).toBe(true);
      expect(DocumentListResponseSchema.safeParse({ documents: [{ id: 'bad' }] }).success).toBe(
        false,
      );

      expect(DocumentResponseSchema.safeParse({ document: validDocumentEntity }).success).toBe(
        true,
      );
      expect(DocumentResponseSchema.safeParse({}).success).toBe(false);
    });
  });

  describe('Local Encrypted Document Search Contracts (v2.0 Step A1)', () => {
    const validDocId = 'doc_001_valid_entity_id_1234';
    const validChunk = {
      id: 'chunk_0001',
      docId: validDocId,
      documentTitle: '  Zero Knowledge Handbook  ',
      chapterTitle: '  Chapter 1: Encryption  ',
      pageNumber: 3,
      paragraphIndex: 0,
      text: 'AES-256-GCM provides authenticated encryption for document chunks.',
      hasImages: false,
    };

    it('validates DocumentChunkSchema happy path, trimming, optional fields, and boundary rejections', () => {
      const parsed = DocumentChunkSchema.parse(validChunk);
      expect(parsed.documentTitle).toBe('Zero Knowledge Handbook');
      expect(parsed.chapterTitle).toBe('Chapter 1: Encryption');
      expect(parsed.hasImages).toBe(false);

      const minimal = DocumentChunkSchema.parse({
        id: 'c1',
        docId: validDocId,
        documentTitle: 'Minimal',
        paragraphIndex: 2,
        text: 'Content',
      });
      expect(minimal.chapterTitle).toBeUndefined();
      expect(minimal.pageNumber).toBeUndefined();
      expect(minimal.hasImages).toBeUndefined();

      expect(DocumentChunkSchema.safeParse({ ...validChunk, id: '' }).success).toBe(false);
      expect(DocumentChunkSchema.safeParse({ ...validChunk, id: 'x'.repeat(121) }).success).toBe(
        false,
      );
      expect(DocumentChunkSchema.safeParse({ ...validChunk, docId: 'bad_id' }).success).toBe(false);
      expect(DocumentChunkSchema.safeParse({ ...validChunk, documentTitle: '   ' }).success).toBe(
        false,
      );
      expect(DocumentChunkSchema.safeParse({ ...validChunk, pageNumber: 0 }).success).toBe(false);
      expect(DocumentChunkSchema.safeParse({ ...validChunk, pageNumber: 1.5 }).success).toBe(false);
      expect(DocumentChunkSchema.safeParse({ ...validChunk, paragraphIndex: -1 }).success).toBe(
        false,
      );
      expect(DocumentChunkSchema.safeParse({ ...validChunk, text: '' }).success).toBe(false);
      expect(
        DocumentChunkSchema.safeParse({ ...validChunk, text: 'a'.repeat(20_001) }).success,
      ).toBe(false);
    });

    it('validates DocumentIndexSchema happy path and boundary rejections', () => {
      const validIndex = {
        docId: validDocId,
        version: 1 as const,
        updatedAt: '2026-12-27T12:00:00.000Z',
        chunks: [validChunk],
      };

      expect(DocumentIndexSchema.safeParse(validIndex).success).toBe(true);
      expect(DocumentIndexSchema.safeParse({ ...validIndex, chunks: [] }).success).toBe(true);
      expect(DocumentIndexSchema.safeParse({ ...validIndex, version: 2 }).success).toBe(false);
      expect(
        DocumentIndexSchema.safeParse({ ...validIndex, updatedAt: 'not-a-datetime' }).success,
      ).toBe(false);
      expect(
        DocumentIndexSchema.safeParse({ ...validIndex, docId: 'task_1234567890123456' }).success,
      ).toBe(false);
    });

    it('validates ChunkSearchResultSchema happy path and boundary rejections', () => {
      const validResult = {
        chunk: validChunk,
        score: 4.25,
        snippet: 'AES-256-GCM provides authenticated encryption...',
        matchedTerms: ['aes', 'encryption'],
      };

      expect(ChunkSearchResultSchema.safeParse(validResult).success).toBe(true);
      expect(ChunkSearchResultSchema.safeParse({ ...validResult, score: 0 }).success).toBe(true);
      expect(ChunkSearchResultSchema.safeParse({ ...validResult, score: -0.1 }).success).toBe(
        false,
      );
      expect(ChunkSearchResultSchema.safeParse({ ...validResult, score: Infinity }).success).toBe(
        false,
      );
      expect(ChunkSearchResultSchema.safeParse({ ...validResult, score: Number.NaN }).success).toBe(
        false,
      );
      expect(ChunkSearchResultSchema.safeParse({ ...validResult, snippet: '' }).success).toBe(
        false,
      );
      expect(
        ChunkSearchResultSchema.safeParse({ ...validResult, snippet: 's'.repeat(601) }).success,
      ).toBe(false);
      expect(
        ChunkSearchResultSchema.safeParse({ ...validResult, matchedTerms: [''] }).success,
      ).toBe(false);
      expect(
        ChunkSearchResultSchema.safeParse({
          ...validResult,
          matchedTerms: ['t'.repeat(101)],
        }).success,
      ).toBe(false);
    });
  });

  describe('Strict Grounded RAG & Vision Contracts (v2.0 Step A2)', () => {
    const validRagChunk = {
      chunkId: 'doc_1234567890abcdef_p1_0',
      documentTitle: 'Security Architecture Spec',
      chapterTitle: 'Chapter 1: Encryption',
      pageNumber: 3,
      paragraphIndex: 0,
      text: 'AES-256-GCM provides authenticated encryption for all persisted payloads.',
    };

    const validCitation = {
      chunkId: validRagChunk.chunkId,
      documentTitle: validRagChunk.documentTitle,
      chapterTitle: validRagChunk.chapterTitle,
      pageNumber: validRagChunk.pageNumber,
      paragraphIndex: validRagChunk.paragraphIndex,
      quote: 'AES-256-GCM provides authenticated encryption',
    };

    it('exports expected RAG and Vision constants', () => {
      expect(RAG_MAX_CHUNK_TEXT_LENGTH).toBe(2_000);
      expect(RAG_MAX_QUESTION_LENGTH).toBe(500);
      expect(RAG_MAX_CHUNKS).toBe(6);
      expect(VISION_MAX_IMAGE_BYTES).toBe(2 * 1024 * 1024);
    });

    it('validates RagChunkInputSchema happy path and boundary rejections', () => {
      expect(RagChunkInputSchema.safeParse(validRagChunk).success).toBe(true);
      expect(
        RagChunkInputSchema.safeParse({
          chunkId: 'c1',
          documentTitle: 'Title',
          paragraphIndex: 0,
          text: 'x',
        }).success,
      ).toBe(true);

      expect(RagChunkInputSchema.safeParse({ ...validRagChunk, chunkId: '' }).success).toBe(false);
      expect(
        RagChunkInputSchema.safeParse({ ...validRagChunk, chunkId: 'c'.repeat(121) }).success,
      ).toBe(false);
      expect(
        RagChunkInputSchema.safeParse({ ...validRagChunk, documentTitle: '   ' }).success,
      ).toBe(false);
      expect(RagChunkInputSchema.safeParse({ ...validRagChunk, pageNumber: 0 }).success).toBe(
        false,
      );
      expect(RagChunkInputSchema.safeParse({ ...validRagChunk, paragraphIndex: -1 }).success).toBe(
        false,
      );
      expect(RagChunkInputSchema.safeParse({ ...validRagChunk, text: '' }).success).toBe(false);
      expect(
        RagChunkInputSchema.safeParse({
          ...validRagChunk,
          text: 'a'.repeat(RAG_MAX_CHUNK_TEXT_LENGTH + 1),
        }).success,
      ).toBe(false);
    });

    it('validates RagAskRequestSchema happy path and boundary rejections', () => {
      expect(
        RagAskRequestSchema.safeParse({
          question: 'What encryption algorithm is used?',
          chunks: [validRagChunk],
        }).success,
      ).toBe(true);

      expect(
        RagAskRequestSchema.safeParse({
          question: '   ',
          chunks: [validRagChunk],
        }).success,
      ).toBe(false);

      expect(
        RagAskRequestSchema.safeParse({
          question: 'q'.repeat(RAG_MAX_QUESTION_LENGTH + 1),
          chunks: [validRagChunk],
        }).success,
      ).toBe(false);

      expect(
        RagAskRequestSchema.safeParse({
          question: 'Valid question',
          chunks: [],
        }).success,
      ).toBe(false);

      expect(
        RagAskRequestSchema.safeParse({
          question: 'Valid question',
          chunks: Array.from({ length: RAG_MAX_CHUNKS + 1 }, (_, i) => ({
            ...validRagChunk,
            chunkId: `chunk_${i}`,
          })),
        }).success,
      ).toBe(false);
    });

    it('validates RagCitationSchema and RagAskResponseSchema', () => {
      expect(RagCitationSchema.safeParse(validCitation).success).toBe(true);
      expect(RagCitationSchema.safeParse({ ...validCitation, quote: '' }).success).toBe(false);
      expect(
        RagCitationSchema.safeParse({ ...validCitation, quote: 'q'.repeat(601) }).success,
      ).toBe(false);

      const validResponse = {
        answer: 'It uses AES-256-GCM.',
        grounded: true,
        refused: false,
        citations: [validCitation],
        modelId: 'gemini-2.5-flash',
        durationMs: 120,
        provenance: 'GEMINI_FLASH' as const,
      };
      expect(RagAskResponseSchema.safeParse(validResponse).success).toBe(true);
      expect(
        RagAskResponseSchema.safeParse({
          ...validResponse,
          provenance: 'DETERMINISTIC_FALLBACK',
        }).success,
      ).toBe(false);
      expect(
        RagAskResponseSchema.safeParse({
          ...validResponse,
          durationMs: -1,
        }).success,
      ).toBe(false);
    });

    it('validates VisionPageRequestSchema including strict base64, 2 MB decoded bound, and consentConfirmed: true', () => {
      const tinyPngBase64 = Buffer.from('fake-png-bytes').toString('base64');
      const validRequest = {
        documentTitle: 'Scanned Invoice',
        pageNumber: 2,
        imageBase64: tinyPngBase64,
        question: 'What is the total?',
        consentConfirmed: true as const,
      };

      const parsed = VisionPageRequestSchema.safeParse(validRequest);
      expect(parsed.success).toBe(true);
      if (parsed.success) {
        expect(parsed.data.imageMimeType).toBe('image/png');
      }

      // Consent must be strictly true
      expect(
        VisionPageRequestSchema.safeParse({ ...validRequest, consentConfirmed: false }).success,
      ).toBe(false);

      // JPEG accepted
      expect(
        VisionPageRequestSchema.safeParse({ ...validRequest, imageMimeType: 'image/jpeg' }).success,
      ).toBe(true);
      expect(
        VisionPageRequestSchema.safeParse({ ...validRequest, imageMimeType: 'image/webp' }).success,
      ).toBe(false);

      // Invalid base64 rejected
      expect(
        VisionPageRequestSchema.safeParse({ ...validRequest, imageBase64: 'not-valid-base64!' })
          .success,
      ).toBe(false);
      expect(
        VisionPageRequestSchema.safeParse({ ...validRequest, imageBase64: 'abc' }).success,
      ).toBe(false);
      expect(VisionPageRequestSchema.safeParse({ ...validRequest, imageBase64: '' }).success).toBe(
        false,
      );

      // Exactly 2 MB decoded accepted
      const exact2MbBase64 = Buffer.alloc(VISION_MAX_IMAGE_BYTES, 1).toString('base64');
      expect(
        VisionPageRequestSchema.safeParse({ ...validRequest, imageBase64: exact2MbBase64 }).success,
      ).toBe(true);

      // 2 MB + 1 byte decoded rejected
      const over2MbBase64 = Buffer.alloc(VISION_MAX_IMAGE_BYTES + 1, 1).toString('base64');
      expect(
        VisionPageRequestSchema.safeParse({ ...validRequest, imageBase64: over2MbBase64 }).success,
      ).toBe(false);
    });

    it('validates VisionPageResponseSchema', () => {
      const validResponse = {
        extractedText: 'Total: 100 EUR',
        answer: 'The total is 100 EUR.',
        documentTitle: 'Scanned Invoice',
        pageNumber: 2,
        modelId: 'gemini-2.5-flash',
        durationMs: 250,
      };
      expect(VisionPageResponseSchema.safeParse(validResponse).success).toBe(true);
      expect(
        VisionPageResponseSchema.safeParse({ ...validResponse, answer: undefined }).success,
      ).toBe(true);
      expect(
        VisionPageResponseSchema.safeParse({
          ...validResponse,
          extractedText: 'x'.repeat(10_001),
        }).success,
      ).toBe(false);
    });
  });

  describe('Semantic RAG Embedding Worker Contracts (v2.1)', () => {
    const validDocId = 'doc_001_valid_entity_id_1234';
    const validChunk = {
      id: 'chunk_0001',
      docId: validDocId,
      documentTitle: 'Zero Knowledge Handbook',
      paragraphIndex: 0,
      text: 'AES-256-GCM provides authenticated encryption for document chunks.',
    };

    it('exports expected embedding constants and EmbedModeSchema', () => {
      expect(EMBED_MAX_TEXTS_PER_BATCH).toBe(32);
      expect(EMBED_MAX_TEXT_LENGTH).toBe(2_000);
      expect(EmbedModeSchema.options).toEqual(['query', 'passage']);
      expect(EmbedModeSchema.safeParse('query').success).toBe(true);
      expect(EmbedModeSchema.safeParse('passage').success).toBe(true);
      expect(EmbedModeSchema.safeParse('document').success).toBe(false);
    });

    it('validates EmbedRequestSchema bounds and mode', () => {
      expect(
        EmbedRequestSchema.safeParse({
          texts: ['hello world'],
          mode: 'query',
        }).success,
      ).toBe(true);

      expect(
        EmbedRequestSchema.safeParse({
          texts: Array.from({ length: EMBED_MAX_TEXTS_PER_BATCH }, (_, i) => `chunk ${i}`),
          mode: 'passage',
        }).success,
      ).toBe(true);

      expect(EmbedRequestSchema.safeParse({ texts: [], mode: 'query' }).success).toBe(false);
      expect(EmbedRequestSchema.safeParse({ texts: [''], mode: 'query' }).success).toBe(false);
      expect(
        EmbedRequestSchema.safeParse({
          texts: ['a'.repeat(EMBED_MAX_TEXT_LENGTH + 1)],
          mode: 'query',
        }).success,
      ).toBe(false);
      expect(
        EmbedRequestSchema.safeParse({
          texts: Array.from({ length: EMBED_MAX_TEXTS_PER_BATCH + 1 }, (_, i) => `chunk ${i}`),
          mode: 'passage',
        }).success,
      ).toBe(false);
      expect(
        EmbedRequestSchema.safeParse({
          texts: ['valid'],
          mode: 'invalid',
        }).success,
      ).toBe(false);
    });

    it('validates EmbedResponseSchema including finite numbers and positive integer dimension', () => {
      const valid = {
        embeddings: [
          [0.1, -0.2, 0.3],
          [0.4, 0.5, -0.6],
        ],
        modelId: 'Xenova/multilingual-e5-small',
        dimension: 3,
        durationMs: 12.5,
      };
      expect(EmbedResponseSchema.safeParse(valid).success).toBe(true);
      expect(
        EmbedResponseSchema.safeParse({
          ...valid,
          embeddings: [[0.1, Number.NaN, 0.3]],
        }).success,
      ).toBe(false);
      expect(
        EmbedResponseSchema.safeParse({
          ...valid,
          embeddings: [[0.1, Number.POSITIVE_INFINITY, 0.3]],
        }).success,
      ).toBe(false);
      expect(EmbedResponseSchema.safeParse({ ...valid, dimension: 0 }).success).toBe(false);
      expect(EmbedResponseSchema.safeParse({ ...valid, dimension: 3.5 }).success).toBe(false);
      expect(EmbedResponseSchema.safeParse({ ...valid, modelId: '' }).success).toBe(false);
      expect(EmbedResponseSchema.safeParse({ ...valid, durationMs: -1 }).success).toBe(false);
    });

    it('keeps DocumentIndexSchema backwards compatible and enforces embeddings length match when provided', () => {
      const legacyIndex = {
        docId: validDocId,
        version: 1 as const,
        updatedAt: '2026-12-27T12:00:00.000Z',
        chunks: [validChunk],
      };
      expect(DocumentIndexSchema.safeParse(legacyIndex).success).toBe(true);

      expect(
        DocumentIndexSchema.safeParse({
          ...legacyIndex,
          embeddings: [[0.1, 0.2, 0.3]],
          embeddingModelId: 'Xenova/multilingual-e5-small',
        }).success,
      ).toBe(true);

      // Length mismatch rejected
      expect(
        DocumentIndexSchema.safeParse({
          ...legacyIndex,
          embeddings: [
            [0.1, 0.2, 0.3],
            [0.4, 0.5, 0.6],
          ],
          embeddingModelId: 'Xenova/multilingual-e5-small',
        }).success,
      ).toBe(false);

      // Non-finite embedding value rejected
      expect(
        DocumentIndexSchema.safeParse({
          ...legacyIndex,
          embeddings: [[0.1, Number.NaN, 0.3]],
        }).success,
      ).toBe(false);

      // Empty embeddingModelId rejected
      expect(
        DocumentIndexSchema.safeParse({
          ...legacyIndex,
          embeddingModelId: '',
        }).success,
      ).toBe(false);
    });
  });
});
