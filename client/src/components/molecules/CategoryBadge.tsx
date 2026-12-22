import React from 'react';
import { TaskCategory } from '@oscar/shared';
import { Badge } from '../atoms/Badge';

export interface CategoryBadgeProps {
  category: TaskCategory;
  categoryId?: string;
  labelOverride?: string;
  className?: string;
}

const CATEGORY_MAP: Record<
  TaskCategory,
  { label: string; variant: 'info' | 'success' | 'warning' | 'danger' | 'default' | 'outline' }
> = {
  WORK: { label: '💼 Work', variant: 'info' },
  INTERVIEW_PREP: { label: '🎯 Interview Prep', variant: 'warning' },
  FINANCE: { label: '💳 Finance', variant: 'success' },
  PERSONAL: { label: '🏠 Personal', variant: 'default' },
  HEALTH: { label: '🩺 Health', variant: 'danger' },
  OTHER: { label: '📌 Other', variant: 'outline' },
};

export const CategoryBadge: React.FC<CategoryBadgeProps> = ({
  category,
  categoryId,
  labelOverride,
  className = '',
}) => {
  const config = CATEGORY_MAP[category] || { label: category, variant: 'default' };
  const effectiveId = categoryId || category;
  const effectiveLabel = labelOverride || config.label;

  return (
    <Badge
      variant={config.variant}
      size="sm"
      className={`oscar-category-badge oscar-category-${effectiveId.toLowerCase()} ${className}`.trim()}
      aria-label={`Category: ${effectiveId}`}
    >
      {effectiveLabel}
    </Badge>
  );
};
