import { z } from 'zod';

// ==========================================
// 2. Common & Shared Primitives
// ==========================================

export const TASK_ID_PREFIX = 'task_';
export const MEMO_ID_PREFIX = 'memo_';
export const MANUAL_MEMO_ID_PREFIX = 'memo_manual_';
export const AUDIT_ID_PREFIX = 'audit_';
export const ENTITY_ID_RANDOM_LENGTH = 20;

export const EntityIdSchema = z
  .string()
  .regex(
    /^[a-zA-Z0-9_-]{20,36}$/,
    'Must be a valid UUIDv4 or 20-character Firestore alphanumeric ID',
  );

export type EntityId = z.infer<typeof EntityIdSchema>;

/**
 * Builds an EntityIdSchema-compliant id of deterministic length:
 * prefix + ENTITY_ID_RANDOM_LENGTH lowercase hex chars (UUID without dashes).
 */
export function generateEntityId(prefix: string): string {
  const webCrypto = (globalThis as unknown as { crypto: { randomUUID(): string } }).crypto;
  return `${prefix}${webCrypto.randomUUID().replaceAll('-', '').substring(0, ENTITY_ID_RANDOM_LENGTH)}`;
}

export const FirestoreTimestampSchema = z.union([
  z.iso.datetime(),
  z.date().transform((d) => d.toISOString()),
  z
    .object({
      seconds: z.number().int().nonnegative(),
      nanoseconds: z.number().int().nonnegative(),
    })
    .transform((ts) =>
      new Date(ts.seconds * 1000 + Math.floor(ts.nanoseconds / 1000000)).toISOString(),
    ),
]);

export type FirestoreTimestamp = z.infer<typeof FirestoreTimestampSchema>;

export const HEADER_ENCRYPTION_KEY = 'x-oscar-encryption-key';
export const AES_GCM_ALGORITHM = 'AES-GCM';
export const AES_GCM_KEY_BYTES = 32; // 256 bits
export const AES_GCM_IV_BYTES = 12; // 96 bits
export const AES_GCM_TAG_BITS = 128; // 16 bytes

export class InvalidKeyError extends Error {
  constructor(message = 'Invalid AES-256 key: key must be exactly 32 bytes (256 bits)') {
    super(message);
    this.name = 'InvalidKeyError';
  }
}

export class DecryptionError extends Error {
  constructor(
    message = 'Failed to decrypt payload: authentication tag mismatch or corrupted ciphertext',
  ) {
    super(message);
    this.name = 'DecryptionError';
  }
}

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export const LOG_LEVELS: Record<LogLevel, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
};

/**
 * Validates whether a candidate string is a recognized LogLevel.
 */
export function isValidLogLevel(candidate: string): candidate is LogLevel {
  return (
    candidate === 'debug' || candidate === 'info' || candidate === 'warn' || candidate === 'error'
  );
}

export const EncryptedPayloadSchema = z.object({
  ciphertext: z.string().min(1).describe('Base64-encoded AES-256-GCM ciphertext'),
  iv: z.string().min(1).describe('Base64-encoded 96-bit (12-byte) initialization vector'),
  authTag: z.string().min(1).describe('Base64-encoded 128-bit authentication tag'),
  keyId: z.string().default('v1').describe('Key derivation identifier for future key rotation'),
});

export type EncryptedPayload = z.infer<typeof EncryptedPayloadSchema>;

// ==========================================
// 3. Privacy Guard Contracts
// ==========================================

export const PIITypeSchema = z.enum([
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
]);

export type PIIType = z.infer<typeof PIITypeSchema>;

export const PIITokenMapSchema = z.object({
  token: z.string().regex(/^\[[A-Z_]+_\d+\]$/, 'Token must match bracketed format: [TYPE_INDEX]'),
  type: PIITypeSchema,
  originalValue: z.string().min(1, 'Original value cannot be empty'),
  startIndex: z.number().int().nonnegative('Start index must be >= 0'),
  endIndex: z.number().int().positive('End index must be > 0'),
});

