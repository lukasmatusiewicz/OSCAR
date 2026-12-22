import React from 'react';

export interface BrandLogoProps {
  size?: number;
}

/**
 * Minimal vector Vault Dial Hexagon emblem for OSCAR branding.
 */
export const BrandLogo: React.FC<BrandLogoProps> = ({ size = 24 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 64 64"
    fill="none"
    aria-hidden="true"
    focusable="false"
    style={{ flexShrink: 0 }}
  >
    <rect x="2" y="2" width="60" height="60" rx="15" fill="#0f172a" />
    <polygon
      points="32,10 51,21 51,43 32,54 13,43 13,21"
      stroke="#2563eb"
      strokeWidth="2.8"
      strokeLinejoin="round"
    />
    <circle
      cx="32"
      cy="32"
      r="16.2"
      stroke="#2563eb"
      strokeWidth="2.6"
      strokeDasharray="9.92 2.8"
      strokeDashoffset="11.32"
    />
    <circle cx="32" cy="32" r="11.4" stroke="#e0f2fe" strokeWidth="2.6" />
    <path
      d="M32 18.6V23.2M32 40.8V45.4M18.6 32H23.2M40.8 32H45.4"
      stroke="#e0f2fe"
      strokeWidth="2.4"
      strokeLinecap="butt"
    />
    <circle cx="32" cy="32" r="6.2" stroke="#e0f2fe" strokeWidth="2.5" />
  </svg>
);
