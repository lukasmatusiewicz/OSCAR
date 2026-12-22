import {
  maskDeterministicPii,
  TOKEN_PATTERN,
  type MaskedTokenSummary,
  type PIITokenMap,
  type PIIType,
} from '@oscar/shared';

/**
 * Result of deterministic client-side PII masking for offline fallback.
 */
export interface ClientPiiMaskResult {
  sanitizedText: string;
  hasPII: boolean;
  maskedFieldsCount: number;
  detectedTokens: MaskedTokenSummary[];
}

/**
 * Applies deterministic PII masking to raw memo text on the client by delegating
 * to `@oscar/shared` PiiDetector while preserving pre-detected token spans.
 *
 * @param rawContent Raw memo text entered by the user.
 * @param existingTokens Optional pre-detected PII token spans.
 * @returns Sanitized text and accurate PII telemetry.
 */
export function maskClientPii(
  rawContent: string,
  existingTokens: readonly PIITokenMap[] = [],
): ClientPiiMaskResult {
  const typeCounters: Partial<Record<PIIType, number>> = {};
  const detectedTokens: MaskedTokenSummary[] = existingTokens.map(({ token, type }) => {
    const match = token.match(/_(\d+)\]$/);
    const parsedIndex = match ? Number.parseInt(match[1], 10) : 1;
    const currentMax = typeCounters[type] ?? 0;
    if (parsedIndex > currentMax) {
      typeCounters[type] = parsedIndex;
    }
    return { token, type };
  });

  let workingText = rawContent;
  const sortedExisting = [...existingTokens].sort((a, b) => b.startIndex - a.startIndex);
  for (const tok of sortedExisting) {
    workingText =
      workingText.substring(0, tok.startIndex) + tok.token + workingText.substring(tok.endIndex);
  }

  let normalizedWorking = workingText.normalize('NFC');
  const existingTokenSpans: Array<{ start: number; end: number }> = [];
  const tokenRegex = new RegExp(TOKEN_PATTERN.source, TOKEN_PATTERN.flags);
  for (const m of normalizedWorking.matchAll(tokenRegex)) {
    if (m.index !== undefined) {
      existingTokenSpans.push({ start: m.index, end: m.index + m[0].length });
    }
  }

  // Client preview defense-in-depth: mask unvalidated 11-digit numbers explicitly labeled PESEL
  // before shared PHONE detection can misclassify them.
  const peselLabelRegex = /(?<=\bpesel\s*[:#-]?\s*)\d{11}\b/gi;
  const peselReplacements: Array<{ start: number; end: number; token: string }> = [];
  for (const m of normalizedWorking.matchAll(peselLabelRegex)) {
    if (m.index !== undefined) {
      const nextCount = (typeCounters.NATIONAL_ID ?? 0) + 1;
      typeCounters.NATIONAL_ID = nextCount;
      const token = `[NATIONAL_ID_${nextCount}]`;
      peselReplacements.push({ start: m.index, end: m.index + m[0].length, token });
      detectedTokens.push({ token, type: 'NATIONAL_ID' });
    }
  }
  for (let i = peselReplacements.length - 1; i >= 0; i--) {
    const rep = peselReplacements[i];
    normalizedWorking =
      normalizedWorking.substring(0, rep.start) + rep.token + normalizedWorking.substring(rep.end);
  }
  existingTokenSpans.length = 0;
  for (const m of normalizedWorking.matchAll(tokenRegex)) {
    if (m.index !== undefined) {
      existingTokenSpans.push({ start: m.index, end: m.index + m[0].length });
    }
  }

  const sharedResult = maskDeterministicPii(normalizedWorking);
  const remainingMatches = sharedResult.tokens.filter(
    (tok) =>
      !existingTokenSpans.some((span) => tok.startIndex < span.end && tok.endIndex > span.start),
  );

  const entityToToken = new Map<string, string>();
  const replacements: Array<{ start: number; end: number; token: string }> = [];

  for (const match of remainingMatches) {
    const key = `${match.type}:${match.originalValue.trim().toLowerCase()}`;
    let token = entityToToken.get(key);
    if (!token) {
      const nextCount = (typeCounters[match.type] ?? 0) + 1;
      typeCounters[match.type] = nextCount;
      token = `[${match.type}_${nextCount}]`;
      entityToToken.set(key, token);
    }
    replacements.push({ start: match.startIndex, end: match.endIndex, token });
    detectedTokens.push({ token, type: match.type });
  }

  let sanitizedText = normalizedWorking;
  const rtlReplacements = [...replacements].sort((a, b) => b.start - a.start);
  for (const rep of rtlReplacements) {
    sanitizedText =
      sanitizedText.substring(0, rep.start) + rep.token + sanitizedText.substring(rep.end);
  }

  return {
    sanitizedText,
    hasPII: detectedTokens.length > 0,
    maskedFieldsCount: detectedTokens.length,
    detectedTokens,
  };
}
