'use client';

import type { Socket } from 'socket.io-client';
import { MonitorPlay } from 'lucide-react';
import { useStageState } from '@/lib/studio/stageStore';
import type { StudioParticipant } from '@/contexts/ResilientStudioContext';
import { Switch } from '@/components/tape/settings/parts';
import { BTN_SECONDARY } from '@/components/tape/ui';
import { decksOf, maySlide } from '@/lib/stage/presenter';
import { openPresenterWindow } from './ProgramAnnotate';

/**
 * "Can advance slides" per guest, in People (StreamYard hands a guest the
 * slides the same way; Zoom's "Allow to share" is per person too). The host
 * and producers always can. The server checks it on every slide change,
 * drawing and note (backend utils/presenter.ts).
 */
export function PresenterGrants({ socket, sessionId, participants }: { socket: Socket | null; sessionId: string; participants: Map<string, StudioParticipant> }) {
  const state = useStageState();
  const guests = Array.from(participants.values()).filter((p) => (p.role ?? 'guest') === 'guest');
  if (!guests.length) return null;
  const presenters = state?.presenters ?? [];
  return (
    <section aria-label="Can advance slides" data-testid="presenter-grants" className="rounded-[16px] border-[1.5px] border-black bg-white">
      <p className="px-3 pt-2.5 text-[13px] font-semibold text-black">Can advance slides</p>
      <p className="px-3 text-[12px] text-[#4A4E55]">They get Next, Previous, the presenter view and the pen.</p>
      <ul className="divide-y divide-black/10">
        {guests.map((p) => {
          const name = p.userName || 'Guest';
          const on = presenters.includes(p.userId);
          return (
            <li key={p.userId} className="flex items-center gap-3 px-3 py-2.5">
              <p className="min-w-0 flex-1 truncate text-[14px] font-medium text-black">{name}</p>
              <Switch on={on} label={`${name} can advance slides`} onChange={(next) => socket?.emit('presenter:set', { sessionId, userId: p.userId, on: next })} />
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * A guest named presenter: one button to open the presenter window, shown while a deck is on air.
 * `phoneRow`: the caller places it (GuestStudio puts it in one flex row with the round panel tabs at
 * the top right), and on phones it is a round icon button with its words kept for screen readers, the
 * way Meet's mobile lines up its corner controls instead of stacking one over another or over the stage.
 * In the row it follows the tabs' width, so a new tab never pushes the tabs over it.
 */
export function PresenterEntry({ sessionId, me, phoneRow = false }: { sessionId: string; me: string; phoneRow?: boolean }) {
  const state = useStageState();
  if (!maySlide(state, me) || me === state?.hostId || !decksOf(state?.scene?.active).length) return null;
  const phone = phoneRow ? 'max-sm:!h-11 max-sm:!w-11 max-sm:justify-center max-sm:!p-0' : '';
  const button = (
    <button type="button" onClick={() => openPresenterWindow(sessionId)} data-testid="presenter-open" title="Open presenter view" className={`${BTN_SECONDARY} !px-3 !py-1 !text-[13px] ${phone}`}>
      <MonitorPlay size={phoneRow ? 18 : 14} className={phoneRow ? 'sm:h-3.5 sm:w-3.5' : ''} aria-hidden /> <span className={phoneRow ? 'max-sm:sr-only' : ''}>You present: open presenter view</span>
    </button>
  );
  return phoneRow ? button : <div className="absolute right-3 top-3 z-20">{button}</div>;
}
