'use client';

import { AnimatePresence, motion } from 'framer-motion';

/**
 * Reactions in a large meeting (Google Meet): they float up the side of the
 * room with the sender's name, at most eight at once, instead of landing on
 * a tile that may be on another page. Nobody's reaction is lost to paging and
 * a hundred people clapping does not cover the room.
 */

const MAX = 8;

interface Reaction { id: string; emoji: string; timestamp: number }

export function ReactionsLayer({ reactions, nameOf }: { reactions: Map<string, Reaction[]>; nameOf: (key: string) => string }) {
  const list = [...reactions.entries()]
    .flatMap(([who, rs]) => rs.map((r) => ({ ...r, who })))
    .sort((a, b) => a.timestamp - b.timestamp)
    .slice(-MAX);
  return (
    <div aria-live="polite" className="pointer-events-none absolute bottom-3 left-3 z-20 flex flex-col-reverse gap-1.5" data-testid="meeting-reactions">
      <AnimatePresence initial={false}>
        {list.map((r) => (
          <motion.span key={r.id} initial={{ y: 16, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -16, opacity: 0 }}
            className="inline-flex w-fit items-center gap-1.5 rounded-full border-[1.5px] border-black bg-white px-2.5 py-1 text-[13px] font-medium">
            <span className="text-[18px] leading-none" aria-hidden>{r.emoji}</span>
            <span className="max-w-[10rem] truncate">{nameOf(r.who)}</span>
          </motion.span>
        ))}
      </AnimatePresence>
    </div>
  );
}
