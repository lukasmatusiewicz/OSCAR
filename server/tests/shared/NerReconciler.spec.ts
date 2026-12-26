import { describe, expect, it } from 'vitest';
import {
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
  it('accepts valid NER entity types and rejects unsupported types', () => {
    for (const type of ['PER', 'LOC', 'ORG', 'MISC'] as const) {
      expect(NerEntityTypeSchema.safeParse(type).success).toBe(true);
    }
    expect(NerEntityTypeSchema.safeParse('PERSON').success).toBe(false);
    expect(NerEntityTypeSchema.safeParse('DATE').success).toBe(false);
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
});
