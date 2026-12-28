import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  maskDeterministicPii,
  reconcileTier1AndTier2,
  rehydrateTokens,
  TOKEN_PATTERN,
  type NerEntityType,
  type NerWorkerResponse,
  type PIIType,
  type NerReconciliationStatus,
} from '@oscar/shared';
import {
  analyzeWithTier2Ner,
  isNerWorkerConfigured,
  NerWorkerError,
} from '../services/NerWorkerClient';

const PII_CATEGORIES: readonly { type: PIIType; label: string }[] = [
  { type: 'SECRET_KEY', label: 'Secret Key' },
  { type: 'IBAN', label: 'IBAN' },
  { type: 'NATIONAL_ID', label: 'National ID' },
  { type: 'HEALTH_DATA', label: 'Health Data' },
  { type: 'CUSTOMER_ID', label: 'Customer ID' },
  { type: 'EMAIL', label: 'Email' },
  { type: 'PHONE', label: 'Phone' },
  { type: 'AMOUNT_MONEY', label: 'Amount' },
  { type: 'PERSON', label: 'Person' },
  { type: 'ADDRESS', label: 'Address' },
];

const CATEGORY_LABELS: Record<PIIType, string> = PII_CATEGORIES.reduce(
  (acc, item) => {
    acc[item.type] = item.label;
    return acc;
  },
  {} as Record<PIIType, string>,
);

const TIER2_DEBOUNCE_MS = 600;

const ML_TOKEN_PATTERN = /\[ML_(?:PER|LOC|ORG|ADDR|DATE|ID|CONTACT|MISC)_\d+\]/g;
const COMBINED_TOKEN_PATTERN = new RegExp(
  `${TOKEN_PATTERN.source}|${ML_TOKEN_PATTERN.source}`,
  'g',
);

interface Tier2OverlayToken {
  token: string;
  nerType: NerEntityType;
  originalValue: string;
  startIndex: number;
  endIndex: number;
  score: number;
}

interface Tier2OverlayResult {
  maskedText: string;
  overlayTokens: Tier2OverlayToken[];
  combinedTokenMap: Map<string, string>;
  mlTypeByToken: Map<string, NerEntityType>;
}

interface MaskedSegment {
  kind: 'text' | 'token' | 'ml-token';
  value: string;
  tokenType?: PIIType;
  nerType?: NerEntityType;
}

function spansOverlap(startA: number, endA: number, startB: number, endB: number): boolean {
  return startA < endB && startB < endA;
}

function buildTier2Overlay(
  inputText: string,
  tier1SanitizedText: string,
  tier1Tokens: ReturnType<typeof maskDeterministicPii>['tokens'],
  tier1TokenMap: Map<string, string>,
  tier2Enabled: boolean,
  tier2Result: NerWorkerResponse | null,
): Tier2OverlayResult {
  const emptyMlMap = new Map<string, NerEntityType>();
  if (!tier2Enabled || !tier2Result || !inputText) {
    return {
      maskedText: tier1SanitizedText,
      overlayTokens: [],
      combinedTokenMap: tier1TokenMap,
      mlTypeByToken: emptyMlMap,
    };
  }

  const reservedTokens = new Set<string>();
  for (const match of inputText.matchAll(new RegExp(ML_TOKEN_PATTERN.source, 'g'))) {
    reservedTokens.add(match[0]);
  }

  const occupiedSpans = tier1Tokens.map((t) => ({ start: t.startIndex, end: t.endIndex }));
  const sortedEntities = [...tier2Result.entities].sort((a, b) =>
    a.start !== b.start ? a.start - b.start : b.score - a.score,
  );

  const counters: Partial<Record<NerEntityType, number>> = {};
  const overlayTokens: Tier2OverlayToken[] = [];

  for (const entity of sortedEntities) {
    if (entity.start < 0 || entity.end <= entity.start || entity.end > inputText.length) {
      continue;
    }
    const overlaps = occupiedSpans.some((span) =>
      spansOverlap(entity.start, entity.end, span.start, span.end),
    );
    if (overlaps) {
      continue;
    }

    let nextIndex = (counters[entity.type] ?? 0) + 1;
    let candidate = `[ML_${entity.type}_${nextIndex}]`;
    while (reservedTokens.has(candidate)) {
      nextIndex += 1;
      candidate = `[ML_${entity.type}_${nextIndex}]`;
    }
    counters[entity.type] = nextIndex;
    reservedTokens.add(candidate);
    occupiedSpans.push({ start: entity.start, end: entity.end });

    overlayTokens.push({
      token: candidate,
      nerType: entity.type,
      originalValue: inputText.slice(entity.start, entity.end),
      startIndex: entity.start,
      endIndex: entity.end,
      score: entity.score,
    });
  }

  if (overlayTokens.length === 0) {
    return {
      maskedText: tier1SanitizedText,
      overlayTokens: [],
      combinedTokenMap: tier1TokenMap,
      mlTypeByToken: emptyMlMap,
    };
  }

  const allReplacements = [
    ...tier1Tokens.map((t) => ({
      startIndex: t.startIndex,
      endIndex: t.endIndex,
      token: t.token,
    })),
    ...overlayTokens.map((t) => ({
      startIndex: t.startIndex,
      endIndex: t.endIndex,
      token: t.token,
    })),
  ].sort((a, b) => b.startIndex - a.startIndex);

  let maskedText = inputText;
  for (const item of allReplacements) {
    maskedText =
      maskedText.slice(0, item.startIndex) + item.token + maskedText.slice(item.endIndex);
  }

  const combinedTokenMap = new Map<string, string>(tier1TokenMap);
  const mlTypeByToken = new Map<string, NerEntityType>();
  for (const item of overlayTokens) {
    combinedTokenMap.set(item.token, item.originalValue);
    mlTypeByToken.set(item.token, item.nerType);
  }

  return { maskedText, overlayTokens, combinedTokenMap, mlTypeByToken };
}

