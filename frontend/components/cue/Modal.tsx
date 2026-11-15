'use client';

import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { X } from 'lucide-react';
import { Panel } from './Card';
import { useOverlayBehavior, useOverlayMotion } from './overlay';

/**
 * Cue Modal — centered dialog over a dimmed backdrop.
 *
 * Behaviour (Esc, focus trap, focus restore, scroll lock, reduced motion) comes
 * from `useOverlayBehavior`/`useOverlayMotion` so it is identical here, in
 * `Sheet`, and in every studio overlay migrated onto these primitives.
 */
export function Modal({
  open, onClose, title, description, children, footer, maxWidth = 'max-w-lg',
  role = 'dialog', bare = false,
}: {
  open: boolean;
  onClose: () => void;
  title?: string;
  /** Optional sub-line; also wired to aria-describedby. */
  description?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  maxWidth?: string;
  /** Use 'alertdialog' for destructive confirms and error states. */
  role?: 'dialog' | 'alertdialog';
  /**
   * Skip the Panel chrome (padding, title row, footer) and render children as
   * the whole dialog. For layouts Modal's opinions would fight — split panes,
   * internal scroll regions, tall fixed-height dialogs. You still get Esc,
   * focus trap, focus restore, scroll lock, motion, and the z-index rung; you
   * own the surface styling and must provide your own close affordance.
   */
  bare?: boolean;
}) {
  const panelRef = useOverlayBehavior({ open, onClose });
  const motionProps = useOverlayMotion();

  const titleId = title ? 'cue-modal-title' : undefined;
  const descId = description ? 'cue-modal-desc' : undefined;

  // Rendered at the top of the page (portal): a dialog inside a transformed or
  // stacked parent would otherwise sit under sticky headers and lose its full-screen backdrop.
  if (typeof document === 'undefined') return null;
  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          style={{ zIndex: 'var(--z-dialog)' }}
          className="fixed inset-0 flex items-center justify-center p-6"
          {...motionProps.backdrop}
        >
          <div className="absolute inset-0 bg-black/45 backdrop-blur-[2px]" onClick={onClose} />
          <motion.div
            ref={panelRef}
            role={role}
            aria-modal="true"
            aria-labelledby={titleId}
            aria-describedby={descId}
            tabIndex={-1}
            className={`relative w-full ${maxWidth} focus:outline-none`}
            {...motionProps.panel}
          >
            {bare ? (
              children
            ) : (
              <Panel className="p-6">
                {title && (
                  <div className="mb-4 flex items-start justify-between gap-4">
                    <div className="min-w-0">
                      <h2 id={titleId} className="font-display text-xl font-medium tracking-tight text-cue-text [.tape-studio_&]:font-tape-display [.tape-studio_&]:text-[22px]">
                        {title}
                      </h2>
                      {description && (
                        <p id={descId} className="mt-1 text-sm leading-relaxed text-cue-muted">
                          {description}
                        </p>
                      )}
                    </div>
                    <button
                      onClick={onClose}
                      aria-label="Close"
                      className="-mr-1 -mt-1 flex-shrink-0 rounded-cue p-1.5 text-cue-muted transition-colors hover:bg-white/[0.06] hover:text-cue-text focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40"
                    >
                      <X size={18} />
                    </button>
                  </div>
                )}
                {children}
                {footer && <div className="mt-6 flex justify-end gap-3">{footer}</div>}
              </Panel>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  , document.body);
}
