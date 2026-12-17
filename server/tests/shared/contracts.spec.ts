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
});
