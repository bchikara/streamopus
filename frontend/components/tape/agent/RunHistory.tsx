'use client';

import type { RunSummary } from '@/lib/agent/api';
import { runCost, STATUS_LABEL } from '@/lib/agent/view';
import { FOCUS_INSET, LIST_CARD } from '../ui';

/** Past tasks (Linear's agent session list): what was asked, how it ended, and what it cost in tasks. Kept 90 days. */
export function RunHistory({ runs, onOpen }: { runs: RunSummary[] | null; onOpen: (id: string) => void }) {
  if (runs === null) return <p className="text-[14px] text-[#4A4E55]">Loading your tasks</p>;
  if (!runs.length) return <p className="text-[14px] text-[#4A4E55]">No tasks yet. What you ask Ask Cue shows up here for 90 days.</p>;
  return (
    <ul aria-label="Past tasks" className={LIST_CARD} data-testid="ask-cue-history">
      {runs.map((r) => (
        <li key={r.id}>
          <button type="button" onClick={() => onOpen(r.id)} className={`block w-full px-3 py-2.5 text-left hover:bg-[#F6F7F8] ${FOCUS_INSET}`}>
            <span className="line-clamp-2 block break-words text-[14px]">{r.task}</span>
            <span className="mt-0.5 flex flex-wrap gap-x-3 text-[13px] text-[#4A4E55]">
              <span>{STATUS_LABEL[r.status]}</span>
              <span>{runCost(r)}</span>
              <span>{new Date(r.startedAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
