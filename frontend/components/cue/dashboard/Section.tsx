'use client';

import Link from 'next/link';
import { ChevronRight } from 'lucide-react';

/** Shared easing for the dashboard's entrance motion. */
export const EASE = [0.22, 0.61, 0.36, 1] as const;

/** Titled dashboard section with a right-aligned CTA link. */
export function Section({ title, sub, cta, href, children }: { title: string; sub?: string; cta: string; href: string; children: React.ReactNode }) {
  return (
    <section>
      <div className="mb-4 flex items-end justify-between">
        <div>
          <h2 className="font-display text-xl font-medium tracking-tight text-cue-text">{title}</h2>
          {sub && <p className="mt-1 text-sm text-cue-muted">{sub}</p>}
        </div>
        <Link href={href} className="inline-flex items-center gap-1 text-sm text-cue-muted transition-colors hover:text-cue-text focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40">{cta} <ChevronRight size={14} /></Link>
      </div>
      {children}
    </section>
  );
}
