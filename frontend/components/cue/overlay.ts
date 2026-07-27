'use client';

import { useEffect, useRef } from 'react';
import { useReducedMotion } from 'framer-motion';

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

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

/**
 * Esc-to-close, focus trap, focus restore, and background scroll lock for an
 * open overlay. Returns the ref to attach to the panel element.
 *
 * Without the trap, Tab walks out of an open dialog into the page behind it —
 * which for a screen-reader or keyboard user means the modal effectively isn't
 * modal at all.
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
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;

    const previouslyFocused = document.activeElement as HTMLElement | null;

    // Move focus into the overlay so the first Tab stays inside it.
    const panel = panelRef.current;
    const first = panel?.querySelector<HTMLElement>(FOCUSABLE);
    (first ?? panel)?.focus({ preventScroll: true });

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && closeOnEscape) {
        onClose();
        return;
      }
      if (e.key !== 'Tab') return;

      const nodes = panelRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE);
      if (!nodes || nodes.length === 0) return;

      const items = Array.from(nodes).filter((n) => n.offsetParent !== null);
      if (items.length === 0) return;

      const firstItem = items[0];
      const lastItem = items[items.length - 1];
      const active = document.activeElement;

      if (e.shiftKey && (active === firstItem || !panelRef.current?.contains(active))) {
        e.preventDefault();
        lastItem.focus();
      } else if (!e.shiftKey && active === lastItem) {
        e.preventDefault();
        firstItem.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown);

    // Scroll lock: an overlay that lets the page scroll behind it reads as a
    // rendering glitch. Restore the exact prior value, not a hardcoded one.
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevOverflow;
      previouslyFocused?.focus?.({ preventScroll: true });
    };
  }, [open, onClose, closeOnEscape]);

  return panelRef;
}
