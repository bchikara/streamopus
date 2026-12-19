'use client';

import { useMemo, useState } from 'react';
import { Hand, MicOff, Search, VideoOff, X } from 'lucide-react';
import { Sheet } from '@/components/cue/Sheet';
import { BTN_SECONDARY, FOCUS, INPUT } from '@/components/tape/ui';
import { GuestRulesCard } from '@/components/studio/GuestRules';
import type { GuestCan } from '@/lib/studio/routing';
import { RoomSwitches, RowActions, WaitingList, type RoomActions, type RowPerson } from './HostControls';
import type { MeetingRoomView } from './useMeetingRoom';

/**
 * People in a large meeting (Zoom's Participants panel, Meet's People):
 * counts at the top, a search box, the waiting room first for the host, then
 * raised hands in the order they went up (numbered, Teams), then everyone.
 * A few hundred rows would be slow to draw and useless to scroll, so the list
 * shows the first 100 matches and says to search for the rest.
 */

const ROWS = 100;

interface Props {
  isOpen: boolean;
  onClose: () => void;
  me: string;
  runs: boolean;
  people: RowPerson[];
  hands: string[];
  spotlight: string | null;
  room: MeetingRoomView;
  actions: RoomActions;
  guestRules: { rules: GuestCan; onChange: (key: keyof GuestCan, on: boolean) => void };
}

function counts(people: RowPerson[]) {
  return { all: people.length, muted: people.filter((p) => !p.micOn).length, video: people.filter((p) => p.cameraOn).length };
}

function Hands({ hands, people, runs, me, actions }: { hands: string[]; people: Map<string, RowPerson>; runs: boolean; me: string; actions: RoomActions }) {
  if (hands.length === 0) return null;
  return (
    <section aria-label="Raised hands" data-testid="meeting-hands" className="rounded-[16px] border-[1.5px] border-black bg-white">
      <p className="px-3 pt-2.5 text-[13px] font-semibold">Raised hands ({hands.length})</p>
      <ol className="divide-y divide-black/10">
        {hands.map((id, n) => {
          const who = people.get(id);
          if (!who) return null;
          return (
            <li key={id} className="flex items-center gap-2 px-3 py-2">
              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[#C7F000] text-[12px] font-bold">{n + 1}</span>
              <Hand size={14} aria-hidden />
              <span className="min-w-0 flex-1 truncate text-[14px]">{who.name}{id === me ? ' (you)' : ''}</span>
              {runs && id !== me && <button type="button" className={`${BTN_SECONDARY} !py-0.5 !text-[12px]`} onClick={() => actions.lowerHand(id)}>Lower</button>}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function Row({ who, me, runs, spotlit, actions }: { who: RowPerson; me: string; runs: boolean; spotlit: boolean; actions: RoomActions }) {
  return (
    <li className="flex items-center gap-2 px-3 py-1.5" data-testid="people-row">
      <span className="min-w-0 flex-1 truncate text-[14px]">
        {who.name}{who.id === me ? ' (you)' : ''}
        {who.role !== 'guest' && <span className="ml-1.5 text-[12px] text-[#4A4E55]">{who.role === 'host' ? 'Host' : 'Co-host'}</span>}
      </span>
      {!who.micOn && <MicOff size={14} className="shrink-0 text-[#4A4E55]" aria-label="Muted" />}
      {!who.cameraOn && <VideoOff size={14} className="shrink-0 text-[#4A4E55]" aria-label="Video off" />}
      <RowActions who={who} spotlit={spotlit} actions={actions} canAct={runs && who.id !== me && (who.role === 'guest' || who.role === 'producer')} />
    </li>
  );
}

export function PeoplePanel(p: Props) {
  const [query, setQuery] = useState('');
  const byId = useMemo(() => new Map(p.people.map((x) => [x.id, x])), [p.people]);
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? p.people.filter((x) => x.name.toLowerCase().includes(q)) : p.people;
  }, [p.people, query]);
  const c = counts(p.people);
  return (
    <Sheet open={p.isOpen} onClose={p.onClose} side="right" docked bodyClassName="flex min-h-0 flex-1 flex-col"
      header={
        <div className="flex flex-shrink-0 items-center justify-between border-b-[1.5px] border-black px-4 py-3.5">
          <h2 id="cue-sheet-title" className="font-tape-display text-[18px] font-medium">People ({c.all})</h2>
          <button type="button" onClick={p.onClose} aria-label="Close people" className={`grid h-8 w-8 place-items-center rounded-full hover:bg-[#F6F7F8] max-sm:h-11 max-sm:w-11 ${FOCUS}`}><X className="h-4 w-4" /></button>
        </div>
      }>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3" data-testid="meeting-people">
        <p className="text-[13px] text-[#4A4E55]" data-testid="people-counts">{c.all} in the meeting · {c.video} with video · {c.muted} muted{p.room.waiting.length && p.runs ? ` · ${p.room.waiting.length} waiting` : ''}</p>
        {p.runs && <WaitingList waiting={p.room.waiting} room={p.room} notify={p.actions.notify} />}
        {p.runs && <RoomSwitches room={p.room} actions={p.actions} />}
        <Hands hands={p.hands} people={byId} runs={p.runs} me={p.me} actions={p.actions} />
        <label className="relative block">
          <span className="sr-only">Search people</span>
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#4A4E55]" aria-hidden />
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search people" className={`${INPUT} !pl-9`} />
        </label>
        <section aria-label="Everyone" className="rounded-[16px] border-[1.5px] border-black bg-white">
          <ul className="divide-y divide-black/10">
            {matches.slice(0, ROWS).map((who) => <Row key={who.id} who={who} me={p.me} runs={p.runs} spotlit={p.spotlight === who.id} actions={p.actions} />)}
          </ul>
          {matches.length === 0 && <p className="px-3 py-3 text-[13px] text-[#4A4E55]">Nobody here matches “{query.trim()}”.</p>}
          {matches.length > ROWS && <p className="px-3 py-2 text-[12px] text-[#4A4E55]">Showing {ROWS} of {matches.length}. Search to find someone.</p>}
        </section>
        {p.runs && <GuestRulesCard rules={p.guestRules.rules} onChange={p.guestRules.onChange} />}
      </div>
    </Sheet>
  );
}
