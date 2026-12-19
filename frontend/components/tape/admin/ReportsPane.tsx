'use client';

import { useState } from 'react';
import { useApiData } from '@/lib/net/useApiData';
import { loadReport, loadReports, reportAction, type ReportRow } from '@/lib/admin/adminApi';
import { LoadFailed } from '../states/LoadFailed';
import { RowsSkeleton } from '../states/Skeleton';
import { CHIP, FOCUS_INSET, SEGMENT, SEGMENTED, SELECTED } from '../ui';
import { NoteAction } from './NoteAction';

/**
 * The report queue (Linear-style list on the left, the open item on the
 * right): oldest open first, so nothing waits forever. Actions: dismiss, take
 * down (hidden everywhere public, owner emailed with how to appeal), warn,
 * suspend, and restore for a takedown that was wrong.
 */

const day = (iso: string) => new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function Detail({ id, onChanged, onPerson }: { id: string; onChanged: () => void; onPerson: (id: string) => void }) {
  const { data: r, error, retry } = useApiData(`admin-report:${id}`, () => loadReport(id));
  if (error && !r) return <LoadFailed error={error} what="this report" onRetry={retry} />;
  if (!r) return <RowsSkeleton label="Loading the report" />;
  const act = (action: string) => async (note: string) => {
    const done = await reportAction(r.id, action, note);
    if (done.ok) { retry(); onChanged(); }
    return done.ok ? { ok: true } : { ok: false, message: done.message };
  };
  return (
    <div className="space-y-4" data-testid="admin-report">
      <h2 className="font-tape-display text-[22px] font-semibold">{r.target.label || r.target.url}</h2>
      <div className="flex flex-wrap gap-2">
        <span className={CHIP}>{r.target.kind}</span><span className={CHIP}>{r.reason}</span><span className={CHIP}>{r.status}{r.action ? `: ${r.action}` : ''}</span>
        {r.down && <span className={CHIP}>taken down</span>}
        <span className={CHIP}>{r.sameTarget ?? 1} report(s) on this item</span><span className={CHIP}>{r.ownerReports ?? 0} on this owner</span>
      </div>
      {r.details && <p className="whitespace-pre-line rounded-[14px] bg-[#F6F7F8] p-3 text-[14px]">{r.details}</p>}
      <p className="text-[14px] text-[#4A4E55]">Sent {day(r.createdAt)}{r.email ? ` by ${r.email}` : ' anonymously'}.{r.target.url ? ` Link: ${r.target.url}` : ''}</p>
      {r.owner && <p className="text-[14px]">Owner: <button type="button" className="underline" onClick={() => onPerson(r.owner!.id)}>{r.owner.name} ({r.owner.email})</button>{r.owner.suspended ? ' · suspended' : ''}</p>}
      {r.note && <p className="text-[14px] text-[#4A4E55]">Staff note: {r.note}</p>}
      <div className="flex flex-wrap items-start gap-2">
        {r.status === 'open' && <>
          <NoteAction label="Dismiss" needNote={false} onRun={act('dismiss')} />
          {r.target.kind !== 'link' && <NoteAction label="Take down" danger onRun={act('takedown')} />}
          {r.owner && <NoteAction label="Warn owner" onRun={act('warn')} />}
          {r.owner && !r.owner.suspended && <NoteAction label="Suspend owner" danger onRun={act('suspend')} />}
        </>}
        {r.down && <NoteAction label="Restore" onRun={act('restore')} />}
      </div>
    </div>
  );
}

function List({ rows, selected, onOpen }: { rows: ReportRow[]; selected: string | null; onOpen: (id: string) => void }) {
  if (!rows.length) return <p className="p-3 text-[14px] text-[#6B6F76]">Nothing here.</p>;
  return (
    <ul className="divide-y divide-[#E3E5E8]">
      {rows.map((r) => (
        <li key={r.id}>
          <button type="button" onClick={() => onOpen(r.id)} data-testid={`report-row-${r.id}`} className={`w-full px-3 py-2 text-left ${selected === r.id ? SELECTED : 'hover:bg-[#F6F7F8]'} ${FOCUS_INSET}`}>
            <span className="block truncate text-[14px] font-medium">{r.target.label || r.target.url}</span>
            <span className="block text-[12px] opacity-80">{r.reason} · {r.owner?.email ?? 'no owner'} · {day(r.createdAt)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

export function ReportsPane({ initial, onPerson }: { initial: string | null; onPerson: (id: string) => void }) {
  const [view, setView] = useState<'open' | 'handled' | 'all'>('open');
  const [selected, setSelected] = useState<string | null>(initial);
  const { data, error, retry } = useApiData(`admin-reports:${view}`, () => loadReports(view), { pollMs: 30_000 });
  return (
    <div className="grid gap-4 lg:grid-cols-[340px_minmax(0,1fr)]">
      <div className="space-y-3">
        <div role="radiogroup" aria-label="Reports" className={SEGMENTED}>
          {(['open', 'handled', 'all'] as const).map((v) => <button key={v} type="button" role="radio" aria-checked={view === v} className={SEGMENT} onClick={() => setView(v)}>{v === 'open' ? `Open${data ? ` (${data.open})` : ''}` : v === 'handled' ? 'Handled' : 'All'}</button>)}
        </div>
        <div className="rounded-[14px] border-[1.5px] border-black bg-white">
          {error && !data ? <div className="p-3"><LoadFailed error={error} what="reports" onRetry={retry} compact /></div> : !data ? <div className="p-3"><RowsSkeleton label="Loading reports" /></div> : <List rows={data.rows} selected={selected} onOpen={setSelected} />}
        </div>
      </div>
      <div>{selected ? <Detail key={selected} id={selected} onChanged={retry} onPerson={onPerson} /> : <p className="text-[14px] text-[#6B6F76]">Pick a report.</p>}</div>
    </div>
  );
}
