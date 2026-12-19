'use client';

import { useState } from 'react';
import { useApiData } from '@/lib/net/useApiData';
import { caseStep, loadCase, loadCases, type DmcaCaseView } from '@/lib/admin/adminApi';
import { LoadFailed } from '../states/LoadFailed';
import { RowsSkeleton } from '../states/Skeleton';
import { CHIP, FOCUS_INSET, SEGMENT, SEGMENTED, SELECTED } from '../ui';
import { NoteAction } from './NoteAction';

/**
 * Copyright notices: received -> take down (a strike on the owner) or reject;
 * after the owner's counter-notice, restore once the waiting period is over,
 * or uphold when the complainant says they went to court. Three upheld
 * strikes in a year suspend the owner (the server does it and logs it).
 */

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

function Detail({ id, onChanged, onPerson }: { id: string; onChanged: () => void; onPerson: (id: string) => void }) {
  const { data, error, retry } = useApiData(`admin-dmca:${id}`, () => loadCase(id));
  if (error && !data) return <LoadFailed error={error} what="this notice" onRetry={retry} />;
  if (!data) return <RowsSkeleton label="Loading the notice" />;
  const c = data.case;
  const step = (s: 'takedown' | 'reject' | 'restore' | 'uphold') => async (note: string) => {
    const done = await caseStep(c.id, s, note);
    if (done.ok) { retry(); onChanged(); }
    return done.ok ? { ok: true } : { ok: false, message: done.message };
  };
  return (
    <div className="space-y-4" data-testid="admin-dmca">
      <h2 className="font-tape-display text-[22px] font-semibold">{c.work.slice(0, 120)}</h2>
      <div className="flex flex-wrap gap-2"><span className={CHIP}>{c.status}</span>{c.strike && <span className={CHIP}>strike</span>}<span className={CHIP}>owner has {data.strikes} strike(s)</span></div>
      <p className="text-[14px]">From {c.complainant.name}{c.complainant.onBehalfOf ? ` for ${c.complainant.onBehalfOf}` : ''} · {c.complainant.email} · {c.complainant.phone}<br />{c.complainant.address}</p>
      <ul className="space-y-1 text-[14px]">
        {c.targets.map((t, i) => <li key={i}>{t.kind === 'link' ? `Not a Cue page: ${t.url}` : `${t.kind}: ${t.label}`}</li>)}
        {!c.targets.length && <li>No link matched anything on Cue.</li>}
      </ul>
      {c.ownerId && <button type="button" className="text-[14px] underline" onClick={() => onPerson(c.ownerId!)}>Open the owner&apos;s account</button>}
      {c.counter && <p className="whitespace-pre-line rounded-[14px] bg-[#F6F7F8] p-3 text-[14px]">Counter-notice from {c.counter.name} ({c.counter.email}): {c.counter.explanation}{c.restoreAfter ? `\nMay be restored after ${day(c.restoreAfter)}.` : ''}</p>}
      <div className="flex flex-wrap items-start gap-2">
        {c.status === 'received' && <><NoteAction label="Take down" danger onRun={step('takedown')} /><NoteAction label="Reject" onRun={step('reject')} /></>}
        {c.status === 'countered' && <><NoteAction label="Restore" onRun={step('restore')} /><NoteAction label="Uphold (suit filed)" onRun={step('uphold')} /></>}
      </div>
    </div>
  );
}

export function DmcaPane({ onPerson }: { onPerson: (id: string) => void }) {
  const [view, setView] = useState<'open' | 'closed' | 'all'>('open');
  const [selected, setSelected] = useState<string | null>(null);
  const { data, error, retry } = useApiData(`admin-dmca-list:${view}`, () => loadCases(view), { pollMs: 30_000 });
  const rows: DmcaCaseView[] = data ?? [];
  return (
    <div className="grid gap-4 lg:grid-cols-[340px_minmax(0,1fr)]">
      <div className="space-y-3">
        <div role="radiogroup" aria-label="Notices" className={SEGMENTED}>
          {(['open', 'closed', 'all'] as const).map((v) => <button key={v} type="button" role="radio" aria-checked={view === v} className={SEGMENT} onClick={() => setView(v)}>{v[0].toUpperCase() + v.slice(1)}</button>)}
        </div>
        <div className="rounded-[14px] border-[1.5px] border-black bg-white">
          {error && !data ? <div className="p-3"><LoadFailed error={error} what="notices" onRetry={retry} compact /></div>
            : !data ? <div className="p-3"><RowsSkeleton label="Loading notices" /></div>
              : !rows.length ? <p className="p-3 text-[14px] text-[#6B6F76]">Nothing here.</p>
                : <ul className="divide-y divide-[#E3E5E8]">{rows.map((c) => (
                  <li key={c.id}><button type="button" data-testid={`dmca-row-${c.id}`} onClick={() => setSelected(c.id)} className={`w-full px-3 py-2 text-left ${selected === c.id ? SELECTED : 'hover:bg-[#F6F7F8]'} ${FOCUS_INSET}`}>
                    <span className="block truncate text-[14px] font-medium">{c.work}</span><span className="block text-[12px] opacity-80">{c.status} · {c.complainant.name} · {day(c.createdAt)}</span>
                  </button></li>))}</ul>}
        </div>
      </div>
      <div>{selected ? <Detail key={selected} id={selected} onChanged={retry} onPerson={onPerson} /> : <p className="text-[14px] text-[#6B6F76]">Pick a notice.</p>}</div>
    </div>
  );
}
