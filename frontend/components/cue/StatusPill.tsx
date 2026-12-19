'use client';

import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { CUE_EASE } from './overlay';

/**
 * Cue StatusPill — the non-blocking transient. Ambient status that informs
 * without taking over: reconnecting, saving, uploading, restored.
 *
 * This is the shape that should have been used instead of a full-screen modal
 * for routine events (see docs/STUDIO_DESIGN_IMPROVEMENTS.md D-2). Extracted
 * after the same pill was hand-written three times — reconnect, per-tile state,
 * and recording assurance.
 *
 * Never blocks: the container is pointer-events-none and only the optional
 * action re-enables pointers.
 */

export type StatusTone = 'neutral' | 'active' | 'warn' | 'danger' | 'success';

const TONE_BORDER: Record<StatusTone, string> = {
  neutral: 'border-white/[0.10]',
  active: 'border-cue-lime/25',
  warn: 'border-cue-warn/30',
  danger: 'border-cue-danger/30',
  success: 'border-cue-success/30',
};

const TONE_ICON: Record<StatusTone, string> = {
  neutral: 'text-cue-muted',
  active: 'text-cue-lime',
  warn: 'text-cue-warn',
  danger: 'text-cue-danger',
  success: 'text-cue-success',
};

export function StatusPill({
  open,
  tone = 'neutral',
  icon,
  label,
  detail,
  action,
  position = 'top-center',
  className = '',
}: {
  open: boolean;
  tone?: StatusTone;
  /** Lucide icon at the pill's size — the caller owns spin/pulse animation. */
  icon?: React.ReactNode;
  label: string;
  /** Demoted sub-line; keep retry counts and internals here, or omit them. */
  detail?: string;
  action?: { label: string; onClick: () => void };
  position?: 'top-center' | 'bottom-center' | 'inline';
  className?: string;
}) {
  const reduced = useReducedMotion();
  const offset = position === 'bottom-center' ? 12 : -12;

  const anchor =
    position === 'top-center'
      ? 'fixed left-1/2 top-4 -translate-x-1/2'
      : position === 'bottom-center'
        ? 'fixed bottom-[calc(1rem+var(--app-tabs,0px))] left-1/2 -translate-x-1/2'
        : 'absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2';

  const zIndex = position === 'inline' ? undefined : 'var(--z-ambient)';

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          role="status"
          aria-live="polite"
          style={zIndex ? { zIndex } : undefined}
          className={`pointer-events-none ${anchor} ${className}`}
          initial={reduced ? { opacity: 0 } : { opacity: 0, y: offset, scale: 0.96 }}
          animate={reduced ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
          exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.96 }}
          transition={reduced ? { duration: 0.15 } : { duration: 0.22, ease: CUE_EASE }}
        >
          <div
            className={`flex items-center gap-2.5 rounded-full border ${TONE_BORDER[tone]} bg-cue-overlay/95 py-2 pl-3 pr-4 shadow-cue-card backdrop-blur-md [.tape-studio_&]:border-[1.5px] [.tape-studio_&]:border-black [.tape-studio_&]:bg-white [.tape-studio_&]:shadow-[0_3px_0_0_#000]`}
          >
            {icon && <span className={`flex-shrink-0 ${TONE_ICON[tone]}`}>{icon}</span>}
            <div className="flex items-baseline gap-2">
              <span className="text-sm font-medium text-cue-text">{label}</span>
              {detail && <span className="text-xs text-cue-faint">{detail}</span>}
            </div>
            {action && (
              <button
                onClick={action.onClick}
                className="pointer-events-auto ml-1 rounded-full px-2 py-0.5 text-xs font-medium text-cue-muted transition-colors hover:bg-white/[0.08] hover:text-cue-text focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40 [.tape-studio_&]:border-[1.5px] [.tape-studio_&]:border-black [.tape-studio_&]:px-3 [.tape-studio_&]:text-black [.tape-studio_&]:hover:bg-[#F6F7F8] [.tape-studio_&]:focus-visible:ring-black"
              >
                {action.label}
              </button>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
