import React from 'react';
import { RiskLevel } from '@oscar/shared';

export interface PrivacyShieldBadgeProps {
  riskLevel?: RiskLevel;
  isSecured?: boolean;
  tokenCount?: number;
  className?: string;
  onClick?: () => void;
}

export const PrivacyShieldBadge: React.FC<PrivacyShieldBadgeProps> = ({
  riskLevel = 'NONE',
  isSecured = true,
  tokenCount = 0,
  className = '',
  onClick,
}) => {
  const getRiskColor = (level: RiskLevel) => {
    switch (level) {
      case 'NONE':
        return {
          bg: 'var(--oscar-success-bg)',
          text: 'var(--oscar-success-text)',
          border: 'var(--oscar-success-border)',
          label: 'No PII Detected',
        };
      case 'LOW':
        return {
          bg: 'var(--oscar-success-bg)',
          text: 'var(--oscar-success-text)',
          border: 'var(--oscar-success-border)',
          label: 'Protected',
        };
      case 'MEDIUM':
        return {
          bg: 'var(--oscar-warning-bg)',
          text: 'var(--oscar-warning-text)',
          border: 'var(--oscar-warning-border)',
          label: 'Sanitized',
        };
      case 'HIGH':
        return {
          bg: 'var(--oscar-danger-bg)',
          text: 'var(--oscar-danger-text)',
          border: 'var(--oscar-danger-border)',
          label: 'High Privacy Sensitivity',
        };
      default:
        return {
          bg: 'var(--oscar-surface-muted)',
          text: 'var(--oscar-text-muted)',
          border: 'var(--oscar-border-strong)',
          label: 'Shield Active',
        };
    }
  };

  const config = getRiskColor(riskLevel);

  return (
    <div
      role="status"
      aria-label={`Privacy Shield: ${isSecured ? 'Active' : 'Disabled'}, Risk: ${config.label}, Masked Tokens: ${tokenCount}`}
      onClick={onClick}
      className={`privacy-shield-badge ${className}`.trim()}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '0.375rem',
        padding: '0.25rem 0.65rem',
        borderRadius: '9999px',
        backgroundColor: isSecured ? config.bg : 'var(--oscar-surface-muted)',
        border: `1px solid ${isSecured ? config.border : 'var(--oscar-border-strong)'}`,
        color: isSecured ? config.text : 'var(--oscar-text-muted)',
        fontSize: '0.75rem',
        fontWeight: 600,
        cursor: onClick ? 'pointer' : 'default',
        transition: 'all 0.2s ease',
        userSelect: 'none',
      }}
    >
      <span aria-hidden="true" style={{ fontSize: '0.875rem' }}>
        {isSecured ? '🛡️' : '⚠️'}
      </span>
      <span>{isSecured ? config.label : 'Shield Offline'}</span>
      {tokenCount > 0 && (
        <span
          data-testid="privacy-shield-token-count"
          style={{
            backgroundColor: 'var(--oscar-surface)',
            color: isSecured ? config.text : 'var(--oscar-text-muted)',
            border: `1px solid ${isSecured ? config.border : 'var(--oscar-border-strong)'}`,
            borderRadius: '9999px',
            padding: '0.05rem 0.35rem',
            fontSize: '0.6875rem',
            fontWeight: 700,
          }}
        >
          {tokenCount}
        </span>
      )}
    </div>
  );
};
