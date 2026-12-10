'use client';

import { useId } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { X } from 'lucide-react';
import { useOverlayBehavior, CUE_EASE } from './overlay';
import { useKeyboardInset } from '@/hooks/useKeyboardInset';
import { STUDIO_SHEET_WIDTH } from '@/components/tape/ui';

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
  width,
  modal = false,
  header,
  footer,
  bodyClassName = 'min-h-0 flex-1 overflow-y-auto',
  edge,
  docked = false,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title?: string;
  side?: 'right' | 'left';
  /** Defaults to STUDIO_SHEET_WIDTH when docked (every studio panel the same width), 360 px otherwise. */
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
  /**
   * Studio panels: render in the page flow as a column (the parent row places
   * it between the stage and the rail) instead of floating over the room.
   * Nothing is covered, so there is no shadow and no dimming.
   */
  docked?: boolean;
  children: React.ReactNode;
}) {
  const w = width ?? (docked ? STUDIO_SHEET_WIDTH : 'w-[360px]');
  const panelRef = useOverlayBehavior({ open: open && modal, onClose });
  const reduced = useReducedMotion();
  // Phones: the docked panel is a fixed bottom sheet, so it rides above the on-screen keyboard (chat composer).
  const keyboard = useKeyboardInset(docked && open);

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

  const uid = useId();
  const titleId = title ? `${uid}-title` : undefined;

  const titleRow = header ?? (title && (
    <div className="flex flex-shrink-0 items-center justify-between border-b-[1.5px] border-black px-4 py-3.5">
      <h2 id={titleId} className="font-tape-display text-[18px] font-medium text-black">{title}</h2>
      <button type="button" onClick={onClose} aria-label="Close" className="grid h-8 w-8 place-items-center max-sm:h-11 max-sm:w-11 rounded-full text-black transition-colors hover:bg-[#F6F7F8] focus-visible:outline focus-visible:outline-2 focus-visible:outline-black">
        <X size={16} />
      </button>
    </div>
  ));

  if (docked) {
    if (!open) return null;
    return (
      <motion.aside
        role="complementary"
        aria-labelledby={titleId}
        initial={reduced ? { opacity: 0 } : { opacity: 0, x: 16 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ duration: 0.18, ease: CUE_EASE }}
        // Phones: the panel covers the screen below the top bar (a bottom sheet, as Meet's mobile chat and
        // FaceTime's people sheet), never a sliver beside the video. It clears the home indicator, and the
        // keyboard when one is open (inline bottom only takes effect while the sheet is fixed). It starts under the
        // studio's tab row (SidebarIconRail sets --studio-rail-bottom), so the tabs stay reachable.
        style={keyboard ? { bottom: keyboard } : undefined}
        className={`flex h-full ${w} max-w-[44vw] shrink-0 flex-col overflow-hidden rounded-[24px] border-2 border-black bg-white text-black max-sm:fixed max-sm:inset-x-0 max-sm:bottom-0 max-sm:top-[var(--studio-rail-bottom,4rem)] max-sm:z-40 max-sm:h-auto max-sm:w-auto max-sm:max-w-none max-sm:rounded-b-none ${keyboard ? '' : 'max-sm:pb-[env(safe-area-inset-bottom)]'}`}
      >
        {titleRow}
        <div className={bodyClassName}>{children}</div>
        {footer && <div className="flex-shrink-0 border-t-[1.5px] border-black p-4 max-sm:px-3 max-sm:py-2.5">{footer}</div>}
      </motion.aside>
    );
  }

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
              className="pointer-events-auto absolute inset-0 bg-black/25"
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
            } ${side === 'right' ? 'border-l-2' : 'border-r-2'} ${w} flex max-w-[92vw] flex-col border-black bg-white text-black focus:outline-none`}
            {...panelMotion}
          >
            {header ?? (
              title && (
                <div className="flex flex-shrink-0 items-center justify-between border-b border-[#E3E5E8] px-5 py-4">
                  <h2 id={titleId} className="font-tape-display text-[18px] font-semibold tracking-tight text-black">
                    {title}
                  </h2>
                  <button
                    onClick={onClose}
                    aria-label="Close"
                    className="rounded-full p-1.5 text-[#4A4E55] transition-colors hover:bg-[#F6F7F8] hover:text-black focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-black"
                  >
                    <X size={17} />
                  </button>
                </div>
              )
            )}

            <div className={bodyClassName}>{children}</div>

            {footer && (
              <div className="flex-shrink-0 border-t border-[#E3E5E8] p-4">{footer}</div>
            )}
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
}
