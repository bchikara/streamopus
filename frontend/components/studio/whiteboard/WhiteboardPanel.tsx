'use client';

import { Download, PenLine } from 'lucide-react';
import { Sheet } from '@/components/cue/Sheet';
import { Switch } from '@/components/tape/settings/parts';
import { BTN_PRIMARY, BTN_SECONDARY, SEGMENT, SEGMENTED } from '@/components/tape/ui';
import { useParticipants } from '@/contexts/studioStores';
import type { AirMode } from '@/lib/stage/whiteboardDoc';
import { downloadPdf } from '@/lib/stage/whiteboardRender';
import { logger } from '@/lib/logger';
import { useWhiteboard, type BoardHandle, type Whiteboard } from './useWhiteboard';

/**
 * The whiteboard's controls for the host and producers, in the studio's one
 * side-panel slot: open or close it for everyone, put it on the stream (full
 * picture, or beside the people like StreamYard's and Teams' content
 * layouts), and choose which guests may draw (per person, like Zoom's
 * "Allow to share"). Drawing itself happens on the stage.
 */

const AIR: ReadonlyArray<{ id: AirMode; label: string }> = [
  { id: 'off', label: 'Off' },
  { id: 'full', label: 'Full screen' },
  { id: 'side', label: 'Beside people' },
];

function Drawers({ board }: { board: Whiteboard }) {
  const participants = useParticipants();
  const guests = Array.from(participants.values()).filter((p) => (p.role ?? 'guest') === 'guest');
  return (
    <section aria-label="Can draw on whiteboard" data-testid="board-drawers" className="rounded-[16px] border-[1.5px] border-black bg-white">
      <p className="px-3 pt-2.5 text-[13px] font-semibold">Can draw on whiteboard</p>
      <p className="px-3 pb-1 text-[12px] text-[#4A4E55]">You and producers always can. Guests watch until you switch them on.</p>
      {guests.length === 0 ? <p className="px-3 pb-3 text-[13px] text-[#4A4E55]">No guests here yet.</p> : (
        <ul className="divide-y divide-black/10">
          {guests.map((p) => {
            const name = p.userName || 'Guest';
            const on = board.doc.drawers.includes(p.userId);
            return (
              <li key={p.userId} className="flex items-center gap-3 px-3 py-2.5">
                <p className="min-w-0 flex-1 truncate text-[14px] font-medium">{name}</p>
                <Switch on={on} label={`${name} can draw on the whiteboard`} onChange={(next) => board.queue({ t: 'drawer', user: p.userId, on: next })} />
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** Reads the board store and the participants itself, so the studio passes only stable props. */
export function WhiteboardPanel({ isOpen, onClose, handle, title }: { isOpen: boolean; onClose: () => void; handle: BoardHandle; title: string }) {
  const board = useWhiteboard(handle);
  const { doc } = board;
  const drawn = doc.pages.some((p) => p.items.length > 0);
  return (
    <Sheet open={isOpen} onClose={onClose} side="right" docked title="Whiteboard">
      <div className="space-y-3 bg-[#F6F7F8] p-3 pb-6" data-testid="board-panel">
        {doc.open ? (
          <button type="button" onClick={() => board.queue({ t: 'open', on: false })} data-testid="board-close" className={`${BTN_SECONDARY} w-full`}>Close whiteboard for everyone</button>
        ) : (
          <button type="button" onClick={() => board.queue({ t: 'open', on: true })} data-testid="board-open" className={`${BTN_PRIMARY} w-full`}><PenLine size={16} aria-hidden /> Open whiteboard</button>
        )}
        <p className="px-1 text-[12px] text-[#4A4E55]">Everyone in the studio sees it on the stage. It is saved with the session in your Library.</p>
        <section aria-label="On the stream" className="space-y-2 rounded-[16px] border-[1.5px] border-black bg-white p-3">
          <p className="text-[13px] font-semibold">On the stream</p>
          <div role="radiogroup" aria-label="Whiteboard on the stream" className={SEGMENTED}>
            {AIR.map((a) => (
              <button key={a.id} type="button" role="radio" aria-checked={doc.air === a.id} disabled={!doc.open && a.id !== 'off'} data-testid={`board-air-${a.id}`}
                onClick={() => board.queue({ t: 'air', mode: a.id })} className={`${SEGMENT} flex-1 !px-2 disabled:opacity-40`}>{a.label}</button>
            ))}
          </div>
          <p className="text-[12px] text-[#4A4E55]">{doc.open ? 'Viewers and the recording of the program see the page you are on.' : 'Open the whiteboard first.'} You can also add it to a scene as a source.</p>
        </section>
        <Drawers board={board} />
        <button type="button" disabled={!drawn} onClick={() => void downloadPdf(doc.pages, `${title || 'Whiteboard'} whiteboard.pdf`).catch((e: unknown) => logger.warn('Whiteboard PDF failed', e))} className={`${BTN_SECONDARY} w-full`}>
          <Download size={15} aria-hidden /> Download all pages (PDF)
        </button>
      </div>
    </Sheet>
  );
}
