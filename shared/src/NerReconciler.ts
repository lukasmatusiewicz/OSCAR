import type { NerEntity, NerEntityType, PIITokenMap, PIIType } from './contracts.js';

export type NerReconciliationStatus = 'confirmed' | 'reclassified' | 'tier2-only';
export type NerSemanticCategory = 'person' | 'location' | 'organization' | 'misc';

export interface ReconciledNerEntity {
  entity: NerEntity;
  semanticCategory: NerSemanticCategory;
  status: NerReconciliationStatus;
  overlappingTier1Types: PIIType[];
  tier1Tokens: string[];
}

const NER_TYPE_TO_SEMANTIC_CATEGORY: Record<NerEntityType, NerSemanticCategory> = {
  PER: 'person',
  LOC: 'location',
  ORG: 'organization',
  MISC: 'misc',
};

function spansOverlap(
  entityStart: number,
  entityEnd: number,
  tokenStart: number,
  tokenEnd: number,
): boolean {
  return entityStart < tokenEnd && tokenStart < entityEnd;
}

/**
 * Reconciles Tier-2 ONNX NER entities against Tier-1 deterministic PII token spans.
 *
 * Overlap rules:
 * - No overlapping Tier-1 token -> `'tier2-only'`
 * - `LOC` overlapping `PERSON` (e.g., multi-word city falsely tagged as `PERSON`) -> `'reclassified'`
 * - `PER` overlapping `PERSON` -> `'confirmed'`
 * - `LOC` overlapping `ADDRESS` -> `'confirmed'`
 * - Any other overlap -> `'reclassified'`
 */
export function reconcileTier1AndTier2(
  tier1Tokens: readonly PIITokenMap[],
  nerEntities: readonly NerEntity[],
): ReconciledNerEntity[] {
  return nerEntities.map((entity) => {
    const overlapping = tier1Tokens.filter((token) =>
      spansOverlap(entity.start, entity.end, token.startIndex, token.endIndex),
    );

    const overlappingTier1Types: PIIType[] = [];
    const matchedTokens: string[] = [];

    for (const token of overlapping) {
      if (!overlappingTier1Types.includes(token.type)) {
        overlappingTier1Types.push(token.type);
      }
      if (!matchedTokens.includes(token.token)) {
        matchedTokens.push(token.token);
      }
    }

    let status: NerReconciliationStatus;
    if (overlapping.length === 0) {
      status = 'tier2-only';
    } else if (entity.type === 'LOC' && overlappingTier1Types.includes('PERSON')) {
      status = 'reclassified';
    } else if (
      (entity.type === 'PER' && overlappingTier1Types.includes('PERSON')) ||
      (entity.type === 'LOC' && overlappingTier1Types.includes('ADDRESS'))
    ) {
      status = 'confirmed';
    } else {
      status = 'reclassified';
    }

    return {
      entity,
      semanticCategory: NER_TYPE_TO_SEMANTIC_CATEGORY[entity.type],
      status,
      overlappingTier1Types,
      tier1Tokens: matchedTokens,
    };
  });
}
