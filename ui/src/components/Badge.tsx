import React from 'react';
import { BADGE_TONES } from '../utils/badges.js';

interface BadgeProps {
  tone?: string;
  style?: React.CSSProperties;
  children?: React.ReactNode;
}

export function Badge({ tone = 'gray', style, children }: BadgeProps) {
  const toneStyle = BADGE_TONES[tone] || BADGE_TONES.gray;
  return (
    <span className="badge" style={{ ...toneStyle, ...style }}>
      {children}
    </span>
  );
}
