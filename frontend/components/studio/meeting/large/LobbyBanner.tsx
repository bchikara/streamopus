'use client';

import { AnimatePresence, motion } from 'framer-motion';
import { BTN_PRIMARY_SM, BTN_SECONDARY } from '@/components/tape/ui';
import type { MeetingRoomView } from './useMeetingRoom';

/**
 * Someone is waiting to join (Teams' lobby notice, Zoom's "X entered the
 * waiting room"): one calm line over the top of the room for the host and
 * co-hosts, never a modal. Admit straight from it, or open People to see the
 * list. It slides away by itself once nobody is waiting.
 */

export function LobbyBanner({ room, onView, notify }: { room: MeetingRoomView; onView: () => void; notify: (m: string) => void }) {
  const w = room.waiting;
  const say = (p: Promise<string | null>) => { void p.then((m) => { if (m) notify(m); }); };
  const line = w.length === 1 ? `${w[0].name} is waiting to join` : `${w.length} people are waiting to join`;
  return (
    <AnimatePresence>
      {w.length > 0 && (
        <motion.div role="status" data-testid="lobby-banner" initial={{ y: -12, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -12, opacity: 0 }}
          className="mx-auto flex w-fit max-w-full flex-wrap items-center gap-2 rounded-full border-2 border-black bg-white px-4 py-1.5 text-[14px] shadow-[0_4px_0_0_#000]">
          <span className="font-medium">{line}</span>
          <button type="button" className={`${BTN_PRIMARY_SM} !py-1`} onClick={() => say(room.admit(w.length === 1 ? [w[0].userId] : 'all'))}>{w.length === 1 ? 'Admit' : 'Admit all'}</button>
          <button type="button" className={`${BTN_SECONDARY} !py-1 !text-[13px]`} onClick={onView}>View</button>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
