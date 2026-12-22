import React, { useState } from 'react';
import { DecryptedTaskPayload, PIIType, RiskLevel, TaskEntity } from '@oscar/shared';
import { MemoEditor } from '../components/organisms/MemoEditor';
import { PrivacyAuditPanel } from '../components/organisms/PrivacyAuditPanel';
import { useMemos } from '../hooks/useMemos';

export interface PrivacyLabViewProps {
  hasActiveKey: boolean;
  totalTokensMasked: number;
  tokensByType: Partial<Record<PIIType, number>>;
  sessionRiskLevel: RiskLevel;
  draftsCount: number;
  recordMaskedTokens: (tokens: { type: PIIType }[]) => void;
  onTaskCreated: (
    task: TaskEntity,
    decrypted?: DecryptedTaskPayload,
    meta?: { isLocalOnly?: boolean },
  ) => void;
  onLogoutAndZeroKey: () => void;
  onInitializeKey: () => void;
  simulateOffline?: boolean;
  onToggleSimulateOffline?: () => void;
}

/**
 * Privacy Lab view (v1.5c).
 * Combines MemoEditor for live local PII masking inspection & quick notes
 * with PrivacyAuditPanel for session key / risk level telemetry.
 */
export const PrivacyLabView: React.FC<PrivacyLabViewProps> = ({
  hasActiveKey,
  totalTokensMasked,
  tokensByType,
  sessionRiskLevel,
  draftsCount,
  recordMaskedTokens,
  onTaskCreated,
  onLogoutAndZeroKey,
  onInitializeKey,
  simulateOffline: propSimulateOffline,
  onToggleSimulateOffline,
}) => {
  const [internalSimulateOffline, setInternalSimulateOffline] = useState(false);
  const simulateOffline =
    propSimulateOffline !== undefined ? propSimulateOffline : internalSimulateOffline;
  const handleToggleSimulateOffline =
    onToggleSimulateOffline ?? (() => setInternalSimulateOffline((prev) => !prev));

  const {
    isSubmitting,
    warning: memoWarning,
    submitMemo,
  } = useMemos({
    simulateOffline,
    onTaskCreated,
    onTokensDetected: recordMaskedTokens,
  });

  return (
    <div
      data-testid="privacy-lab-view"
      className="oscar-dashboard-view"
      style={{
        maxWidth: '1280px',
        margin: '0 auto',
        boxSizing: 'border-box',
        width: '100%',
      }}
    >
      <main
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: '1.5rem',
          minWidth: 0,
          width: '100%',
        }}
      >
        {!hasActiveKey && (
          <div
            role="alert"
            style={{
              padding: '1rem',
              borderRadius: '8px',
              backgroundColor: 'var(--oscar-danger-bg)',
              border: '1px solid var(--oscar-danger-border)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
            }}
          >
            <div>
              <strong style={{ color: 'var(--oscar-danger-text)', display: 'block' }}>
                Ephemeral Key Memory Cleared
              </strong>
              <span style={{ fontSize: '0.8125rem', color: 'var(--oscar-danger-text)' }}>
                Key buffer zeroed. Use the &ldquo;Init Session Key&rdquo; control in the Privacy
                Shield &amp; Audit panel to initialize a fresh session key to encrypt memos and
                decrypt sensitive items.
              </span>
            </div>
          </div>
        )}

        {memoWarning && (
          <div
            role="status"
            data-testid="memo-offline-warning"
            style={{
              padding: '0.75rem 1rem',
              borderRadius: '8px',
              backgroundColor: 'var(--oscar-warning-bg)',
              border: '1px solid var(--oscar-warning-border)',
              display: 'flex',
              alignItems: 'center',
              gap: '0.5rem',
              fontSize: '0.8125rem',
              color: 'var(--oscar-warning-text)',
            }}
          >
            <span style={{ fontSize: '1rem' }}>⚡</span>
            <span>
              <strong>Offline Fallback Mode (EU AI Act Art. 13):</strong> {memoWarning}
            </span>
          </div>
        )}

        <MemoEditor onSubmit={submitMemo} isLoading={isSubmitting} />
      </main>

      <aside className="oscar-dashboard-aside" style={{ minWidth: 0, width: '100%' }}>
        <div style={{ position: 'sticky', top: '1rem' }}>
          <PrivacyAuditPanel
            metrics={{
              totalTokensMasked,
              tokensByType,
              sessionRiskLevel,
              hasActiveKey,
              draftsAwaitingReviewCount: draftsCount,
            }}
            onLogoutAndZeroKey={onLogoutAndZeroKey}
            onInitializeKey={onInitializeKey}
            simulateOffline={simulateOffline}
            onToggleSimulateOffline={handleToggleSimulateOffline}
          />
        </div>
      </aside>
    </div>
  );
};