function getTokenChipStyle(type: PIIType | undefined): React.CSSProperties {
  if (type === 'SECRET_KEY' || type === 'HEALTH_DATA' || type === 'NATIONAL_ID') {
    return {
      backgroundColor: 'var(--oscar-danger-bg)',
      border: '1px solid var(--oscar-danger-border)',
      color: 'var(--oscar-danger-text)',
    };
  }
  if (type === 'IBAN' || type === 'CUSTOMER_ID' || type === 'AMOUNT_MONEY') {
    return {
      backgroundColor: 'var(--oscar-warning-bg)',
      border: '1px solid var(--oscar-warning-border)',
      color: 'var(--oscar-warning-text)',
    };
  }
  return {
    backgroundColor: 'var(--oscar-info-bg)',
    border: '1px solid var(--oscar-info-border)',
    color: 'var(--oscar-info-text)',
  };
}

function splitSanitizedText(
  sanitizedText: string,
  tokenTypeByToken: Map<string, PIIType>,
  mlTypeByToken: Map<string, NerEntityType>,
): MaskedSegment[] {
  if (!sanitizedText) {
    return [];
  }

  const segments: MaskedSegment[] = [];
  const regex = new RegExp(COMBINED_TOKEN_PATTERN.source, 'g');
  let lastIndex = 0;

  for (const match of sanitizedText.matchAll(regex)) {
    const matchIndex = match.index;
    if (matchIndex === undefined) {
      continue;
    }
    const tokenText = match[0];
    const tokenType = tokenTypeByToken.get(tokenText);
    const nerType = mlTypeByToken.get(tokenText);
    if (!tokenType && !nerType) {
      continue;
    }

    if (matchIndex > lastIndex) {
      segments.push({
        kind: 'text',
        value: sanitizedText.slice(lastIndex, matchIndex),
      });
    }

    if (tokenType) {
      segments.push({
        kind: 'token',
        value: tokenText,
        tokenType,
      });
    } else {
      segments.push({
        kind: 'ml-token',
        value: tokenText,
        nerType,
      });
    }
    lastIndex = matchIndex + tokenText.length;
  }

  if (lastIndex < sanitizedText.length) {
    segments.push({
      kind: 'text',
      value: sanitizedText.slice(lastIndex),
    });
  }

  return segments;
}

function formatDurationSeconds(durationMs: number): string {
  if (durationMs < 50) {
    return '< 0.1 s';
  }
  const roundedTenths = Math.round(durationMs / 100) / 10;
  return `${roundedTenths.toFixed(1)} s`;
}

function getReconciliationBadgeStyle(status: NerReconciliationStatus): React.CSSProperties {
  if (status === 'confirmed') {
    return {
      backgroundColor: 'var(--oscar-success-bg)',
      border: '1px solid var(--oscar-success-border)',
      color: 'var(--oscar-success-text)',
    };
  }
  if (status === 'reclassified') {
    return {
      backgroundColor: 'var(--oscar-warning-bg)',
      border: '1px solid var(--oscar-warning-border)',
      color: 'var(--oscar-warning-text)',
    };
  }
  return {
    backgroundColor: 'var(--oscar-info-bg)',
    border: '1px solid var(--oscar-info-border)',
    color: 'var(--oscar-info-text)',
  };
}

/**
 * Local-only side-by-side Privacy Lab inspector.
 * Executes Tier-1 deterministic PII detection and round-trip rehydration purely in browser memory
 * with zero automatic network calls, zero persistence, and zero session-key requirements.
 * Optional Tier-2 ONNX NER inspection runs automatically when the top toggle switch is ON
 * (debounced on input changes) and only when configured via `VITE_NER_WORKER_URL`.
 */
