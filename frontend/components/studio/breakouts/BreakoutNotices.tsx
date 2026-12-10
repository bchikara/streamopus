'use client';

import { useFocusScope } from '@/lib/a11y/useFocusScope';
import { useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { BTN_SECONDARY, CARD_PICK, DIALOG } from '@/components/tape/ui';
import { closingLine, freshBroadcast, roomFull, type BreakoutView } from '@/lib/studio/breakouts';

/**
 * The small surfaces of breakout rooms. References: Zoom's "Moving you to
 * <room>" transition and its 60 second "Breakout rooms will close" bar,
 * Zoom's host broadcast (a calm banner in every room), and Zoom's "Choose a
 * breakout room" list with sizes. One line each, never red, never a modal
 * that blocks the room.
 */

export function MovingVeil({ line }: { line: string | null }) {
  const still = useReducedMotion();
  return (
    <AnimatePresence>
      {line && (
        <motion.div key="moving" initial={still ? false : { opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
          className="fixed inset-0 z-[60] grid place-items-center bg-white/95 font-tape text-black" role="status" aria-live="polite" data-testid="breakout-moving">
          <div className="text-center">
            <span className="mx-auto mb-4 block h-2 w-24 overflow-hidden rounded-full bg-[#F6F7F8]">
              {!still && <motion.span className="block h-full w-1/2 rounded-full bg-[#C7F000]" animate={{ x: ['-100%', '200%'] }} transition={{ repeat: Infinity, duration: 1, ease: 'easeInOut' }} />}
            </span>
            <p className="font-tape-display text-[26px] font-semibold">{line}</p>
            <p className="mt-1 text-[14px] text-[#4A4E55]">Your camera and microphone come with you.</p>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function ClosingBar({ view, now }: { view: BreakoutView | null; now: number }) {
  const line = closingLine(view, now);
  if (!line) return null;
  return (
    <div className="pointer-events-none fixed left-1/2 top-3 z-[55] w-[min(30rem,calc(100vw-2rem))] -translate-x-1/2" role="status" aria-live="polite">
      <div className="rounded-full border-2 border-black bg-[#C7F000] px-4 py-2 text-center text-[14px] font-semibold shadow-[0_3px_0_0_#000]" data-testid="breakout-closing">{line}</div>
    </div>
  );
}

export function BroadcastBanner({ view }: { view: BreakoutView | null }) {
  const [seen, setSeen] = useState<Set<string>>(() => new Set());
  const b = freshBroadcast(view, seen);
  if (!b || !view || view.phase === 'draft') return null;
  return (
    <div className="fixed left-1/2 top-16 z-[55] w-[min(28rem,calc(100vw-2rem))] -translate-x-1/2" role="status" aria-live="polite">
      <div className="flex items-start gap-3 rounded-[18px] border-2 border-black bg-white px-4 py-3 shadow-[0_4px_0_0_#000]" data-testid="breakout-broadcast">
        <div className="min-w-0 flex-1">
          <p className="text-[12px] font-semibold uppercase tracking-wide text-[#4A4E55]">Message to all rooms</p>
          <p className="mt-0.5 break-words font-tape-display text-[18px] font-medium leading-snug">{b.text}</p>
        </div>
        <button type="button" onClick={() => setSeen((s) => new Set(s).add(b.id))} className={`${BTN_SECONDARY} !px-3 !py-1 !text-[13px] shrink-0`}>Got it</button>
      </div>
    </div>
  );
}

/** A guest picks a room (when the host lets people choose). */
export function RoomChooser({ view, onChoose, onClose }: { view: BreakoutView; onChoose: (roomId: string) => void; onClose: () => void }) {
  const box = useFocusScope<HTMLDivElement>(true, onClose, { trap: true });
  return (
    <div className="fixed inset-0 z-[56] grid place-items-center bg-black/30 p-4 font-tape text-black">
      <div ref={box} className={`${DIALOG} w-full max-w-md p-5`} role="dialog" aria-modal="true" aria-labelledby="breakout-choose-title" data-testid="breakout-chooser">
        <h2 id="breakout-choose-title" className="font-tape-display text-[22px] font-semibold">Choose a breakout room</h2>
        <p className="mt-1 text-[14px] text-[#4A4E55]">Up to {view.cap} {view.cap === 1 ? 'person' : 'people'} per room.</p>
        <div className="mt-4 grid gap-2">
          {view.rooms.map((r) => {
            const full = roomFull(view, r);
            return (
              <button key={r.id} type="button" disabled={full} aria-pressed={view.myRoomId === r.id} onClick={() => onChoose(r.id)}
                className={`${CARD_PICK} flex items-center justify-between px-4 py-3 text-left disabled:opacity-50`}>
                <span className="font-medium">{r.name}</span>
                <span className="text-[13px] text-[#4A4E55]">{full ? 'Full' : `${r.count} of ${view.cap}`}</span>
              </button>
            );
          })}
        </div>
        <div className="mt-4 flex justify-end"><button type="button" onClick={onClose} className={BTN_SECONDARY}>Not now</button></div>
      </div>
    </div>
  );
}
