import React from 'react';
import { PIIType } from '@oscar/shared';

export interface TokenPreviewBadgeProps {
  token: string;
  type: PIIType;
  className?: string;
}

const TYPE_CONFIG: Record<PIIType, { icon: string; label: string; color: string; bg: string }> = {
  SECRET_KEY: {
    icon: '🔑',
    label: 'Secret Key',
    color: 'var(--oscar-danger-text)',
    bg: 'var(--oscar-danger-bg)',
  },
  IBAN: {
    icon: '🏦',
    label: 'IBAN',
    color: 'var(--oscar-warning-text)',
    bg: 'var(--oscar-warning-bg)',
  },
  EMAIL: {
    icon: '📧',
    label: 'Email',
    color: 'var(--oscar-info-text)',
    bg: 'var(--oscar-info-bg)',
  },
  PHONE: {
    icon: '📱',
    label: 'Phone',
    color: 'var(--oscar-success-text)',
    bg: 'var(--oscar-success-bg)',
  },
  AMOUNT_MONEY: {
    icon: '💰',
    label: 'Amount',
    color: 'var(--oscar-warning-text)',
    bg: 'var(--oscar-warning-bg)',
  },
  PERSON: {
    icon: '👤',
    label: 'Person',
    color: 'var(--oscar-info-text)',
    bg: 'var(--oscar-info-bg)',
  },
  ADDRESS: {
    icon: '📍',
    label: 'Address',
    color: 'var(--oscar-info-text)',
    bg: 'var(--oscar-info-bg)',
  },
  HEALTH_DATA: {
    icon: '🩺',
    label: 'Health Data',
    color: 'var(--oscar-danger-text)',
    bg: 'var(--oscar-danger-bg)',
  },
  NATIONAL_ID: {
    icon: '🪪',
    label: 'National ID',
    color: 'var(--oscar-danger-text)',
    bg: 'var(--oscar-danger-bg)',
  },
  CUSTOMER_ID: {
    icon: '🏷️',
    label: 'Customer ID',
    color: 'var(--oscar-warning-text)',
    bg: 'var(--oscar-warning-bg)',
  },
};

export const TokenPreviewBadge: React.FC<TokenPreviewBadgeProps> = ({
  token,
  type,
  className = '',
}) => {
  const cfg = TYPE_CONFIG[type] || {
    icon: '🔒',
    label: type,
    color: 'var(--oscar-text-muted)',
    bg: 'var(--oscar-surface-muted)',
  };

  return (
    <span
      role="note"
      aria-label={`Sanitized Token: ${token} (${cfg.label})`}
      data-testid={`token-badge-${token.replace(/[[\]]/g, '')}`}
      className={`oscar-token-badge ${className}`.trim()}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '0.25rem',
        padding: '0.15rem 0.45rem',
        borderRadius: '4px',
        backgroundColor: cfg.bg,
        border: `1px dashed ${cfg.color}`,
        color: cfg.color,
        fontSize: '0.75rem',
        fontFamily: 'monospace',
        fontWeight: 600,
        userSelect: 'none',
      }}
    >
      <span aria-hidden="true">{cfg.icon}</span>
      <span>{token}</span>
      <span style={{ fontSize: '0.65rem', opacity: 0.8, textTransform: 'uppercase' }}>
        [{cfg.label}]
      </span>
    </span>
  );
};
