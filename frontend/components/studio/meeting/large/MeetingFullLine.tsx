'use client';

import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { X } from 'lucide-react';
import type { Socket } from 'socket.io-client';
import { BTN_SECONDARY } from '@/components/tape/ui';
import { CHOOSE_PLAN_HREF } from '@/lib/billing/accessView';

/**
 * Someone was turned away because the meeting is at its plan's size (backend
 * services/billing/meetingSeats.ts, socket `meeting-full` to the host and
 * co-hosts). Zoom tells the host the meeting reached capacity with a way to
 * upgrade; Teams puts lobby news in a banner over the room. So: one calm line
 * under the header, never a modal and never red (nothing is broken), with
 * "See plans" opening in a new tab so the meeting keeps going, and a close.
 * A later refusal shows it again.
 */

export function MeetingFullLine({ socket, sessionId }: { socket: Socket | null; sessionId: string }) {
  const [line, setLine] = useState<string | null>(null);
  useEffect(() => {
    if (!socket) return;
    const on = (e: { sessionId?: string; message?: string }) => { if (e?.sessionId === sessionId && e.message) setLine(e.message); };
    socket.on('meeting-full', on);
    return () => { socket.off('meeting-full', on); };
  }, [socket, sessionId]);
  return (
    <AnimatePresence>
      {line && (
        <motion.div role="status" data-testid="meeting-full-line" initial={{ y: -12, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -12, opacity: 0 }}
          className="mx-auto mt-2 flex w-fit max-w-full flex-wrap items-center gap-2 rounded-[20px] border-2 border-black bg-white px-4 py-1.5 text-[14px] shadow-[0_4px_0_0_#000]">
          <span className="min-w-0 font-medium">{line}</span>
          <a href={CHOOSE_PLAN_HREF} target="_blank" rel="noopener noreferrer" className={`${BTN_SECONDARY} !py-1 !text-[13px]`}>See plans</a>
          <button type="button" aria-label="Close" onClick={() => setLine(null)} className="inline-flex h-8 w-8 items-center justify-center rounded-full hover:bg-[#F6F7F8] focus-visible:outline focus-visible:outline-2 focus-visible:outline-black">
            <X size={16} aria-hidden />
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