export type PIITokenMap = z.infer<typeof PIITokenMapSchema>;

export const RiskLevelSchema = z.enum(['NONE', 'LOW', 'MEDIUM', 'HIGH']);
export type RiskLevel = z.infer<typeof RiskLevelSchema>;

export const SanitizationResultSchema = z.object({
  sanitizedText: z.string().describe('Text with all detected PII replaced with synthetic tokens'),
  tokenCount: z.number().int().nonnegative().describe('Total number of replaced PII occurrences'),
  tokens: z.array(PIITokenMapSchema).describe('Ephemeral mapping dictionary for re-hydration'),
  timestamp: z.iso.datetime().describe('ISO 8601 timestamp of masking operation'),
  riskLevel: RiskLevelSchema.describe(
    'Calculated privacy risk score based on token density and sensitivity',
  ),
});

export type SanitizationResult = z.infer<typeof SanitizationResultSchema>;

// ==========================================
// 4. AI Extraction & Task Contracts
// ==========================================

export const TaskPrioritySchema = z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']);
export type TaskPriority = z.infer<typeof TaskPrioritySchema>;

export const TaskCategorySchema = z.enum([
  'WORK',
  'INTERVIEW_PREP',
  'FINANCE',
  'PERSONAL',
  'HEALTH',
  'OTHER',
]);
export type TaskCategory = z.infer<typeof TaskCategorySchema>;

export const TaskStatusSchema = z
  .enum([
    'DRAFT', // Initial state for all AI-generated tasks (awaits human confirmation)
    'PENDING', // Confirmed active task
    'IN_PROGRESS', // Under active execution
    'COMPLETED', // Fulfilled
    'CANCELLED', // Dismissed
  ])
  .default('DRAFT');
export type TaskStatus = z.infer<typeof TaskStatusSchema>;

export const AIProvenanceSchema = z.enum(['GEMINI_FLASH', 'DETERMINISTIC_FALLBACK']);
export type AIProvenance = z.infer<typeof AIProvenanceSchema>;

export const SubtaskItemSchema = z.object({
  title: z.string().min(1).max(200).describe('Concise, actionable subtask checklist item'),
  completed: z.boolean().default(false).describe('Initial completion state, defaults to false'),
});

export type SubtaskItem = z.infer<typeof SubtaskItemSchema>;

export const ExtractedTaskSchema = z.object({
  title: z
    .string()
    .min(3)
    .max(120)
    .describe('Concise, action-oriented title summarizing the user memo'),
  summary: z
    .string()
    .min(5)
    .max(500)
    .describe('One or two sentence summary detailing the core objective and context'),
  category: TaskCategorySchema.describe('Best matching category from the predefined taxonomy'),
  priority: TaskPrioritySchema.describe(
    'Urgency level inferred from deadlines, keywords, and tone',
  ),
  scheduledDate: z
    .string()
    .nullable()
    .describe(
      'ISO 8601 formatted date/time string if a scheduled time or deadline is detected, otherwise null',
    ),
  tags: z
    .array(z.string().min(1).max(30))
    .max(8)
    .describe(
      'Relevant contextual tags for filtering and indexing (e.g., ["project", "operations", "budget"])',
    ),
  subtasks: z
    .array(SubtaskItemSchema)
    .min(1)
    .max(10)
    .describe('Decomposed actionable checklist steps extracted from the memo'),
  location: z
    .string()
    .nullable()
    .optional()
    .describe('Extracted physical location, meeting venue, or city'),
  contactPerson: z
    .string()
    .nullable()
    .optional()
    .describe('Primary person of contact or counterparty'),
  amount: z
    .string()
    .nullable()
    .optional()
    .describe('Associated financial budget or invoice amount'),
  scheduledTime: z
    .string()
    .nullable()
    .optional()
    .describe('Colloquial or explicit time specification'),
});

export type ExtractedTask = z.infer<typeof ExtractedTaskSchema>;

