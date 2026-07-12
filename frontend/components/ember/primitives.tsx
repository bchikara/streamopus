'use client';

import type { ReactNode } from 'react';

/** Shared Ember design tokens + small primitives so every section matches. */

export const EMBER = {
  bg: '#0A0604',
  // gradient used on headlines / marks
  grad: 'linear-gradient(180deg,#FFC56B 0%,#FF7A18 55%,#FF3D00 100%)',
  gradH: 'linear-gradient(90deg,#FF7A18,#FF3D00)',
};

/** Big glowing orange gradient headline text. */
export function FlameText({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <span
      className={`bg-gradient-to-b from-[#FFC56B] via-[#FF7A18] to-[#FF3D00] bg-clip-text text-transparent [text-shadow:0_0_80px_rgba(255,90,0,0.30)] ${className}`}
    >
      {children}
    </span>
  );
}

/** Primary hot-orange CTA with glow. */
export function FlameButton({
  children, as = 'button', href, className = '', onClick,
}: {
  children: ReactNode; as?: 'button' | 'a'; href?: string; className?: string; onClick?: () => void;
}) {
  const cls = `inline-flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#FF7A18] to-[#FF3D00] px-6 py-2.5 font-sans text-sm font-semibold text-white shadow-[0_0_30px_-6px_rgba(255,90,0,0.9)] transition-transform hover:scale-[1.03] ${className}`;
  if (as === 'a') return <a href={href} className={cls} onClick={onClick}>{children}</a>;
  return <button className={cls} onClick={onClick}>{children}</button>;
}

/** A dark ember panel — subtle orange-tinted border + glassy fill. */
export function EmberPanel({ children, className = '', glow = false }: { children: ReactNode; className?: string; glow?: boolean }) {
  return (
    <div
      className={`rounded-2xl border border-[#FF6A00]/20 bg-gradient-to-b from-white/[0.05] to-transparent backdrop-blur-xl ${
        glow ? 'shadow-[0_0_60px_-20px_rgba(255,90,0,0.5)]' : ''
      } ${className}`}
    >
      {children}
    </div>
  );
}

/** Small glowing status dot. */
export function EmberDot({ className = '' }: { className?: string }) {
  return <span className={`h-2 w-2 rounded-full bg-[#FF6A00] shadow-[0_0_10px_2px_rgba(255,106,0,0.8)] ${className}`} />;
}

/** Section eyebrow label. */
export function Eyebrow({ children }: { children: ReactNode }) {
  return (
    <div className="mb-4 inline-flex items-center gap-2 font-sans text-xs uppercase tracking-[0.2em] text-[#FFAE6B]">
      <EmberDot /> {children}
    </div>
  );
}
