import React from 'react';
import { Link } from 'react-router-dom';

/**
 * Renderdrift mark: two rounded squares — the blue baseline and the amber
 * current capture drifted off it — with the overlap (the diff) picked out
 * in ink. On dark surfaces the overlap fuses with the background and the
 * mark reads as two interlocking brackets.
 */
export function LogoMark({ size = 28 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className="logo-mark"
    >
      <rect x="4" y="4" width="30" height="30" rx="9" fill="#2D63F0" />
      <rect x="14" y="14" width="30" height="30" rx="9" fill="#E97817" />
      <path
        d="M23 14 L34 14 L34 25 Q34 34 25 34 L14 34 L14 23 Q14 14 23 14 Z"
        fill="#10141D"
      />
    </svg>
  );
}

export function LogoLockup({ mark = 28 }: { mark?: number }) {
  return (
    <span className="logo-lockup">
      <LogoMark size={mark} />
      <span className="brand-wordmark">
        <span className="brand-render">Render</span>
        <span className="brand-drift">drift</span>
      </span>
    </span>
  );
}

export function BrandLogo() {
  return (
    <Link to="/" className="dashboard-brand" aria-label="Renderdrift">
      <LogoLockup mark={26} />
    </Link>
  );
}