// ==========================================
// 5. Storage & Persistence Contracts
// ==========================================

export const DecryptedSubtaskItemSchema = z.object({
  title: z
    .string()
    .min(1)
    .max(400)
    .describe('Actionable subtask title with re-hydrated cleartext (expanded bound)'),
  completed: z.boolean().default(false),
});

export type DecryptedSubtaskItem = z.infer<typeof DecryptedSubtaskItemSchema>;

export const DecryptedTaskPayloadSchema = z.object({
  title: z
    .string()
    .min(3)
    .max(250)
    .describe('Re-hydrated title accommodating token expansion beyond 120 chars'),
  summary: z
    .string()
    .min(5)
    .max(1000)
    .describe('Re-hydrated summary accommodating token expansion beyond 500 chars'),
  subtasks: z
    .array(DecryptedSubtaskItemSchema)
    .min(1)
    .max(10)
    .describe('Checklist with re-hydrated cleartext items'),
  location: z
    .string()
    .nullable()
    .optional()
    .describe('Extracted physical location, meeting venue, or city'),
  contactPerson: z
    .string()
    .nullable()
    .optional()
    .describe('Primary person of contact or counterparty'),
  amount: z
    .string()
    .nullable()
    .optional()
    .describe('Associated financial budget or invoice amount'),
  scheduledTime: z
    .string()
    .nullable()
    .optional()
    .describe('Colloquial or explicit time specification'),
  scheduledDate: z
    .string()
    .nullable()
    .optional()
    .describe('ISO 8601 scheduled date string or null'),
});

export type DecryptedTaskPayload = z.infer<typeof DecryptedTaskPayloadSchema>;

export const TaskEntitySchema = z.object({
  id: EntityIdSchema.describe('Unique document identifier (UUIDv4 or Firestore ID)'),
  memoId: EntityIdSchema.describe('Foreign key reference linking to source MemoEntity'),
  userId: EntityIdSchema.describe('Owner user identifier'),
  encryptedPayload: EncryptedPayloadSchema.describe(
    'AES-256-GCM ciphertext of { title, summary, subtasks, location, contactPerson, amount, scheduledTime }',
  ),
  category: TaskCategorySchema.describe('Non-PII queryable category'),
  priority: TaskPrioritySchema.describe('Non-PII queryable urgency level'),
  status: TaskStatusSchema.describe('Workflow state, defaults to DRAFT for human review'),
  scheduledDate: z.string().nullable().describe('ISO 8601 scheduled date or null'),
  tags: z.array(z.string().min(1).max(30)).max(8).describe('Contextual index tags (sanitized)'),
  provenance: AIProvenanceSchema.describe(
    'Inference engine provenance (GEMINI_FLASH or DETERMINISTIC_FALLBACK)',
  ),
  modelVersion: z
    .string()
    .min(1)
    .describe('Model or rule version identifier (e.g. "gemini-2.5-flash-001" or "fallback-v1")'),
  createdAt: FirestoreTimestampSchema.describe('Creation timestamp'),
  updatedAt: FirestoreTimestampSchema.describe('Last update timestamp'),
  scheduledTime: z
    .string()
    .nullable()
    .optional()
    .describe('Colloquial or explicit time specification'),
});

export type TaskEntity = z.infer<typeof TaskEntitySchema>;

export const MemoEntitySchema = z.object({
  id: EntityIdSchema.describe('Unique document identifier (UUIDv4 or Firestore ID)'),
  userId: EntityIdSchema.describe('Owner user identifier'),
  encryptedPayload: EncryptedPayloadSchema.describe(
    'AES-256-GCM ciphertext containing unmasked memo content',
  ),
  sanitizedContentPreview: z
    .string()
    .optional()
    .describe('Optional redacted preview (omitted at rest for zero plaintext PII)'),
  hasPII: z.boolean().describe('Flag indicating if any sensitive tokens were detected and masked'),
  maskedFieldsCount: z.number().int().nonnegative().describe('Total number of masked tokens'),
  createdAt: FirestoreTimestampSchema.describe('Creation timestamp'),
  updatedAt: FirestoreTimestampSchema.describe('Last update timestamp'),
});

