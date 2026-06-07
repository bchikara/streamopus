'use client';

import Link from 'next/link';
import { forwardRef } from 'react';

/**
 * Cue Button — the canonical button for the app. References cue tokens only.
 * Variants: primary (lime), ghost (outline), subtle (filled-dark), danger.
 */
type Variant = 'primary' | 'ghost' | 'subtle' | 'danger';
type Size = 'sm' | 'md' | 'lg';

const base =
  'inline-flex items-center justify-center gap-2 rounded-full font-medium transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap';

const variants: Record<Variant, string> = {
  primary: 'bg-cue-lime text-cue-bg hover:brightness-105 active:brightness-95',
  ghost: 'border border-white/15 text-cue-text hover:bg-white/5',
  subtle: 'bg-white/[0.06] text-cue-text hover:bg-white/[0.10]',
  danger: 'bg-cue-danger/15 text-cue-danger border border-cue-danger/30 hover:bg-cue-danger/25',
};

const sizes: Record<Size, string> = {
  sm: 'px-3.5 py-1.5 text-[13px]',
  md: 'px-5 py-2.5 text-sm',
  lg: 'px-6 py-3 text-base',
};

type CommonProps = {
  variant?: Variant;
  size?: Size;
  className?: string;
  children: React.ReactNode;
};

export const Button = forwardRef<HTMLButtonElement, CommonProps & React.ButtonHTMLAttributes<HTMLButtonElement>>(
  function Button({ variant = 'primary', size = 'md', className = '', children, ...props }, ref) {
    return (
      <button ref={ref} className={`${base} ${variants[variant]} ${sizes[size]} ${className}`} {...props}>
        {children}
      </button>
    );
  }
);

/** Link-styled button (Next.js Link) with the same look. */
export function ButtonLink({
  href, variant = 'primary', size = 'md', className = '', children,
}: CommonProps & { href: string }) {
  return (
    <Link href={href} className={`${base} ${variants[variant]} ${sizes[size]} ${className}`}>
      {children}
    </Link>
  );
}
