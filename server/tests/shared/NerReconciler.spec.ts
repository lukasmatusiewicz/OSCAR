import { describe, expect, it } from 'vitest';
import {
  DEFAULT_NER_CONFIDENCE_THRESHOLD,
  NER_ENTITY_LABELS,
  NER_WORKER_MAX_TEXT_LENGTH,
  NerEntitySchema,
  NerEntityTypeSchema,
  NerWorkerRequestSchema,
  NerWorkerResponseSchema,
  reconcileTier1AndTier2,
  type NerEntity,
  type PIITokenMap,
} from '@oscar/shared';

describe('Tier-2 NER shared contracts', () => {
  it('exposes default GLiNER confidence threshold and zero-shot labels', () => {
    expect(DEFAULT_NER_CONFIDENCE_THRESHOLD).toBe(0.4);
    expect(NER_ENTITY_LABELS).toEqual([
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
    ]);
  });

  it('accepts valid NER entity types and rejects unsupported types', () => {
    for (const type of ['PER', 'LOC', 'ORG', 'ADDR', 'DATE', 'ID', 'CONTACT', 'MISC'] as const) {
      expect(NerEntityTypeSchema.safeParse(type).success).toBe(true);
    }
    expect(NerEntityTypeSchema.safeParse('PERSON').success).toBe(false);
    expect(NerEntityTypeSchema.safeParse('UNKNOWN').success).toBe(false);
  });

  it('enforces NerWorkerRequestSchema text bounds (1..10_000)', () => {
    expect(NER_WORKER_MAX_TEXT_LENGTH).toBe(10_000);
    expect(NerWorkerRequestSchema.safeParse({ text: 'a' }).success).toBe(true);
    expect(
      NerWorkerRequestSchema.safeParse({ text: 'x'.repeat(NER_WORKER_MAX_TEXT_LENGTH) }).success,
    ).toBe(true);

    expect(NerWorkerRequestSchema.safeParse({ text: '' }).success).toBe(false);
    expect(
      NerWorkerRequestSchema.safeParse({ text: 'x'.repeat(NER_WORKER_MAX_TEXT_LENGTH + 1) })
        .success,
    ).toBe(false);
  });

  it('enforces NerEntitySchema score and span bounds', () => {
    expect(
      NerEntitySchema.safeParse({
        type: 'PER',
        text: 'Ada Lovelace',
        start: 0,
        end: 12,
        score: 0.99,
      }).success,
    ).toBe(true);

    // Invalid score
    expect(
      NerEntitySchema.safeParse({ type: 'PER', text: 'Ada', start: 0, end: 3, score: -0.01 })
        .success,
    ).toBe(false);
    expect(
      NerEntitySchema.safeParse({ type: 'PER', text: 'Ada', start: 0, end: 3, score: 1.01 })
        .success,
    ).toBe(false);

    // Invalid spans
    expect(
      NerEntitySchema.safeParse({ type: 'LOC', text: 'Bonn', start: -1, end: 4, score: 0.8 })
        .success,
    ).toBe(false);
    expect(
      NerEntitySchema.safeParse({ type: 'LOC', text: 'Bonn', start: 5, end: 5, score: 0.8 })
        .success,
    ).toBe(false);
    expect(
      NerEntitySchema.safeParse({ type: 'LOC', text: 'Bonn', start: 8, end: 4, score: 0.8 })
        .success,
    ).toBe(false);
  });

  it('validates NerWorkerResponseSchema', () => {
    expect(
      NerWorkerResponseSchema.safeParse({
        entities: [{ type: 'ORG', text: 'Acme GmbH', start: 0, end: 9, score: 0.92 }],
        modelId: 'Xenova/bert-base-multilingual-cased-ner-hrl',
        durationMs: 12.5,
      }).success,
    ).toBe(true);

    expect(
      NerWorkerResponseSchema.safeParse({
        entities: [],
        modelId: '',
        durationMs: 1,
      }).success,
    ).toBe(false);

    expect(
      NerWorkerResponseSchema.safeParse({
        entities: [],
        modelId: 'model',
        durationMs: -5,
      }).success,
    ).toBe(false);
  });
});

