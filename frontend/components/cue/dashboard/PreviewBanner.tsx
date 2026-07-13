'use client';

import Link from 'next/link';
import { Sparkles, ArrowRight } from 'lucide-react';

/**
 * Honesty strip for pages that demonstrate a feature before it exists.
 * Everything below the banner is understood to be illustrative sample data —
 * never present mock content as the user's real data without this.
 */
export function PreviewBanner({ feature, note }: { feature: string; note?: string }) {
  return (
    <div className="mb-6 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-cue-lg border border-cue-lime/25 bg-cue-lime/[0.06] px-4 py-3">
      <span className="grid h-8 w-8 flex-shrink-0 place-items-center rounded-cue bg-cue-lime/15 text-cue-lime">
        <Sparkles size={15} />
      </span>
      <div className="min-w-0 flex-1">
        <span className="font-cockpit text-[11px] font-semibold uppercase tracking-[0.14em] text-cue-lime">Preview · coming soon</span>
        <p className="text-sm text-cue-muted">
          {note ?? `${feature} isn’t live yet — everything below is illustrative sample data.`}
        </p>
      </div>
      <Link
        href="/contact"
        className="inline-flex flex-shrink-0 items-center gap-1.5 rounded-full border border-cue-lime/30 px-3.5 py-1.5 text-[13px] font-medium text-cue-lime transition-colors hover:bg-cue-lime/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40"
      >
        I want this — tell us <ArrowRight size={13} />
      </Link>
    </div>
  );
}
