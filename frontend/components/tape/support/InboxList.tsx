'use client';

import { FOCUS, SELECTED } from '../ui';
import { slaLabel, waitingLabel } from '@/lib/support/inboxFormat';
import type { InboxList as InboxData, InboxRow, InboxView } from '@/lib/support/inboxApi';

/**
 * The inbox's left two columns. Views like Help Scout's folders (Waiting,
 * Mine, Unassigned, Answered, Closed, All) with counts for the open ones; the
 * selected view is a black pill like every side list in Cue. Rows follow
 * Plain: who, the last line, and an SLA chip that turns red when the
 * reply-time promise is broken. Waiting is sorted by who waited longest.
 */

export const VIEWS: Array<{ id: InboxView; label: string }> = [
  { id: 'waiting', label: 'Waiting for us' },
  { id: 'mine', label: 'Assigned to me' },
  { id: 'unassigned', label: 'Unassigned' },
  { id: 'answered', label: 'Answered' },
  { id: 'closed', label: 'Closed' },
  { id: 'all', label: 'All' },
];

export function ViewList({ view, counts, onView }: { view: InboxView; counts?: InboxData['counts']; onView: (v: InboxView) => void }) {
  return (
    <nav aria-label="Inbox views">
      <ul className="flex gap-1 overflow-x-auto lg:flex-col">
        {VIEWS.map((v) => {
          const n = counts?.[v.id];
          return (
            <li key={v.id} className="shrink-0">
              <button
                type="button"
                aria-current={view === v.id ? 'page' : undefined}
                onClick={() => onView(v.id)}
                className={`flex w-full items-center justify-between gap-3 rounded-full px-3.5 py-2 text-left text-[14px] ${view === v.id ? SELECTED : 'text-[#4A4E55] hover:bg-[#F6F7F8] hover:text-black'} ${FOCUS}`}
              >
                <span className="whitespace-nowrap">{v.label}</span>
                {typeof n === 'number' && n >= 0 && <span className="tabular-nums text-[13px] opacity-80">{n}</span>}
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

const CHIP_TONE: Record<string, string> = {
  breached: 'bg-[#FF3B1F] text-white',
  soon: 'bg-black text-white',
  ok: 'bg-white text-[#4A4E55] ring-1 ring-[#E3E5E8]',
};

export function SlaChip({ row, now }: { row: Pick<InboxRow, 'sla' | 'dueAt'>; now: number }) {
  const label = slaLabel(row.sla, row.dueAt, now);
  if (!label) return null;
  return <span className={`shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-[12px] font-medium ${CHIP_TONE[row.sla] ?? ''}`}>{label}</span>;
}

function Row({ row, selected, now, onOpen }: { row: InboxRow; selected: boolean; now: number; onOpen: () => void }) {
  const waiting = waitingLabel(row.waitingSince, now);
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        aria-current={selected ? 'true' : undefined}
        className={`block w-full px-4 py-3 text-left ${selected ? 'bg-[#F6F7F8]' : 'hover:bg-[#F6F7F8]'} ${FOCUS}`}
      >
        <span className="flex items-center gap-2">
          <span className={`min-w-0 flex-1 truncate text-[15px] ${row.state === 'waiting' ? 'font-semibold' : 'font-medium'}`}>{row.person.name}</span>
          <SlaChip row={row} now={now} />
        </span>
        <span className="mt-0.5 block truncate text-[14px] text-[#4A4E55]">{row.lastFrom === 'team' ? 'You: ' : ''}{row.preview}</span>
        <span className="mt-1 flex flex-wrap items-center gap-x-2 text-[12px] text-[#6B6F76]">
          <span className="capitalize">{row.role}</span>
          {waiting && <span>{waiting}</span>}
          <span>{row.assignee ? row.assignee.name : 'Unassigned'}</span>
          {row.notes > 0 && <span>{row.notes} {row.notes === 1 ? 'note' : 'notes'}</span>}
        </span>
      </button>
    </li>
  );
}

export function ThreadRows({ rows, selected, now, onOpen, empty }: { rows: InboxRow[]; selected: string | null; now: number; onOpen: (id: string) => void; empty: string }) {
  if (!rows.length) return <p role="status" className="px-4 py-10 text-center text-[14px] text-[#4A4E55]">{empty}</p>;
  return (
    <ul className="divide-y divide-[#E3E5E8]">
      {rows.map((r) => <Row key={r.id} row={r} selected={selected === r.id} now={now} onOpen={() => onOpen(r.id)} />)}
    </ul>
  );
}

export const EMPTY: Record<InboxView, string> = {
  waiting: 'Nobody is waiting for a reply.',
  mine: 'Nothing assigned to you.',
  unassigned: 'Every open conversation has an owner.',
  answered: 'No answered conversations still open.',
  closed: 'Nothing closed yet.',
  all: 'No support conversations yet.',
};
