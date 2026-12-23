import React from 'react';
import { TaskPriority } from '@oscar/shared';

export interface PrioritySelectorProps {
  value: TaskPriority;
  onChange?: (priority: TaskPriority) => void;
  readOnly?: boolean;
  className?: string;
}

const PRIORITY_CONFIG: Record<
  TaskPriority,
  { label: string; bg: string; text: string; border: string }
> = {
  LOW: {
    label: 'Low',
    bg: 'var(--oscar-surface-muted)',
    text: 'var(--oscar-text-muted)',
    border: 'var(--oscar-border-strong)',
  },
  MEDIUM: {
    label: 'Medium',
    bg: 'var(--oscar-info-bg)',
    text: 'var(--oscar-info-text)',
    border: 'var(--oscar-info-border)',
  },
  HIGH: {
    label: 'High',
    bg: 'var(--oscar-warning-bg)',
    text: 'var(--oscar-warning-text)',
    border: 'var(--oscar-warning-border)',
  },
  URGENT: {
    label: 'Urgent',
    bg: 'var(--oscar-danger-bg)',
    text: 'var(--oscar-danger-text)',
    border: 'var(--oscar-danger-border)',
  },
};

export const PrioritySelector: React.FC<PrioritySelectorProps> = ({
  value,
  onChange,
  readOnly = false,
  className = '',
}) => {
  const priorities: TaskPriority[] = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'];

  if (readOnly) {
    const cfg = PRIORITY_CONFIG[value] || PRIORITY_CONFIG.MEDIUM;
    return (
      <span
        className={`oscar-priority-badge oscar-priority-${value.toLowerCase()} ${className}`.trim()}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          padding: '0.15rem 0.5rem',
          borderRadius: '4px',
          fontSize: '0.75rem',
          fontWeight: 600,
          backgroundColor: cfg.bg,
          color: cfg.text,
          border: `1px solid ${cfg.border}`,
        }}
      >
        ● {cfg.label}
      </span>
    );
  }

  return (
    <div
      role="radiogroup"
      aria-label="Task Priority"
      className={`oscar-priority-selector ${className}`.trim()}
      style={{
        display: 'inline-flex',
        gap: '0.25rem',
        padding: '0.15rem',
        backgroundColor: 'var(--oscar-surface-muted)',
        borderRadius: '6px',
        border: '1px solid var(--oscar-border)',
      }}
    >
      {priorities.map((p) => {
        const isSelected = value === p;
        const cfg = PRIORITY_CONFIG[p];
        return (
          <button
            key={p}
            type="button"
            role="radio"
            aria-checked={isSelected}
            onClick={() => onChange?.(p)}
            style={{
              padding: '0.2rem 0.5rem',
              borderRadius: '4px',
              fontSize: '0.75rem',
              fontWeight: isSelected ? 700 : 500,
              backgroundColor: isSelected ? cfg.bg : 'transparent',
              color: isSelected ? cfg.text : 'var(--oscar-text-subtle)',
              border: isSelected ? `1px solid ${cfg.border}` : '1px solid transparent',
              cursor: 'pointer',
              transition: 'all 0.15s ease',
            }}
          >
            {cfg.label}
          </button>
        );
      })}
    </div>
  );
};
