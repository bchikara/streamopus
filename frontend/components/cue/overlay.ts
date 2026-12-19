'use client';

import { useEffect, useLayoutEffect, useRef } from 'react';
import { useReducedMotion } from 'framer-motion';
import { useFocusScope } from '@/lib/a11y/useFocusScope';

/**
 * Shared behaviour for every cue overlay (Modal, Sheet, and anything else that
 * covers the page). Solving these once is the entire point of the primitive —
 * the 21 hand-rolled studio overlays each got a different subset right, which is
 * why focus traps and reduced-motion were missing app-wide.
 */

/** Matches cue/Modal's original curve so migrated surfaces don't visibly shift. */
export const CUE_EASE = [0.23, 1, 0.32, 1] as const;

/**
 * Motion variants that collapse to a pure cross-fade when the user asks for
 * reduced motion. Framer's `useReducedMotion` reads the OS setting, so this
 * honours `prefers-reduced-motion` without every caller remembering to.
 */
export function useOverlayMotion(offset = 16) {
  const reduced = useReducedMotion();

  if (reduced) {
    return {
      backdrop: {
        initial: { opacity: 0 },
        animate: { opacity: 1 },
        exit: { opacity: 0 },
        transition: { duration: 0.15 },
      },
      panel: {
        initial: { opacity: 0 },
        animate: { opacity: 1 },
        exit: { opacity: 0 },
        transition: { duration: 0.15 },
      },
    };
  }

  return {
    backdrop: {
      initial: { opacity: 0 },
      animate: { opacity: 1 },
      exit: { opacity: 0 },
      transition: { duration: 0.2 },
    },
    panel: {
      initial: { opacity: 0, y: offset, scale: 0.98 },
      animate: { opacity: 1, y: 0, scale: 1 },
      exit: { opacity: 0, y: offset / 2, scale: 0.99 },
      transition: { duration: 0.25, ease: CUE_EASE },
    },
  };
}

/**
 * Esc-to-close, focus trap, focus restore, and background scroll lock for an
 * open overlay. Returns the ref to attach to the panel element.
 *
 * Without the trap, Tab walks out of an open dialog into the page behind it —
 * which for a screen-reader or keyboard user means the modal effectively isn't
 * modal at all.
 *
 * Built on `useFocusScope` (lib/a11y, docs/ACCESSIBILITY.md): a menu opened
 * inside a Modal or Sheet closes first on Escape, Tab from outside the panel
 * comes back in, and `onClose` is read through a ref, so an inline callback no
 * longer re-runs the effect and pulls focus to the first control on every render.
 */
export function useOverlayBehavior({
  open,
  onClose,
  closeOnEscape = true,
}: {
  open: boolean;
  onClose: () => void;
  closeOnEscape?: boolean;
}) {
  const close = useRef(onClose);
  useLayoutEffect(() => { close.current = onClose; });
  const panelRef = useFocusScope<HTMLDivElement>(open, () => { if (closeOnEscape) close.current(); }, { trap: true, closeOnBlur: false });

  useEffect(() => {
    if (!open) return;
    // Scroll lock: an overlay that lets the page scroll behind it reads as a
    // rendering glitch. Restore the exact prior value, not a hardcoded one.
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prevOverflow; };
  }, [open]);

  return panelRef;
}

