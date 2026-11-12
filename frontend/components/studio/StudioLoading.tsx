'use client';

import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { Wordmark } from '@/components/tape/SiteChrome';

/**
 * The join wait — one component for every "getting you into the studio" moment.
 *
 * Borrowed decisions:
 *  - Linear: show a skeleton of the layout you're entering, never a centered
 *    spinner on an empty page. The eye already knows where things will land, so
 *    the perceived wait drops and arrival feels continuous instead of a swap.
 *  - Loom: the destination's chrome appears before the media does, so joining
 *    reads as the room assembling rather than the app thinking.
 *  - Vercel: a step that runs long escalates into an explanatory line. A stall
 *    the user can't see is the thing that actually erodes trust — this route
 *    used to hang silently forever on the KI-14 socket bug.
 *
 * Deliberately absent: percentages (there is nothing real to measure), retry
 * counters, and developer-facing state names ("Determining your role…").
 */

/** After this, silence stops being reassuring and needs explaining. */
const SLOW_AFTER_MS = 6000;

interface StudioLoadingProps {
  /** Concrete step, sentence case, no trailing ellipsis (we add motion instead). */
  label: string;
  /** One line on what is happening under the hood. */
  detail?: string;
  /** Shown once the wait exceeds SLOW_AFTER_MS. */
  slowHint?: string;
  /**
   * Which destination to skeleton. 'room' = the live grid; 'lobby' = the
   * preview-beside-join-panel screen. Matching the real layout is the whole
   * point, so a mismatched skeleton is worse than none.
   */
  variant?: 'room' | 'lobby';
}

export function StudioLoading({
  label,
  detail,
  slowHint = 'This is taking longer than usual. Check your connection, we are still trying.',
  variant = 'room',
}: StudioLoadingProps) {
  const [slow, setSlow] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setSlow(true), SLOW_AFTER_MS);
    return () => clearTimeout(t);
  }, []);

  // A clean light page: the wordmark and one status card. Grey placeholder
  // tiles read as empty boxes on white (owner, 2026-11-12).
  return (
    <div className="flex h-screen flex-col overflow-hidden bg-white font-tape text-black" role="status" aria-live="polite" data-variant={variant}>
      <header className="flex h-[60px] flex-shrink-0 items-center px-5 sm:px-6">
        <Wordmark className="!text-[20px]" />
      </header>
      <div className="grid flex-1 place-items-center px-6 pb-[60px]">
        <div className="rounded-[20px] border-2 border-black bg-white px-7 py-5 text-center shadow-[0_4px_0_0_#000]">
          <div className="flex items-center justify-center gap-2.5">
            <span className="h-4 w-4 flex-shrink-0 animate-spin rounded-full border-2 border-black/15 border-t-black" aria-hidden="true" />
            <p className="font-tape-display text-[20px] font-medium">{label}</p>
          </div>
          {detail && <p className="mt-1 text-[14px] text-[#4A4E55]">{detail}</p>}
          {slow && (
            <motion.p initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }}
              className="mx-auto mt-3 max-w-xs text-[13px] leading-relaxed text-[#4A4E55]">
              {slowHint}
            </motion.p>
          )}
        </div>
      </div>
    </div>
  );
}
