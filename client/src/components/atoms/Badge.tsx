import React from 'react';

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: 'default' | 'info' | 'success' | 'warning' | 'danger' | 'outline';
  size?: 'sm' | 'md';
}

export const Badge: React.FC<BadgeProps> = ({
  children,
  variant = 'default',
  size = 'md',
  style,
  className = '',
  ...props
}) => {
  const variantStyles: Record<string, React.CSSProperties> = {
    default: {
      backgroundColor: 'var(--oscar-surface-muted)',
      color: 'var(--oscar-text-muted)',
      border: '1px solid var(--oscar-border)',
    },
    info: {
      backgroundColor: 'var(--oscar-info-bg)',
      color: 'var(--oscar-info-text)',
      border: '1px solid var(--oscar-info-border)',
    },
    success: {
      backgroundColor: 'var(--oscar-success-bg)',
      color: 'var(--oscar-success-text)',
      border: '1px solid var(--oscar-success-border)',
    },
    warning: {
      backgroundColor: 'var(--oscar-warning-bg)',
      color: 'var(--oscar-warning-text)',
      border: '1px solid var(--oscar-warning-border)',
    },
    danger: {
      backgroundColor: 'var(--oscar-danger-bg)',
      color: 'var(--oscar-danger-text)',
      border: '1px solid var(--oscar-danger-border)',
    },
    outline: {
      backgroundColor: 'transparent',
      color: 'var(--oscar-text-muted)',
      border: '1px solid var(--oscar-border-strong)',
    },
  };

  const sizeStyles: Record<string, React.CSSProperties> = {
    sm: { padding: '0.125rem 0.375rem', fontSize: '0.6875rem' },
    md: { padding: '0.2rem 0.55rem', fontSize: '0.75rem' },
  };

  const combinedStyle: React.CSSProperties = {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '0.25rem',
    borderRadius: '9999px',
    fontWeight: 600,
    lineHeight: 1,
    whiteSpace: 'nowrap',
    ...variantStyles[variant],
    ...sizeStyles[size],
    ...style,
  };

  return (
    <span
      className={`oscar-badge oscar-badge-${variant} ${className}`.trim()}
      style={combinedStyle}
      {...props}
    >
      {children}
    </span>
  );
};
