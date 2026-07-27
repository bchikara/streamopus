'use client';

import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { Loader2 } from 'lucide-react';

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
  slowHint = 'This is taking longer than usual. Check your connection — we’re still trying.',
  variant = 'room',
}: StudioLoadingProps) {
  const [slow, setSlow] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setSlow(true), SLOW_AFTER_MS);
    return () => clearTimeout(t);
  }, []);

  return (
    <div className="flex min-h-screen flex-col bg-cue-bg" role="status" aria-live="polite">
      {/* Navbar skeleton — the room's chrome arrives first (Loom). */}
      <div className="flex h-14 flex-shrink-0 items-center justify-between border-b border-white/[0.06] px-5">
        <div className="flex items-center gap-3">
          <Pulse className="h-6 w-6 rounded-cue" />
          <Pulse className="h-3.5 w-32 rounded-full" />
        </div>
        <div className="flex items-center gap-2">
          <Pulse className="h-7 w-7 rounded-full" />
          <Pulse className="h-7 w-7 rounded-full" />
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-8 px-6 py-8">
        {variant === 'lobby' ? (
          /* Preview beside a join panel — mirrors the real lobby's 2-column grid. */
          <div className="grid w-full max-w-5xl items-center gap-8 lg:grid-cols-[1fr_1.5fr]">
            <div className="order-2 space-y-3 lg:order-1">
              <Pulse className="h-3.5 w-24 rounded-full" />
              <Pulse className="h-11 w-full rounded-cue" delay={0.1} />
              <Pulse className="h-11 w-full rounded-cue" delay={0.2} />
              <Pulse className="h-12 w-40 rounded-full" delay={0.3} />
            </div>
            <Pulse className="order-1 aspect-video w-full rounded-cue-xl lg:order-2" delay={0.15} />
          </div>
        ) : (
          /* Two tiles reads as "a room"; one reads as "a video". */
          <div className="grid w-full max-w-3xl grid-cols-1 gap-3 sm:grid-cols-2">
            <Pulse className="aspect-video w-full rounded-cue-xl" />
            <Pulse className="aspect-video w-full rounded-cue-xl" delay={0.15} />
          </div>
        )}

        <div className="text-center">
          <div className="flex items-center justify-center gap-2.5">
            <Loader2 className="h-4 w-4 flex-shrink-0 animate-spin text-cue-lime" />
            <p className="text-base font-medium text-cue-text">{label}</p>
          </div>
          {detail && <p className="mt-1.5 text-sm text-cue-muted">{detail}</p>}

          {slow && (
            <motion.p
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.3 }}
              className="mx-auto mt-4 max-w-xs text-xs leading-relaxed text-cue-faint"
            >
              {slowHint}
            </motion.p>
          )}
        </div>
      </div>

      {/* Control-bar skeleton — completes the silhouette of the room. The lobby
          has no control bar, so claiming one there would be a false promise. */}
      {variant === 'room' && (
        <div className="flex h-20 flex-shrink-0 items-center justify-center gap-3 border-t border-white/[0.06]">
          {[0, 0.1, 0.2, 0.3].map((delay, i) => (
            <Pulse key={i} className="h-11 w-11 rounded-full" delay={delay} />
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Skeleton block. Staggered so the page breathes as one surface instead of
 * flashing in lockstep.
 */
function Pulse({ className, delay = 0 }: { className: string; delay?: number }) {
  return (
    <motion.div
      aria-hidden
      className={`bg-cue-surface ${className}`}
      animate={{ opacity: [0.55, 0.85, 0.55] }}
      transition={{ duration: 1.8, repeat: Infinity, ease: 'easeInOut', delay }}
    />
  );
}
