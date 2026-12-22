import React, { useMemo, useState } from 'react';
import { maskDeterministicPii, rehydrateTokens, TOKEN_PATTERN, type PIIType } from '@oscar/shared';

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

interface MaskedSegment {
  kind: 'text' | 'token';
  value: string;
  tokenType?: PIIType;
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
): MaskedSegment[] {
  if (!sanitizedText) {
    return [];
  }

  const segments: MaskedSegment[] = [];
  const regex = new RegExp(TOKEN_PATTERN.source, TOKEN_PATTERN.flags);
  let lastIndex = 0;

  for (const match of sanitizedText.matchAll(regex)) {
    const matchIndex = match.index;
    if (matchIndex === undefined) {
      continue;
    }
    const tokenText = match[0];
    const tokenType = tokenTypeByToken.get(tokenText);
    if (!tokenType) {
      continue;
    }

    if (matchIndex > lastIndex) {
      segments.push({
        kind: 'text',
        value: sanitizedText.slice(lastIndex, matchIndex),
      });
    }

    segments.push({
      kind: 'token',
      value: tokenText,
      tokenType,
    });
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

/**
 * Local-only side-by-side Privacy Lab inspector.
 * Executes Tier-1 deterministic PII detection and round-trip rehydration purely in browser memory
 * with zero network calls, zero persistence, and zero session-key requirements.
 */
export const PrivacyLabView: React.FC = () => {
  const [inputText, setInputText] = useState<string>('');
  const [showRehydration, setShowRehydration] = useState<boolean>(false);

  const result = useMemo(() => maskDeterministicPii(inputText), [inputText]);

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

  const maskedSegments = useMemo(
    () => splitSanitizedText(result.sanitizedText, tokenTypeByToken),
    [result.sanitizedText, tokenTypeByToken],
  );

  const rehydratedText = useMemo(
    () => (showRehydration ? rehydrateTokens(result.sanitizedText, tokenMap) : ''),
    [showRehydration, result.sanitizedText, tokenMap],
  );

  const isExactRoundTrip = rehydratedText === inputText;

  const handleClear = () => {
    setInputText('');
    setShowRehydration(false);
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
              backgroundColor: 'var(--oscar-info-bg)',
              border: '1px solid var(--oscar-info-border)',
              color: 'var(--oscar-info-text)',
            }}
          >
            In-Browser Only • Zero Network Requests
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
          All inspection runs locally in browser memory using the Tier-1 rule-based detector only
          (zero network requests, zero persistence). Lowercase names and standalone first names
          without context may not be caught; multilingual ML NER (ONNX Transformers) is planned for
          v2.0.
        </div>
      </header>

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
            onChange={(event) => setInputText(event.target.value)}
            placeholder="Paste or type sample text to inspect Tier-1 masking locally..."
            rows={10}
            style={{
              width: '100%',
              minHeight: '220px',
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
                  result.tokenCount > 0 ? 'var(--oscar-warning-bg)' : 'var(--oscar-success-bg)',
                border: `1px solid ${
                  result.tokenCount > 0
                    ? 'var(--oscar-warning-border)'
                    : 'var(--oscar-success-border)'
                }`,
                color:
                  result.tokenCount > 0 ? 'var(--oscar-warning-text)' : 'var(--oscar-success-text)',
              }}
            >
              {result.tokenCount} {result.tokenCount === 1 ? 'token' : 'tokens'} masked
            </span>
          </div>

          <div
            data-testid="privacy-lab-masked-output"
            aria-live="polite"
            style={{
              flex: 1,
              minHeight: '220px',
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

      {/* Complete 10-Category PII Counter Breakdown */}
      <section
        aria-labelledby="privacy-lab-breakdown-heading"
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
            gap: '0.5rem',
          }}
        >
          <h3
            id="privacy-lab-breakdown-heading"
            style={{
              margin: 0,
              fontSize: '0.9375rem',
              fontWeight: 600,
              color: 'var(--oscar-text)',
            }}
          >
            10-Category PII Counter Breakdown
          </h3>
          <span
            data-testid="metric-total"
            style={{
              fontSize: '0.875rem',
              fontWeight: 700,
              color: 'var(--oscar-text)',
            }}
          >
            Total: {result.tokenCount}
          </span>
        </div>

        <div className="oscar-privacy-lab-metrics-grid">
          {PII_CATEGORIES.map(({ type, label }) => {
            const count = countsByType[type];
            const isActive = count > 0;
            return (
              <div
                key={type}
                data-testid={`metric-${type.toLowerCase()}`}
                style={{
                  padding: '0.7rem 0.85rem',
                  borderRadius: '8px',
                  border: `1px solid ${
                    isActive ? 'var(--oscar-info-border)' : 'var(--oscar-border)'
                  }`,
                  backgroundColor: isActive ? 'var(--oscar-info-bg)' : 'var(--oscar-surface-muted)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.2rem',
                }}
              >
                <span
                  style={{
                    fontSize: '0.75rem',
                    fontWeight: 600,
                    color: isActive ? 'var(--oscar-info-text)' : 'var(--oscar-text-muted)',
                  }}
                >
                  {label}
                </span>
                <span
                  style={{
                    fontSize: '1.25rem',
                    fontWeight: 700,
                    color: isActive ? 'var(--oscar-info-text)' : 'var(--oscar-text)',
                  }}
                >
                  {count}
                </span>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
};