export type MemoEntity = z.infer<typeof MemoEntitySchema>;

// ==========================================
// 6. Privacy Audit Log Contract
// ==========================================

export const PrivacyAuditLogSchema = z.object({
  id: EntityIdSchema.describe('Unique audit record identifier'),
  userId: EntityIdSchema.describe('Anonymized user reference'),
  action: z.enum([
    'MASK_SUCCESS',
    'UNMASK_SUCCESS',
    'ENCRYPTION_SUCCESS',
    'VALIDATION_FAILURE',
    'FALLBACK_TRIGGERED',
  ]),
  detectedTypes: z
    .array(PIITypeSchema)
    .describe('List of PII categories identified in the payload'),
  tokenCount: z.number().int().nonnegative().describe('Number of sensitive items sanitized'),
  riskLevel: RiskLevelSchema.describe('Calculated risk evaluation at inference time'),
  durationMs: z.number().nonnegative().describe('Processing latency in milliseconds'),
  timestamp: FirestoreTimestampSchema.describe('Audit timestamp'),
});

export type PrivacyAuditLog = z.infer<typeof PrivacyAuditLogSchema>;

// ==========================================
// 7. Schema Validation & Safe Parsing Helper
// ==========================================

export function validateContract<Output, Input = unknown>(
  schema: z.ZodType<Output, Input>,
  data: unknown,
): { success: true; data: Output } | { success: false; errors: z.ZodError } {
  const result = schema.safeParse(data);
  if (result.success) {
    return { success: true, data: result.data };
  }
  return { success: false, errors: result.error };
}

// ==========================================
// 8. REST Gateway API Contracts
// ==========================================

export const MemoInputSchema = z.object({
  content: z
    .string()
    .min(1, 'Content must not be empty')
    .max(10000, 'Content exceeds maximum limit of 10000 characters')
    .describe('Raw user memo text for privacy masking and extraction'),
  title: z
    .string()
    .max(200, 'Title exceeds maximum limit of 200 characters')
    .optional()
    .describe('Optional title for the memo'),
});

export type MemoInput = z.infer<typeof MemoInputSchema>;

export const MaskedTokenSummarySchema = z.object({
  token: z.string().regex(/^\[[A-Z_]+_\d+\]$/, 'Token must match bracketed format: [TYPE_INDEX]'),
  type: PIITypeSchema,
});

export type MaskedTokenSummary = z.infer<typeof MaskedTokenSummarySchema>;

export const MemoPIIStatsSchema = z.object({
  detectedEntityCount: z
    .number()
    .int()
    .nonnegative()
    .describe('Total number of sensitive PII tokens identified and masked'),
  maskedTokens: z
    .array(MaskedTokenSummarySchema)
    .describe('List of redacted token replacement summaries (cleartext originalValue omitted)'),
  riskLevel: RiskLevelSchema.describe('Calculated privacy risk level'),
});

export type MemoPIIStats = z.infer<typeof MemoPIIStatsSchema>;

export const CreateMemoResponseSchema = z.object({
  task: TaskEntitySchema.describe('Created task entity with AES-256-GCM encrypted payload'),
  tasks: z.array(TaskEntitySchema).describe('Collection of created tasks'),
  memo: MemoEntitySchema.describe('Created memo entity record'),
  piiStats: MemoPIIStatsSchema.describe('Sanitization and privacy telemetry metrics'),
});

export type CreateMemoResponse = z.infer<typeof CreateMemoResponseSchema>;