export const PrivacyLabView: React.FC = () => {
  const [inputText, setInputText] = useState<string>('');
  const [showRehydration, setShowRehydration] = useState<boolean>(false);
  const [tier2Enabled, setTier2Enabled] = useState<boolean>(false);
  const [tier2Loading, setTier2Loading] = useState<boolean>(false);
  const [tier2Result, setTier2Result] = useState<NerWorkerResponse | null>(null);
  const [tier2Error, setTier2Error] = useState<string | null>(null);
  const tier2AbortRef = useRef<AbortController | null>(null);
  const tier2DebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const nerWorkerConfigured = isNerWorkerConfigured();

  const clearTier2Debounce = useCallback(() => {
    if (tier2DebounceRef.current !== null) {
      clearTimeout(tier2DebounceRef.current);
      tier2DebounceRef.current = null;
    }
  }, []);

  const abortInFlightTier2 = useCallback(() => {
    clearTier2Debounce();
    if (tier2AbortRef.current) {
      tier2AbortRef.current.abort();
      tier2AbortRef.current = null;
    }
  }, [clearTier2Debounce]);

  useEffect(() => {
    return () => {
      abortInFlightTier2();
    };
  }, [abortInFlightTier2]);

  const result = useMemo(() => maskDeterministicPii(inputText), [inputText]);

  const reconciledEntities = useMemo(
    () => (tier2Result ? reconcileTier1AndTier2(result.tokens, tier2Result.entities) : []),
    [result.tokens, tier2Result],
  );

  const { tokenMap, tokenTypeByToken, countsByType } = useMemo(() => {
    const map = new Map<string, string>();
    const typeMap = new Map<string, PIIType>();
    const counts: Record<PIIType, number> = {
      SECRET_KEY: 0,
      IBAN: 0,
      NATIONAL_ID: 0,
      HEALTH_DATA: 0,
      CUSTOMER_ID: 0,
      EMAIL: 0,
      PHONE: 0,
      AMOUNT_MONEY: 0,
      PERSON: 0,
      ADDRESS: 0,
    };

    for (const token of result.tokens) {
      if (!map.has(token.token)) {
        map.set(token.token, token.originalValue);
      }
      if (!typeMap.has(token.token)) {
        typeMap.set(token.token, token.type);
      }
      counts[token.type] += 1;
    }

    return { tokenMap: map, tokenTypeByToken: typeMap, countsByType: counts };
  }, [result.tokens]);

  const tier2Overlay = useMemo(
    () =>
      buildTier2Overlay(
        inputText,
        result.sanitizedText,
        result.tokens,
        tokenMap,
        tier2Enabled,
        tier2Result,
      ),
    [inputText, result.sanitizedText, result.tokens, tokenMap, tier2Enabled, tier2Result],
  );

  const tier2AddedCount = tier2Overlay.overlayTokens.length;
  const totalMaskedCount = result.tokenCount + tier2AddedCount;

  const maskedSegments = useMemo(
    () => splitSanitizedText(tier2Overlay.maskedText, tokenTypeByToken, tier2Overlay.mlTypeByToken),
    [tier2Overlay.maskedText, tokenTypeByToken, tier2Overlay.mlTypeByToken],
  );

  const rehydratedText = useMemo(() => {
    if (!showRehydration) {
      return '';
    }
    if (tier2AddedCount === 0) {
      return rehydrateTokens(result.sanitizedText, tokenMap);
    }
    const normalizedMap = new Map<string, string>(
      Array.from(tier2Overlay.combinedTokenMap.entries()).map(([k, v]) => [k.normalize('NFKC'), v]),
    );
    const pattern = new RegExp(COMBINED_TOKEN_PATTERN.source, 'g');
    return tier2Overlay.maskedText.replace(pattern, (match) => {
      const cleartext = normalizedMap.get(match.normalize('NFKC'));
      return cleartext === undefined ? match : cleartext;
    });
  }, [
    showRehydration,
    tier2AddedCount,
    result.sanitizedText,
    tokenMap,
    tier2Overlay.combinedTokenMap,
    tier2Overlay.maskedText,
  ]);

  const isExactRoundTrip = rehydratedText === inputText;

  const runTier2Analysis = async (textToAnalyze: string) => {
    if (!nerWorkerConfigured || textToAnalyze.trim().length === 0) {
      return;
    }

    abortInFlightTier2();
    const controller = new AbortController();
    tier2AbortRef.current = controller;

    setTier2Loading(true);
    setTier2Error(null);
    setTier2Result(null);

    try {
      const response = await analyzeWithTier2Ner(textToAnalyze, { signal: controller.signal });
      if (tier2AbortRef.current === controller && !controller.signal.aborted) {
        setTier2Result(response);
      }
    } catch (error: unknown) {
      if (controller.signal.aborted) {
        return;
      }
      if (error instanceof NerWorkerError) {
        setTier2Error(error.message);
      } else if (error instanceof Error && error.message.trim().length > 0) {
        setTier2Error(error.message);
      } else {
        setTier2Error('Tier-2 NER analysis failed. Please try again.');
      }
    } finally {
      if (tier2AbortRef.current === controller) {
        tier2AbortRef.current = null;
        setTier2Loading(false);
      }
    }
  };

  const handleInputChange = (nextValue: string) => {
    abortInFlightTier2();
    setTier2Loading(false);
    setTier2Result(null);
    setTier2Error(null);
    setInputText(nextValue);

    if (tier2Enabled && nerWorkerConfigured && nextValue.trim().length > 0) {
      tier2DebounceRef.current = setTimeout(() => {
        tier2DebounceRef.current = null;
        void runTier2Analysis(nextValue);
      }, TIER2_DEBOUNCE_MS);
    }
  };

  const handleClear = () => {
    abortInFlightTier2();
    setTier2Loading(false);
    setTier2Result(null);
    setTier2Error(null);
    setInputText('');
    setShowRehydration(false);
  };

  const handleToggleTier2 = () => {
    if (!nerWorkerConfigured) {
      return;
    }
    if (tier2Enabled) {
      setTier2Enabled(false);
      abortInFlightTier2();
      setTier2Loading(false);
      setTier2Result(null);
      setTier2Error(null);
      return;
    }
    setTier2Enabled(true);
    if (inputText.trim().length > 0) {
      void runTier2Analysis(inputText);
    }
  };

  return (
    <div data-testid="privacy-lab-view" className="oscar-privacy-lab">
      <header
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: '0.5rem',
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '0.75rem',
          }}
        >
          <h2
            style={{
              margin: 0,
              fontSize: '1.35rem',
              fontWeight: 700,
              color: 'var(--oscar-text)',
            }}
          >
            Privacy Lab — Local PII Masking Inspector
          </h2>
          <span
            style={{
              fontSize: '0.75rem',
              fontWeight: 600,
              padding: '0.25rem 0.65rem',
              borderRadius: '9999px',
              backgroundColor: tier2Enabled ? 'var(--oscar-success-bg)' : 'var(--oscar-info-bg)',
              border: `1px solid ${
                tier2Enabled ? 'var(--oscar-success-border)' : 'var(--oscar-info-border)'
              }`,
              color: tier2Enabled ? 'var(--oscar-success-text)' : 'var(--oscar-info-text)',
            }}
          >
            {tier2Enabled
              ? 'Tier-1 Local + Tier-2 ONNX NER'
              : 'In-Browser Only • Zero Network Requests'}
          </span>
        </div>

        {/* Tier-2 Overlay Toggle Bar */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '0.75rem',
            padding: '0.65rem 0.9rem',
            borderRadius: '8px',
            backgroundColor: 'var(--oscar-surface)',
            border: '1px solid var(--oscar-border-strong)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap' }}>
            <button
              type="button"
              role="switch"
              id="tier2-toggle-switch"
              data-testid="tier2-toggle-switch"
              aria-checked={tier2Enabled}
              aria-label="Apply Tier-2 (GLiNER ONNX)"
              disabled={!nerWorkerConfigured}
              onClick={handleToggleTier2}
              style={{
                position: 'relative',
                display: 'inline-flex',
                alignItems: 'center',
                width: '2.5rem',
                height: '1.375rem',
                padding: '0.125rem',
                borderRadius: '9999px',
                border: `1px solid ${
                  tier2Enabled ? 'var(--oscar-primary)' : 'var(--oscar-border-strong)'
                }`,
                backgroundColor: tier2Enabled
                  ? 'var(--oscar-primary)'
                  : 'var(--oscar-surface-elevated)',
                cursor: nerWorkerConfigured ? 'pointer' : 'not-allowed',
                opacity: nerWorkerConfigured ? 1 : 0.6,
                transition: 'background-color 0.15s ease, border-color 0.15s ease',
                flexShrink: 0,
              }}
            >
              <span
                aria-hidden="true"
                style={{
                  width: '1rem',
                  height: '1rem',
                  borderRadius: '9999px',
                  backgroundColor: tier2Enabled
                    ? 'var(--oscar-primary-text)'
                    : 'var(--oscar-text-muted)',
                  transform: tier2Enabled ? 'translateX(1.125rem)' : 'translateX(0)',
                  transition: 'transform 0.15s ease',
                }}
              />
            </button>
            <label
              htmlFor="tier2-toggle-switch"
              style={{
                fontSize: '0.875rem',
                fontWeight: 600,
                color: nerWorkerConfigured ? 'var(--oscar-text)' : 'var(--oscar-text-muted)',
                cursor: nerWorkerConfigured ? 'pointer' : 'not-allowed',
              }}
            >
              Apply Tier-2 (GLiNER ONNX)
            </label>
            {tier2Loading && (
              <span
                role="status"
                aria-live="polite"
                data-testid="tier2-toggle-loading"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.35rem',
                  fontSize: '0.75rem',
                  fontWeight: 600,
                  padding: '0.15rem 0.5rem',
                  borderRadius: '9999px',
                  backgroundColor: 'var(--oscar-info-bg)',
                  border: '1px solid var(--oscar-info-border)',
                  color: 'var(--oscar-info-text)',
                }}
              >
                <svg
                  width="12"
                  height="12"
                  viewBox="0 0 24 24"
                  fill="none"
                  aria-hidden="true"
                  style={{ flexShrink: 0 }}
                >
                  <circle
                    cx="12"
                    cy="12"
                    r="9"
                    stroke="currentColor"
                    strokeOpacity="0.25"
                    strokeWidth="3"
                  />
                  <path
                    d="M21 12a9 9 0 0 0-9-9"
                    stroke="currentColor"
                    strokeWidth="3"
                    strokeLinecap="round"
                  >
                    <animateTransform
                      attributeName="transform"
                      type="rotate"
                      from="0 12 12"
                      to="360 12 12"
                      dur="0.8s"
                      repeatCount="indefinite"
                    />
                  </path>
                </svg>
                Analyzing…
              </span>
            )}
            {!nerWorkerConfigured && (
              <span
                data-testid="tier2-toggle-disabled-note"
                style={{
                  fontSize: '0.75rem',
                  color: 'var(--oscar-text-muted)',
                }}
              >
                (Unavailable: <code>VITE_NER_WORKER_URL</code> not set)
              </span>
            )}
          </div>
          <span style={{ fontSize: '0.75rem', color: 'var(--oscar-text-muted)' }}>
            {tier2Enabled
              ? 'Overlays non-overlapping Tier-2 ML spans onto Live Masked Output.'
              : 'OFF (default): pure local Tier-1 masking with zero network requests.'}
          </span>
        </div>

        <div
          role="note"
          data-testid="tier1-scope-disclosure"
          style={{
            padding: '0.85rem 1rem',
            borderRadius: '8px',
            backgroundColor: 'var(--oscar-surface-muted)',
            border: '1px solid var(--oscar-border-strong)',
            color: 'var(--oscar-text-muted)',
            fontSize: '0.875rem',
            lineHeight: 1.5,
          }}
        >
          <strong style={{ color: 'var(--oscar-text)' }}>Tier-1 Rule-Based Detector Scope:</strong>{' '}
          Automatic inspection runs locally in browser memory using the Tier-1 rule-based detector
          only (zero automatic network requests, zero persistence). Lowercase names and standalone
          first names without context may not be caught; optional Tier-2 GLiNER multilingual
          zero-shot ONNX NER (v2.0) runs only when the Tier-2 toggle above is enabled and
          configured.
        </div>
      </header>

      {/* Compact Tier-1 (Rule-Based) 10-Category PII Counter Bar */}
      <section
        aria-labelledby="privacy-lab-breakdown-heading"
        data-testid="tier1-breakdown-section"
        style={{
          backgroundColor: 'var(--oscar-surface)',
          border: '1px solid var(--oscar-border-strong)',
          borderRadius: '10px',
          padding: '0.6rem 0.85rem',
          display: 'flex',
          flexDirection: 'column',
          gap: '0.5rem',
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '0.5rem',
          }}
        >
          <h3
            id="privacy-lab-breakdown-heading"
            style={{
              margin: 0,
              fontSize: '0.8125rem',
              fontWeight: 600,
              color: 'var(--oscar-text-muted)',
            }}
          >
            Tier-1 (Rule-Based) — 10-Category PII Counter Breakdown
          </h3>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
            <span
              data-testid="metric-total"
              style={{
                fontSize: '0.8125rem',
                fontWeight: 700,
                padding: '0.15rem 0.55rem',
                borderRadius: '9999px',
                backgroundColor: 'var(--oscar-surface-muted)',
                border: '1px solid var(--oscar-border-strong)',
                color: 'var(--oscar-text)',
              }}
            >
              Total: {result.tokenCount}
            </span>
            {tier2AddedCount > 0 && (
              <>
                <span
                  data-testid="metric-tier1-count"
                  style={{
                    fontSize: '0.75rem',
                    fontWeight: 600,
                    padding: '0.15rem 0.5rem',
                    borderRadius: '9999px',
                    backgroundColor: 'var(--oscar-info-bg)',
                    border: '1px solid var(--oscar-info-border)',
                    color: 'var(--oscar-info-text)',
                  }}
                >
                  Tier-1: {result.tokenCount}
                </span>
                <span
                  data-testid="metric-tier2-added"
                  style={{
                    fontSize: '0.75rem',
                    fontWeight: 600,
                    padding: '0.15rem 0.5rem',
                    borderRadius: '9999px',
                    backgroundColor: 'var(--oscar-success-bg)',
                    border: '1px dashed var(--oscar-success-border)',
                    color: 'var(--oscar-success-text)',
                  }}
                >
                  Tier-2: +{tier2AddedCount}
                </span>
              </>
            )}
          </div>
        </div>

        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: '0.4rem',
            alignItems: 'center',
          }}
        >
          {PII_CATEGORIES.map(({ type, label }) => {
            const count = countsByType[type];
            const isActive = count > 0;
            return (
              <div
                key={type}
                data-testid={`metric-${type.toLowerCase()}`}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.35rem',
                  padding: '0.2rem 0.55rem',
                  borderRadius: '9999px',
                  border: `1px solid ${
                    isActive ? 'var(--oscar-info-border)' : 'var(--oscar-border)'
                  }`,
                  backgroundColor: isActive ? 'var(--oscar-info-bg)' : 'var(--oscar-surface-muted)',
                  fontSize: '0.75rem',
                  lineHeight: 1.2,
                  opacity: isActive ? 1 : 0.72,
                }}
              >
                <span
                  style={{
                    fontWeight: isActive ? 600 : 500,
                    color: isActive ? 'var(--oscar-info-text)' : 'var(--oscar-text-muted)',
                  }}
                >
                  {label}
                </span>
                <span
                  style={{
                    fontWeight: 700,
                    fontVariantNumeric: 'tabular-nums',
                    color: isActive ? 'var(--oscar-info-text)' : 'var(--oscar-text-subtle)',
                  }}
                >
                  {count}
                </span>
              </div>
            );
          })}
        </div>
      </section>

      <div className="oscar-privacy-lab-grid">
        {/* Left Pane: Editable Input */}
        <section
          aria-labelledby="privacy-lab-input-label"
          style={{
            backgroundColor: 'var(--oscar-surface)',
            border: '1px solid var(--oscar-border-strong)',
            borderRadius: '10px',
            padding: '1rem',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.75rem',
            minWidth: 0,
          }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '0.5rem',
            }}
          >
            <label
              id="privacy-lab-input-label"
              htmlFor="privacy-lab-input"
              style={{
                fontWeight: 600,
                fontSize: '0.9375rem',
                color: 'var(--oscar-text)',
              }}
            >
              Input Text (Stays Local)
            </label>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
              <span
                data-testid="privacy-lab-char-count"
                style={{ fontSize: '0.8125rem', color: 'var(--oscar-text-muted)' }}
              >
                {inputText.length} characters
              </span>
              <button
                type="button"
                data-testid="privacy-lab-clear-btn"
                onClick={handleClear}
                disabled={inputText.length === 0}
                style={{
                  padding: '0.35rem 0.75rem',
                  fontSize: '0.8125rem',
                  fontWeight: 600,
                  borderRadius: '6px',
                  border: '1px solid var(--oscar-border-strong)',
                  backgroundColor: 'var(--oscar-surface-muted)',
                  color: 'var(--oscar-text)',
                  cursor: inputText.length === 0 ? 'not-allowed' : 'pointer',
                  opacity: inputText.length === 0 ? 0.55 : 1,
                }}
              >
                Clear
              </button>
            </div>
          </div>

          <textarea
            id="privacy-lab-input"
            data-testid="privacy-lab-input"
            value={inputText}
            onChange={(event) => handleInputChange(event.target.value)}
            placeholder="Paste or type sample text to inspect Tier-1 masking locally..."
            rows={6}
            style={{
              width: '100%',
              minHeight: '160px',
              resize: 'vertical',
              padding: '0.75rem',
              borderRadius: '8px',
              border: '1px solid var(--oscar-border-strong)',
              backgroundColor: 'var(--oscar-surface-muted)',
              color: 'var(--oscar-text)',
              fontSize: '0.9375rem',
              lineHeight: 1.55,
            }}
          />
        </section>

        {/* Right Pane: Live Masked Output */}
        <section
          aria-labelledby="privacy-lab-output-heading"
          style={{
            backgroundColor: 'var(--oscar-surface)',
            border: '1px solid var(--oscar-border-strong)',
            borderRadius: '10px',
            padding: '1rem',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.75rem',
            minWidth: 0,
          }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '0.5rem',
              flexWrap: 'wrap',
            }}
          >
            <h3
              id="privacy-lab-output-heading"
              style={{
                margin: 0,
                fontWeight: 600,
                fontSize: '0.9375rem',
                color: 'var(--oscar-text)',
              }}
            >
              Live Masked Output
            </h3>
            <span
              style={{
                fontSize: '0.8125rem',
                fontWeight: 600,
                padding: '0.2rem 0.55rem',
                borderRadius: '9999px',
                backgroundColor:
                  totalMaskedCount > 0 ? 'var(--oscar-warning-bg)' : 'var(--oscar-success-bg)',
                border: `1px solid ${
                  totalMaskedCount > 0
                    ? 'var(--oscar-warning-border)'
                    : 'var(--oscar-success-border)'
                }`,
                color:
                  totalMaskedCount > 0 ? 'var(--oscar-warning-text)' : 'var(--oscar-success-text)',
              }}
            >
              {tier2AddedCount > 0
                ? `${totalMaskedCount} tokens masked (${result.tokenCount} Tier-1, +${tier2AddedCount} Tier-2)`
                : `${result.tokenCount} ${result.tokenCount === 1 ? 'token' : 'tokens'} masked`}
            </span>
          </div>

          <div
            data-testid="privacy-lab-masked-output"
            aria-live="polite"
            style={{
              flex: 1,
              minHeight: '160px',
              padding: '0.75rem',
              borderRadius: '8px',
              border: '1px solid var(--oscar-border)',
              backgroundColor: 'var(--oscar-surface-muted)',
              color: 'var(--oscar-text)',
              fontSize: '0.9375rem',
              lineHeight: 1.65,
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
              overflowWrap: 'anywhere',
              userSelect: 'text',
            }}
          >
            {inputText.length === 0 ? (
              <span style={{ color: 'var(--oscar-text-muted)' }}>
                Masked output will appear here as you type.
              </span>
            ) : (
              maskedSegments.map((segment, index) => {
                if (segment.kind === 'token') {
                  const typeLabel = segment.tokenType
                    ? CATEGORY_LABELS[segment.tokenType]
                    : 'Masked';
                  return (
                    <mark
                      key={`${segment.value}-${index}`}
                      role="note"
                      aria-label={`${segment.value} (${typeLabel})`}
                      style={{
                        ...getTokenChipStyle(segment.tokenType),
                        display: 'inline',
                        padding: '0.1rem 0.4rem',
                        borderRadius: '4px',
                        fontFamily:
                          'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
                        fontSize: '0.85em',
                        fontWeight: 600,
                      }}
                    >
                      {segment.value}
                    </mark>
                  );
                }
                if (segment.kind === 'ml-token') {
                  const nerLabel = segment.nerType ?? 'ML';
                  return (
                    <mark
                      key={`${segment.value}-${index}`}
                      role="note"
                      data-testid="tier2-overlay-token"
                      aria-label={`${segment.value} (Tier-2 ${nerLabel})`}
                      style={{
                        backgroundColor: 'var(--oscar-success-bg)',
                        border: '1px dashed var(--oscar-success-border)',
                        color: 'var(--oscar-success-text)',
                        display: 'inline',
                        padding: '0.1rem 0.4rem',
                        borderRadius: '4px',
                        fontFamily:
                          'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
                        fontSize: '0.85em',
                        fontWeight: 600,
                      }}
                    >
                      {segment.value}
                    </mark>
                  );
                }
                return <React.Fragment key={`text-${index}`}>{segment.value}</React.Fragment>;
              })
            )}
          </div>
        </section>
      </div>

      {/* Verify Rehydration Controls & Panel */}
      <section
        aria-label="Rehydration verification"
        style={{
          backgroundColor: 'var(--oscar-surface)',
          border: '1px solid var(--oscar-border-strong)',
          borderRadius: '10px',
          padding: '1rem',
          display: 'flex',
          flexDirection: 'column',
          gap: '0.75rem',
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '0.75rem',
          }}
        >
          <div>
            <h3
              style={{
                margin: 0,
                fontSize: '0.9375rem',
                fontWeight: 600,
                color: 'var(--oscar-text)',
              }}
            >
              Round-Trip Rehydration Check
            </h3>
            <p
              style={{
                margin: '0.2rem 0 0',
                fontSize: '0.8125rem',
                color: 'var(--oscar-text-muted)',
              }}
            >
              Verifies that restoring masked tokens in browser memory reconstructs the exact input
              string.
            </p>
          </div>
          <button
            type="button"
            data-testid="verify-rehydration-toggle"
            aria-pressed={showRehydration}
            onClick={() => setShowRehydration((prev) => !prev)}
            style={{
              padding: '0.45rem 0.9rem',
              fontSize: '0.875rem',
              fontWeight: 600,
              borderRadius: '6px',
              border: `1px solid ${showRehydration ? 'var(--oscar-primary-active)' : 'var(--oscar-border-strong)'}`,
              backgroundColor: showRehydration
                ? 'var(--oscar-primary-active)'
                : 'var(--oscar-surface-muted)',
              color: showRehydration ? 'var(--oscar-primary-text)' : 'var(--oscar-text)',
              cursor: 'pointer',
            }}
          >
            Verify Rehydration
          </button>
        </div>

        {showRehydration && (
          <div
            data-testid="rehydration-verification-panel"
            role="status"
            aria-live="polite"
            style={{
              padding: '0.85rem 1rem',
              borderRadius: '8px',
              backgroundColor: isExactRoundTrip
                ? 'var(--oscar-success-bg)'
                : 'var(--oscar-danger-bg)',
              border: `1px solid ${
                isExactRoundTrip ? 'var(--oscar-success-border)' : 'var(--oscar-danger-border)'
              }`,
              color: isExactRoundTrip ? 'var(--oscar-success-text)' : 'var(--oscar-danger-text)',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.5rem',
            }}
          >
            <strong style={{ fontSize: '0.875rem' }}>
              {isExactRoundTrip
                ? 'PASS — Exact match: rehydrated output equals input.'
                : 'FAIL — Mismatch detected between rehydrated output and input.'}
            </strong>
            <div
              style={{
                padding: '0.6rem 0.75rem',
                borderRadius: '6px',
                backgroundColor: 'var(--oscar-surface)',
                border: '1px solid var(--oscar-border)',
                color: 'var(--oscar-text)',
                fontSize: '0.875rem',
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
                overflowWrap: 'anywhere',
              }}
            >
              {rehydratedText || '(empty input)'}
            </div>
          </div>
        )}
      </section>

      {/* Optional Tier-2 ONNX NER Comparison */}
      <section
        aria-labelledby="privacy-lab-tier2-heading"
        data-testid="tier2-ner-section"
        style={{
          backgroundColor: 'var(--oscar-surface)',
          border: '1px solid var(--oscar-border-strong)',
          borderRadius: '10px',
          padding: '1rem',
          display: 'flex',
          flexDirection: 'column',
          gap: '0.85rem',
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '0.75rem',
          }}
        >
          <div>
            <h3
              id="privacy-lab-tier2-heading"
              style={{
                margin: 0,
                fontSize: '0.9375rem',
                fontWeight: 600,
                color: 'var(--oscar-text)',
              }}
            >
              Tier-2 GLiNER Multilingual Zero-Shot ONNX NER (Optional)
            </h3>
            <p
              style={{
                margin: '0.2rem 0 0',
                fontSize: '0.8125rem',
                color: 'var(--oscar-text-muted)',
              }}
            >
              Compares local Tier-1 rule-based tokens against optional server-side GLiNER
              multilingual zero-shot ONNX NER (PER, LOC, ORG, ADDR, DATE, ID, CONTACT, MISC). No
              encryption key is attached to worker requests.
            </p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            {tier2Loading && (
              <button
                type="button"
                data-testid="tier2-ner-cancel-btn"
                onClick={() => {
                  abortInFlightTier2();
                  setTier2Loading(false);
                }}
                style={{
                  padding: '0.45rem 0.85rem',
                  fontSize: '0.875rem',
                  fontWeight: 600,
                  borderRadius: '6px',
                  border: '1px solid var(--oscar-border-strong)',
                  backgroundColor: 'var(--oscar-surface-muted)',
                  color: 'var(--oscar-text)',
                  cursor: 'pointer',
                }}
              >
                Cancel
              </button>
            )}
          </div>
        </div>

        {!nerWorkerConfigured && (
          <div
            role="note"
            data-testid="tier2-ner-unconfigured-note"
            style={{
              padding: '0.75rem 0.9rem',
              borderRadius: '8px',
              backgroundColor: 'var(--oscar-surface-muted)',
              border: '1px solid var(--oscar-border)',
              color: 'var(--oscar-text-muted)',
              fontSize: '0.8125rem',
              lineHeight: 1.5,
            }}
          >
            <strong style={{ color: 'var(--oscar-text)' }}>Not configured:</strong>{' '}
            <code>VITE_NER_WORKER_URL</code> is not set. Inspection remains 100% local in browser
            memory and no Tier-2 requests will be sent.
          </div>
        )}

        {tier2Loading && (
          <div
            role="status"
            aria-live="polite"
            data-testid="tier2-ner-loading"
            style={{
              padding: '0.75rem 0.9rem',
              borderRadius: '8px',
              backgroundColor: 'var(--oscar-info-bg)',
              border: '1px solid var(--oscar-info-border)',
              color: 'var(--oscar-info-text)',
              fontSize: '0.875rem',
              fontWeight: 500,
            }}
          >
            Analyzing with Tier-2 ONNX NER (GLiNER zero-shot, may take a moment on cold start)...
          </div>
        )}

        {tier2Error && (
          <div
            role="alert"
            data-testid="tier2-ner-error"
            style={{
              padding: '0.75rem 0.9rem',
              borderRadius: '8px',
              backgroundColor: 'var(--oscar-danger-bg)',
              border: '1px solid var(--oscar-danger-border)',
              color: 'var(--oscar-danger-text)',
              fontSize: '0.875rem',
              lineHeight: 1.5,
            }}
          >
            <strong>Tier-2 NER error:</strong> {tier2Error}
          </div>
        )}

        {tier2Result && (
          <div
            data-testid="tier2-ner-results"
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '0.85rem',
            }}
          >
            <div
              data-testid="tier2-ner-metadata"
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: '0.75rem',
                fontSize: '0.8125rem',
                color: 'var(--oscar-text-muted)',
              }}
            >
              <span>
                Model: <strong style={{ color: 'var(--oscar-text)' }}>{tier2Result.modelId}</strong>
              </span>
              <span>
                Duration:{' '}
                <strong style={{ color: 'var(--oscar-text)' }}>
                  {formatDurationSeconds(tier2Result.durationMs)}
                </strong>
              </span>
              <span>
                Entities:{' '}
                <strong style={{ color: 'var(--oscar-text)' }}>{reconciledEntities.length}</strong>
              </span>
            </div>

            <div className="oscar-privacy-lab-grid">
              {/* Side-by-side Tier-1 Column */}
              <div
                data-testid="tier1-comparison-column"
                style={{
                  padding: '0.85rem',
                  borderRadius: '8px',
                  border: '1px solid var(--oscar-border)',
                  backgroundColor: 'var(--oscar-surface-muted)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.5rem',
                }}
              >
                <h4
                  style={{
                    margin: 0,
                    fontSize: '0.875rem',
                    fontWeight: 600,
                    color: 'var(--oscar-text)',
                  }}
                >
                  Tier-1 (Rule-Based)
                </h4>
                {result.tokens.length === 0 ? (
                  <p style={{ margin: 0, fontSize: '0.8125rem', color: 'var(--oscar-text-muted)' }}>
                    No Tier-1 tokens detected.
                  </p>
                ) : (
                  <ul
                    style={{
                      listStyle: 'none',
                      margin: 0,
                      padding: 0,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '0.4rem',
                    }}
                  >
                    {result.tokens.map((token) => (
                      <li
                        key={`${token.token}-${token.startIndex}-${token.endIndex}`}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: '0.5rem',
                          fontSize: '0.8125rem',
                          color: 'var(--oscar-text)',
                          padding: '0.4rem 0.6rem',
                          borderRadius: '6px',
                          backgroundColor: 'var(--oscar-surface)',
                          border: '1px solid var(--oscar-border)',
                        }}
                      >
                        <span style={{ fontWeight: 600, wordBreak: 'break-word' }}>
                          {token.token}
                        </span>
                        <span style={{ color: 'var(--oscar-text-muted)' }}>
                          {CATEGORY_LABELS[token.type]}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* Side-by-side Tier-2 Column */}
              <div
                data-testid="tier2-comparison-column"
                style={{
                  padding: '0.85rem',
                  borderRadius: '8px',
                  border: '1px solid var(--oscar-border)',
                  backgroundColor: 'var(--oscar-surface-muted)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.5rem',
                }}
              >
                <h4
                  style={{
                    margin: 0,
                    fontSize: '0.875rem',
                    fontWeight: 600,
                    color: 'var(--oscar-text)',
                  }}
                >
                  Tier-2 (GLiNER Zero-Shot NER: PER, LOC, ORG, ADDR, DATE, ID, CONTACT, MISC)
                </h4>
                {reconciledEntities.length === 0 ? (
                  <p style={{ margin: 0, fontSize: '0.8125rem', color: 'var(--oscar-text-muted)' }}>
                    No Tier-2 entities detected.
                  </p>
                ) : (
                  <ul
                    style={{
                      listStyle: 'none',
                      margin: 0,
                      padding: 0,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '0.45rem',
                    }}
                  >
                    {reconciledEntities.map((item, idx) => (
                      <li
                        key={`${item.entity.type}-${item.entity.start}-${item.entity.end}-${idx}`}
                        data-testid={`tier2-entity-${idx}`}
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '0.3rem',
                          fontSize: '0.8125rem',
                          color: 'var(--oscar-text)',
                          padding: '0.5rem 0.65rem',
                          borderRadius: '6px',
                          backgroundColor: 'var(--oscar-surface)',
                          border: '1px solid var(--oscar-border)',
                        }}
                      >
                        <div
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            flexWrap: 'wrap',
                            gap: '0.4rem',
                          }}
                        >
                          <strong style={{ wordBreak: 'break-word' }}>{item.entity.text}</strong>
                          <span
                            style={{
                              fontSize: '0.75rem',
                              fontWeight: 600,
                              padding: '0.1rem 0.45rem',
                              borderRadius: '9999px',
                              ...getReconciliationBadgeStyle(item.status),
                            }}
                          >
                            {item.status}
                          </span>
                        </div>
                        <div
                          style={{
                            display: 'flex',
                            flexWrap: 'wrap',
                            gap: '0.6rem',
                            fontSize: '0.75rem',
                            color: 'var(--oscar-text-muted)',
                          }}
                        >
                          <span>
                            Type:{' '}
                            <strong style={{ color: 'var(--oscar-text)' }}>
                              {item.entity.type}
                            </strong>
                          </span>
                          <span>
                            Category:{' '}
                            <strong style={{ color: 'var(--oscar-text)' }}>
                              {item.semanticCategory}
                            </strong>
                          </span>
                          <span>
                            Confidence:{' '}
                            <strong style={{ color: 'var(--oscar-text)' }}>
                              {`${Math.round(item.entity.score * 100)}%`}
                            </strong>
                          </span>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
