'use client';

import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { X } from 'lucide-react';
import { useOverlayBehavior, CUE_EASE } from './overlay';

/**
 * Cue Sheet — edge-anchored panel for the studio's side surfaces (chat,
 * participants, brand/media/text libraries).
 *
 * A sheet, not a modal, because these are *reference* surfaces: you keep working
 * in the room while they're open. So by default it does NOT dim the room and
 * does NOT trap focus — trapping focus in a chat panel would strand keyboard
 * users away from the call controls. Pass `modal` for the rare sheet that must
 * be dealt with before continuing.
 */
export function Sheet({
  open,
  onClose,
  title,
  side = 'right',
  width = 'w-[360px]',
  modal = false,
  header,
  footer,
  bodyClassName = 'min-h-0 flex-1 overflow-y-auto',
  edge,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title?: string;
  side?: 'right' | 'left';
  width?: string;
  /** Dim + focus-trap + scroll-lock. Default false: the room stays usable. */
  modal?: boolean;
  /** Replaces the default title row entirely. */
  header?: React.ReactNode;
  footer?: React.ReactNode;
  /**
   * Overrides the body wrapper's classes. Use when the content manages its own
   * scrolling — e.g. chat, which needs a flex column with its own scroll
   * container plus a pinned composer, and must not be double-scrolled.
   */
  bodyClassName?: string;
  /**
   * Overrides the edge position class (default right-0 / left-0). The studio
   * passes right-14 so its panels open beside the panel rail, not over it.
   */
  edge?: string;
  children: React.ReactNode;
}) {
  const panelRef = useOverlayBehavior({ open: open && modal, onClose });
  const reduced = useReducedMotion();

  const hidden = side === 'right' ? '100%' : '-100%';
  const panelMotion = reduced
    ? {
        initial: { opacity: 0 },
        animate: { opacity: 1 },
        exit: { opacity: 0 },
        transition: { duration: 0.15 },
      }
    : {
        initial: { x: hidden },
        animate: { x: 0 },
        exit: { x: hidden },
        transition: { duration: 0.28, ease: CUE_EASE },
      };

  const titleId = title ? 'cue-sheet-title' : undefined;

  return (
    <AnimatePresence>
      {open && (
        <div
          style={{ zIndex: modal ? 'var(--z-dialog)' : 'var(--z-panel)' }}
          className="fixed inset-0 pointer-events-none"
        >
          {modal && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              onClick={onClose}
              className="pointer-events-auto absolute inset-0 bg-cue-bg/70 backdrop-blur-sm"
            />
          )}

          <motion.aside
            ref={panelRef}
            role={modal ? 'dialog' : 'complementary'}
            aria-modal={modal || undefined}
            aria-labelledby={titleId}
            tabIndex={-1}
            className={`pointer-events-auto absolute inset-y-0 ${
              edge ?? (side === 'right' ? 'right-0' : 'left-0')
            } ${side === 'right' ? 'border-l' : 'border-r'} ${width} flex max-w-[92vw] flex-col border-white/[0.08] bg-cue-surface shadow-cue-panel focus:outline-none`}
            {...panelMotion}
          >
            {header ?? (
              title && (
                <div className="flex flex-shrink-0 items-center justify-between border-b border-white/[0.06] px-5 py-4">
                  <h2 id={titleId} className="font-display text-base font-medium tracking-tight text-cue-text">
                    {title}
                  </h2>
                  <button
                    onClick={onClose}
                    aria-label="Close"
                    className="rounded-cue p-1.5 text-cue-muted transition-colors hover:bg-white/[0.06] hover:text-cue-text focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40"
                  >
                    <X size={17} />
                  </button>
                </div>
              )
            )}

            <div className={bodyClassName}>{children}</div>

            {footer && (
              <div className="flex-shrink-0 border-t border-white/[0.06] p-4">{footer}</div>
            )}
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
}
