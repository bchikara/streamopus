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

  // The silhouette of the light studio (top bar, stage, rail, dock), in the
  // tape look, with the status card where the stage will be.
  return (
    <div className="flex h-screen flex-col overflow-hidden bg-white font-tape text-black" role="status" aria-live="polite">
      <header className="flex h-[60px] flex-shrink-0 items-center justify-between px-5 sm:px-6">
        <Wordmark className="!text-[20px]" />
        <div className="flex items-center gap-2">
          <Pulse className="h-9 w-24 rounded-full" />
          <Pulse className="h-9 w-20 rounded-full" delay={0.1} />
        </div>
      </header>

      <div className="flex min-h-0 flex-1 gap-3 pb-4 pl-4 pr-3">
        <div className="flex min-w-0 flex-1 flex-col items-center gap-4">
          <div className="relative grid w-full flex-1 place-items-center">
            {variant === 'lobby' ? (
              <Pulse className="absolute inset-0 rounded-[28px]" />
            ) : (
              <div className="absolute inset-0 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Pulse className="h-full w-full rounded-[28px]" />
                <Pulse className="h-full w-full rounded-[28px]" delay={0.15} />
              </div>
            )}
            <div className="relative rounded-[20px] border-2 border-black bg-white px-7 py-5 text-center shadow-[0_4px_0_0_#000]">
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
          {variant === 'room' && (
            <div className="flex h-[84px] w-[520px] max-w-full flex-shrink-0 items-center justify-center gap-3 rounded-[28px] border-2 border-black/10 px-5">
              {[0, 0.05, 0.1, 0.15, 0.2, 0.25].map((delay, i) => <Pulse key={i} className="h-11 w-11 rounded-full" delay={delay} />)}
            </div>
          )}
        </div>
        {variant === 'room' && <Pulse className="h-[220px] w-16 flex-shrink-0 rounded-[22px]" delay={0.2} />}
      </div>
    </div>
  );
}

/** Skeleton block, staggered so the page breathes as one surface. */
function Pulse({ className, delay = 0 }: { className: string; delay?: number }) {
  return (
    <motion.div
      aria-hidden
      className={`bg-[#F6F7F8] ${className}`}
      animate={{ opacity: [0.6, 1, 0.6] }}
      transition={{ duration: 1.8, repeat: Infinity, ease: 'easeInOut', delay }}
    />
  );
}