export const CreateTaskInputSchema = z.object({
  title: z.string().min(3, 'Title must be at least 3 characters').max(250),
  summary: z.string().min(5, 'Summary must be at least 5 characters').max(1000).optional(),
  category: TaskCategorySchema.optional().default('OTHER'),
  priority: TaskPrioritySchema.optional().default('MEDIUM'),
  status: TaskStatusSchema.optional().default('DRAFT'),
  scheduledDate: z.string().nullable().optional().default(null),
  tags: z.array(z.string().min(1).max(30)).max(8).optional().default([]),
  subtasks: z
    .array(
      z.object({
        title: z.string().min(1).max(400),
        completed: z.boolean().optional().default(false),
      }),
    )
    .max(10)
    .optional(),
  location: z
    .string()
    .nullable()
    .optional()
    .describe('Extracted physical location, meeting venue, or city'),
  contactPerson: z
    .string()
    .nullable()
    .optional()
    .describe('Primary person of contact or counterparty'),
  amount: z
    .string()
    .nullable()
    .optional()
    .describe('Associated financial budget or invoice amount'),
  scheduledTime: z
    .string()
    .nullable()
    .optional()
    .describe('Colloquial or explicit time specification'),
});

export type CreateTaskInput = z.input<typeof CreateTaskInputSchema>;

export const UpdateTaskInputSchema = z.object({
  status: TaskStatusSchema.optional(),
  priority: TaskPrioritySchema.optional(),
  category: TaskCategorySchema.optional(),
  scheduledDate: z.string().nullable().optional(),
  tags: z.array(z.string().min(1).max(30)).max(8).optional(),
  title: z.string().min(3).max(250).optional(),
  summary: z.string().min(5).max(1000).optional(),
  subtasks: z
    .array(
      z.object({
        title: z.string().min(1).max(400),
        completed: z.boolean().default(false),
      }),
    )
    .max(10)
    .optional(),
  location: z
    .string()
    .nullable()
    .optional()
    .describe('Extracted physical location, meeting venue, or city'),
  contactPerson: z
    .string()
    .nullable()
    .optional()
    .describe('Primary person of contact or counterparty'),
  amount: z
    .string()
    .nullable()
    .optional()
    .describe('Associated financial budget or invoice amount'),
  scheduledTime: z
    .string()
    .nullable()
    .optional()
    .describe('Colloquial or explicit time specification'),
});

export type UpdateTaskInput = z.input<typeof UpdateTaskInputSchema>;

export const HealthResponseSchema = z.object({
  status: z.literal('ok'),
  timestamp: z.string(),
});

export type HealthResponse = z.infer<typeof HealthResponseSchema>;

// ==========================================
// 6. Vault Key Bundle & Recovery Contracts (v1.5b)
// ==========================================

export const TRUST_DEVICE_DEFAULT_TTL_DAYS = 30;
export const PBKDF2_MIN_ITERATIONS = 600_000;

export const WebAuthnPrfKeySlotSchema = z.object({
  id: z.string().min(1).max(64),
  type: z.literal('webauthn-prf'),
  label: z.string().trim().min(1).max(80),
  credentialId: z.string().min(1),
  prfSalt: z.string().min(1),
  wrappedDek: z.string().min(1),
  iv: z.string().min(1),
  transports: z.array(z.enum(['usb', 'nfc', 'ble', 'internal', 'hybrid'])).optional(),
  createdAt: z.iso.datetime(),
});

export type WebAuthnPrfKeySlot = z.infer<typeof WebAuthnPrfKeySlotSchema>;

export const Pbkdf2RecoveryKeySlotSchema = z.object({
  id: z.string().min(1).max(64),
  type: z.literal('pbkdf2-recovery'),
  label: z.string().trim().min(1).max(80),
  salt: z.string().min(1),
  iterations: z.number().int().min(PBKDF2_MIN_ITERATIONS).max(10_000_000),
  wrappedDek: z.string().min(1),
  iv: z.string().min(1),
  createdAt: z.iso.datetime(),
});

export type Pbkdf2RecoveryKeySlot = z.infer<typeof Pbkdf2RecoveryKeySlotSchema>;