describe('reconcileTier1AndTier2', () => {
  it('marks PER overlapping PERSON as confirmed', () => {
    const tier1Tokens: PIITokenMap[] = [
      {
        token: '[PERSON_1]',
        type: 'PERSON',
        originalValue: 'Lukas Meyer',
        startIndex: 10,
        endIndex: 21,
      },
    ];
    const nerEntities: NerEntity[] = [
      { type: 'PER', text: 'Lukas Meyer', start: 10, end: 21, score: 0.97 },
    ];

    const result = reconcileTier1AndTier2(tier1Tokens, nerEntities);
    expect(result).toHaveLength(1);
    expect(result[0]).toEqual({
      entity: nerEntities[0],
      semanticCategory: 'person',
      status: 'confirmed',
      overlappingTier1Types: ['PERSON'],
      tier1Tokens: ['[PERSON_1]'],
    });
  });

  it('marks LOC overlapping ADDRESS as confirmed', () => {
    const tier1Tokens: PIITokenMap[] = [
      {
        token: '[ADDRESS_1]',
        type: 'ADDRESS',
        originalValue: 'Mainzer Str. 4',
        startIndex: 5,
        endIndex: 19,
      },
    ];
    const nerEntities: NerEntity[] = [
      { type: 'LOC', text: 'Mainzer Str. 4', start: 5, end: 19, score: 0.91 },
    ];

    const result = reconcileTier1AndTier2(tier1Tokens, nerEntities);
    expect(result[0]?.status).toBe('confirmed');
    expect(result[0]?.semanticCategory).toBe('location');
    expect(result[0]?.overlappingTier1Types).toEqual(['ADDRESS']);
  });

  it('reclassifies multi-word city LOC overlapping false Tier-1 PERSON token', () => {
    const tier1Tokens: PIITokenMap[] = [
      {
        token: '[PERSON_1]',
        type: 'PERSON',
        originalValue: 'Bad Homburg',
        startIndex: 12,
        endIndex: 23,
      },
      {
        token: '[PERSON_2]',
        type: 'PERSON',
        originalValue: 'vor der Hohe',
        startIndex: 24,
        endIndex: 36,
      },
    ];
    const nerEntities: NerEntity[] = [
      { type: 'LOC', text: 'Bad Homburg vor der Hohe', start: 12, end: 36, score: 0.95 },
    ];

    const result = reconcileTier1AndTier2(tier1Tokens, nerEntities);
    expect(result[0]).toEqual({
      entity: nerEntities[0],
      semanticCategory: 'location',
      status: 'reclassified',
      overlappingTier1Types: ['PERSON'],
      tier1Tokens: ['[PERSON_1]', '[PERSON_2]'],
    });
  });

  it('marks ORG and MISC without Tier-1 overlap as tier2-only', () => {
    const nerEntities: NerEntity[] = [
      { type: 'ORG', text: 'Nordic Rail AG', start: 0, end: 14, score: 0.89 },
      { type: 'MISC', text: 'ISO 27001', start: 20, end: 29, score: 0.78 },
    ];

    const result = reconcileTier1AndTier2([], nerEntities);
    expect(result[0]).toMatchObject({
      semanticCategory: 'organization',
      status: 'tier2-only',
      overlappingTier1Types: [],
      tier1Tokens: [],
    });
    expect(result[1]).toMatchObject({
      semanticCategory: 'misc',
      status: 'tier2-only',
      overlappingTier1Types: [],
      tier1Tokens: [],
    });
  });

  it('treats adjacent non-overlapping spans as tier2-only and other overlaps as reclassified', () => {
    const tier1Tokens: PIITokenMap[] = [
      {
        token: '[EMAIL_1]',
        type: 'EMAIL',
        originalValue: 'info@acme.example',
        startIndex: 0,
        endIndex: 17,
      },
    ];
    const nerEntities: NerEntity[] = [
      { type: 'ORG', text: 'Acme', start: 17, end: 21, score: 0.82 },
      { type: 'ORG', text: 'acme.example', start: 5, end: 17, score: 0.75 },
    ];

    const result = reconcileTier1AndTier2(tier1Tokens, nerEntities);
    expect(result[0]?.status).toBe('tier2-only');
    expect(result[1]?.status).toBe('reclassified');
    expect(result[1]?.overlappingTier1Types).toEqual(['EMAIL']);
  });

  it('marks ADDR overlapping ADDRESS as confirmed', () => {
    const tier1Tokens: PIITokenMap[] = [
      {
        token: '[ADDRESS_1]',
        type: 'ADDRESS',
        originalValue: 'Bahnhofstrasse 12, 8001 Zurich',
        startIndex: 0,
        endIndex: 30,
      },
    ];
    const nerEntities: NerEntity[] = [
      { type: 'ADDR', text: 'Bahnhofstrasse 12, 8001 Zurich', start: 0, end: 30, score: 0.94 },
    ];

    const result = reconcileTier1AndTier2(tier1Tokens, nerEntities);
    expect(result[0]).toEqual({
      entity: nerEntities[0],
      semanticCategory: 'address',
      status: 'confirmed',
      overlappingTier1Types: ['ADDRESS'],
      tier1Tokens: ['[ADDRESS_1]'],
    });
  });

  it('marks ID overlapping NATIONAL_ID, IBAN, CUSTOMER_ID, or SECRET_KEY as confirmed', () => {
    const tier1Tokens: PIITokenMap[] = [
      {
        token: '[NATIONAL_ID_1]',
        type: 'NATIONAL_ID',
        originalValue: '123456789',
        startIndex: 0,
        endIndex: 9,
      },
      {
        token: '[IBAN_1]',
        type: 'IBAN',
        originalValue: 'DE89370400440532013000',
        startIndex: 12,
        endIndex: 34,
      },
      {
        token: '[CUSTOMER_ID_1]',
        type: 'CUSTOMER_ID',
        originalValue: 'CUST-9942',
        startIndex: 37,
        endIndex: 46,
      },
      {
        token: '[SECRET_KEY_1]',
        type: 'SECRET_KEY',
        originalValue: 'sk-test-12345',
        startIndex: 49,
        endIndex: 62,
      },
    ];
    const nerEntities: NerEntity[] = [
      { type: 'ID', text: '123456789', start: 0, end: 9, score: 0.88 },
      { type: 'ID', text: 'DE89370400440532013000', start: 12, end: 34, score: 0.97 },
      { type: 'ID', text: 'CUST-9942', start: 37, end: 46, score: 0.81 },
      { type: 'ID', text: 'sk-test-12345', start: 49, end: 62, score: 0.79 },
    ];

    const result = reconcileTier1AndTier2(tier1Tokens, nerEntities);
    for (const item of result) {
      expect(item.semanticCategory).toBe('identifier');
      expect(item.status).toBe('confirmed');
    }
    expect(result.map((item) => item.overlappingTier1Types)).toEqual([
      ['NATIONAL_ID'],
      ['IBAN'],
      ['CUSTOMER_ID'],
      ['SECRET_KEY'],
    ]);
  });

  it('marks CONTACT overlapping EMAIL or PHONE as confirmed', () => {
    const tier1Tokens: PIITokenMap[] = [
      {
        token: '[EMAIL_1]',
        type: 'EMAIL',
        originalValue: 'user@example.org',
        startIndex: 0,
        endIndex: 16,
      },
      {
        token: '[PHONE_1]',
        type: 'PHONE',
        originalValue: '+49 30 123456',
        startIndex: 20,
        endIndex: 33,
      },
    ];
    const nerEntities: NerEntity[] = [
      { type: 'CONTACT', text: 'user@example.org', start: 0, end: 16, score: 0.95 },
      { type: 'CONTACT', text: '+49 30 123456', start: 20, end: 33, score: 0.9 },
    ];

    const result = reconcileTier1AndTier2(tier1Tokens, nerEntities);
    expect(result[0]).toMatchObject({
      semanticCategory: 'contact',
      status: 'confirmed',
      overlappingTier1Types: ['EMAIL'],
      tier1Tokens: ['[EMAIL_1]'],
    });
    expect(result[1]).toMatchObject({
      semanticCategory: 'contact',
      status: 'confirmed',
      overlappingTier1Types: ['PHONE'],
      tier1Tokens: ['[PHONE_1]'],
    });
  });

  it('marks DATE, ADDR, ID, and CONTACT without Tier-1 overlap as tier2-only and non-matching overlaps as reclassified', () => {
    const tier1Tokens: PIITokenMap[] = [
      {
        token: '[PERSON_1]',
        type: 'PERSON',
        originalValue: '1990-05-14',
        startIndex: 0,
        endIndex: 10,
      },
    ];
    const nerEntities: NerEntity[] = [
      { type: 'DATE', text: '2026-12-28', start: 15, end: 25, score: 0.86 },
      { type: 'ADDR', text: 'Unter den Linden 1', start: 30, end: 48, score: 0.84 },
      { type: 'ID', text: 'WVWZZZ1JZXW000001', start: 52, end: 69, score: 0.91 },
      { type: 'CONTACT', text: '030 5551234', start: 72, end: 83, score: 0.77 },
      { type: 'DATE', text: '1990-05-14', start: 0, end: 10, score: 0.92 },
    ];

    const result = reconcileTier1AndTier2(tier1Tokens, nerEntities);
    expect(result[0]).toMatchObject({ semanticCategory: 'date', status: 'tier2-only' });
    expect(result[1]).toMatchObject({ semanticCategory: 'address', status: 'tier2-only' });
    expect(result[2]).toMatchObject({ semanticCategory: 'identifier', status: 'tier2-only' });
    expect(result[3]).toMatchObject({ semanticCategory: 'contact', status: 'tier2-only' });
    expect(result[4]).toMatchObject({
      semanticCategory: 'date',
      status: 'reclassified',
      overlappingTier1Types: ['PERSON'],
      tier1Tokens: ['[PERSON_1]'],
    });
  });
});