export const VaultKeySlotSchema = z.discriminatedUnion('type', [
  WebAuthnPrfKeySlotSchema,
  Pbkdf2RecoveryKeySlotSchema,
]);

export type VaultKeySlot = z.infer<typeof VaultKeySlotSchema>;

export const VaultKeyBundleSchema = z.object({
  version: z.literal(1),
  slots: z.array(VaultKeySlotSchema).min(1),
  updatedAt: z.iso.datetime(),
});

export type VaultKeyBundle = z.infer<typeof VaultKeyBundleSchema>;

export const VaultKeyBundleResponseSchema = z.object({
  bundle: VaultKeyBundleSchema.nullable(),
});

export type VaultKeyBundleResponse = z.infer<typeof VaultKeyBundleResponseSchema>;

export const SaveVaultKeyBundleRequestSchema = z.object({
  bundle: VaultKeyBundleSchema,
  expectedUpdatedAt: z.iso.datetime().nullable().optional(),
});

export type SaveVaultKeyBundleRequest = z.infer<typeof SaveVaultKeyBundleRequestSchema>;

// ==========================================
// 7. Encrypted Document Vault Contracts (v1.5c)
// ==========================================

export const DOCUMENT_ID_PREFIX = 'doc_';
export const MAX_DOCUMENT_BLOB_BYTES = 200 * 1024 * 1024;
export const LOCAL_BLOB_MAX_BYTES = 32 * 1024 * 1024;

export const SUPPORTED_VAULT_MIME_TYPES = ['application/pdf', 'application/epub+zip'] as const;
export const SupportedVaultMimeTypeSchema = z.enum(SUPPORTED_VAULT_MIME_TYPES);
export type SupportedVaultMimeType = z.infer<typeof SupportedVaultMimeTypeSchema>;

export const DocumentIdSchema = z
  .string()
  .regex(/^doc_[a-zA-Z0-9_-]{16,32}$/, 'Must be a valid doc_ prefixed ID');

export type DocumentId = z.infer<typeof DocumentIdSchema>;

export const DocumentMetadataPayloadSchema = z.object({
  title: z.string().trim().min(1).max(200),
  collection: z.string().trim().min(1).max(80).default('General'),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  fileName: z.string().trim().min(1).max(255),
  mimeType: z.string().trim().min(1).max(120),
  sizeBytes: z.number().int().positive(),
  storagePath: z.string().trim().min(1).max(512),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export type DocumentMetadataPayload = z.infer<typeof DocumentMetadataPayloadSchema>;

export const EncryptedDocumentEntitySchema = z.object({
  id: DocumentIdSchema,
  encryptedMetadata: EncryptedPayloadSchema,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export type EncryptedDocumentEntity = z.infer<typeof EncryptedDocumentEntitySchema>;

export const CreateDocumentRequestSchema = z.object({
  id: DocumentIdSchema.optional(),
  encryptedMetadata: EncryptedPayloadSchema,
});

export type CreateDocumentRequest = z.infer<typeof CreateDocumentRequestSchema>;

export const UpdateDocumentRequestSchema = z.object({
  encryptedMetadata: EncryptedPayloadSchema,
});

export type UpdateDocumentRequest = z.infer<typeof UpdateDocumentRequestSchema>;

export const DocumentListResponseSchema = z.object({
  documents: z.array(EncryptedDocumentEntitySchema),
});

export type DocumentListResponse = z.infer<typeof DocumentListResponseSchema>;

export const DocumentResponseSchema = z.object({
  document: EncryptedDocumentEntitySchema,
});

export type DocumentResponse = z.infer<typeof DocumentResponseSchema>;

// ==========================================
// 8. Tier-2 ONNX NER Worker Contracts (v2.0 Step B)
// ==========================================

export const NER_WORKER_MAX_TEXT_LENGTH = 10_000;
export const DEFAULT_NER_CONFIDENCE_THRESHOLD = 0.4;

export const NER_ENTITY_LABELS = [
  'person',
  'street address',
  'city',
  'postal code',
  'organization',
  'date of birth',
  'date',
  'license plate',
  'vehicle identification number',
  'insurance number',
  'iban',
  'phone number',
  'email address',
] as const;

export const NerEntityTypeSchema = z.enum([
  'PER',
  'LOC',
  'ORG',
  'ADDR',
  'DATE',
  'ID',
  'CONTACT',
  'MISC',
]);
export type NerEntityType = z.infer<typeof NerEntityTypeSchema>;

export const NerWorkerRequestSchema = z.object({
  text: z.string().min(1).max(NER_WORKER_MAX_TEXT_LENGTH),
});
export type NerWorkerRequest = z.infer<typeof NerWorkerRequestSchema>;

export const NerEntitySchema = z
  .object({
    type: NerEntityTypeSchema,
    text: z.string().min(1),
    start: z.number().int().nonnegative(),
    end: z.number().int().positive(),
    score: z.number().min(0).max(1),
  })
  .refine((entity) => entity.end > entity.start, {
    message: 'Entity end index must be greater than start index',
    path: ['end'],
  });
export type NerEntity = z.infer<typeof NerEntitySchema>;

export const NerWorkerResponseSchema = z.object({
  entities: z.array(NerEntitySchema),
  modelId: z.string().min(1),
  durationMs: z.number().nonnegative(),
});
export type NerWorkerResponse = z.infer<typeof NerWorkerResponseSchema>;

// ==========================================
// 9. Local Encrypted Document Search Contracts (v2.0 Step A1)
// ==========================================

export const DocumentChunkSchema = z.object({
  id: z.string().min(1).max(120),
  docId: DocumentIdSchema,
  documentTitle: z.string().trim().min(1).max(200),
  chapterTitle: z.string().trim().min(1).max(300).optional(),
  pageNumber: z.number().int().positive().optional(),
  paragraphIndex: z.number().int().nonnegative(),
  text: z.string().min(1).max(20_000),
  hasImages: z.boolean().optional(),
});

export type DocumentChunk = z.infer<typeof DocumentChunkSchema>;

export const DocumentIndexSchema = z
  .object({
    docId: DocumentIdSchema,
    version: z.literal(1),
    updatedAt: z.iso.datetime(),
    chunks: z.array(DocumentChunkSchema),
    embeddings: z.array(z.array(z.number().finite())).optional(),
    embeddingModelId: z.string().min(1).optional(),
  })
  .refine(
    (index) => index.embeddings === undefined || index.embeddings.length === index.chunks.length,
    {
      message: 'embeddings length must match chunks length when provided',
      path: ['embeddings'],
    },
  );

export type DocumentIndex = z.infer<typeof DocumentIndexSchema>;

export const ChunkSearchResultSchema = z.object({
  chunk: DocumentChunkSchema,
  score: z.number().finite().nonnegative(),
  snippet: z.string().min(1).max(600),
  matchedTerms: z.array(z.string().min(1).max(100)),
});

export type ChunkSearchResult = z.infer<typeof ChunkSearchResultSchema>;

// ==========================================
// 10. Strict Grounded RAG & Vision Contracts (v2.0 Step A2)
// ==========================================

export const RAG_MAX_CHUNK_TEXT_LENGTH = 2_000;
export const RAG_MAX_QUESTION_LENGTH = 500;
export const RAG_MAX_CHUNKS = 6;
export const VISION_MAX_IMAGE_BYTES = 2 * 1024 * 1024;

const STRICT_BASE64_REGEX = /^[A-Za-z0-9+/]+={0,2}$/;

function getDecodedBase64Bytes(base64: string): number {
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.floor((base64.length * 3) / 4) - padding;
}

export const RagChunkInputSchema = z.object({
  chunkId: z.string().min(1).max(120),
  documentTitle: z.string().trim().min(1).max(200),
  chapterTitle: z.string().trim().min(1).max(300).optional(),
  pageNumber: z.number().int().positive().optional(),
  paragraphIndex: z.number().int().nonnegative(),
  text: z.string().min(1).max(RAG_MAX_CHUNK_TEXT_LENGTH),
});

export type RagChunkInput = z.infer<typeof RagChunkInputSchema>;

export const RagAskRequestSchema = z.object({
  question: z.string().trim().min(1).max(RAG_MAX_QUESTION_LENGTH),
  chunks: z.array(RagChunkInputSchema).min(1).max(RAG_MAX_CHUNKS),
});

export type RagAskRequest = z.infer<typeof RagAskRequestSchema>;

export const RagCitationSchema = z.object({
  chunkId: z.string().min(1).max(120),
  documentTitle: z.string().trim().min(1).max(200),
  chapterTitle: z.string().trim().min(1).max(300).optional(),
  pageNumber: z.number().int().positive().optional(),
  paragraphIndex: z.number().int().nonnegative(),
  quote: z.string().min(1).max(600),
});

export type RagCitation = z.infer<typeof RagCitationSchema>;

export const RagAskResponseSchema = z.object({
  answer: z.string().min(1).max(4000),
  grounded: z.boolean(),
  refused: z.boolean(),
  citations: z.array(RagCitationSchema),
  modelId: z.string().min(1),
  durationMs: z.number().nonnegative(),
  provenance: z.literal('GEMINI_FLASH'),
});

export type RagAskResponse = z.infer<typeof RagAskResponseSchema>;

export const VisionPageRequestSchema = z.object({
  documentTitle: z.string().trim().min(1).max(200),
  pageNumber: z.number().int().positive(),
  imageMimeType: z.enum(['image/png', 'image/jpeg']).default('image/png'),
  imageBase64: z
    .string()
    .min(1, 'Image base64 data must not be empty')
    .refine((val) => val.length % 4 === 0 && STRICT_BASE64_REGEX.test(val), {
      message: 'Image data must be a valid strict base64 string',
    })
    .refine((val) => getDecodedBase64Bytes(val) <= VISION_MAX_IMAGE_BYTES, {
      message: `Decoded image exceeds maximum size of ${VISION_MAX_IMAGE_BYTES} bytes (2 MB)`,
    }),
  question: z.string().trim().min(1).max(RAG_MAX_QUESTION_LENGTH).optional(),
  consentConfirmed: z.literal(true),
});

export type VisionPageRequest = z.infer<typeof VisionPageRequestSchema>;
export type VisionPageRequestInput = z.input<typeof VisionPageRequestSchema>;

export const VisionPageResponseSchema = z.object({
  extractedText: z.string().max(10_000),
  answer: z.string().max(4000).optional(),
  documentTitle: z.string().trim().min(1).max(200),
  pageNumber: z.number().int().positive(),
  modelId: z.string().min(1),
  durationMs: z.number().nonnegative(),
});

export type VisionPageResponse = z.infer<typeof VisionPageResponseSchema>;

// ==========================================
// 11. Semantic RAG Embedding Worker Contracts (v2.1)
// ==========================================

export const EMBED_MAX_TEXTS_PER_BATCH = 32;
export const EMBED_MAX_TEXT_LENGTH = 2_000;

export const EmbedModeSchema = z.enum(['query', 'passage']);
export type EmbedMode = z.infer<typeof EmbedModeSchema>;

export const EmbedRequestSchema = z.object({
  texts: z
    .array(z.string().min(1).max(EMBED_MAX_TEXT_LENGTH))
    .min(1)
    .max(EMBED_MAX_TEXTS_PER_BATCH),
  mode: EmbedModeSchema,
});
export type EmbedRequest = z.infer<typeof EmbedRequestSchema>;

export const EmbedResponseSchema = z.object({
  embeddings: z.array(z.array(z.number().finite())),
  modelId: z.string().min(1),
  dimension: z.number().int().positive(),
  durationMs: z.number().nonnegative(),
});
export type EmbedResponse = z.infer<typeof EmbedResponseSchema>;
