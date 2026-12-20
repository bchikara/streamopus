'use client';

import { useState } from 'react';
import { CalendarClock, Loader2 } from 'lucide-react';
import { BTN_PRIMARY_SM, BTN_SECONDARY, INPUT } from '../ui';
import { DripDialog } from '../publish/DripDialog';
import type { Moment } from './data';
import type { MomentActions } from './useMomentActions';
import { KEEP_MAX, TOP_CHOICES, keptLine, keptState, pickToKeep } from '@/lib/clips/keepMany';

/**
 * Keep all / Keep top N over a session's moments, then drip the kept clips
 * (tracker ux-bulk-quick-wins). Patterns: Gmail and Linear bulk select (one
 * action over the list as shown, the count in the label, the state of each
 * row stays on its own row), and Opus Clip's "export top clips". The kept set
 * is carried into Drip clips already ticked, so nothing is ticked twice.
 * Rejected: a confirm dialog before keeping (Keep is undoable per row and only
 * cuts files; nothing is posted), and dripping before the cuts are done (Drip
 * only reads clips with a file, so the button waits and says why).
 */

export function MomentBulk({ sorted, all, a }: { sorted: Moment[]; all: Moment[]; a: MomentActions }) {
  const [top, setTop] = useState<number>(TOP_CHOICES[0]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [drip, setDrip] = useState(false);
  const [scheduled, setScheduled] = useState(false);
  const waiting = pickToKeep(sorted, 'all');
  const state = keptState(a.kept, all);
  const line = keptLine(state);

  const run = async (n: number | 'all') => {
    const ids = pickToKeep(sorted, n);
    if (!ids.length) return;
    setBusy(true); setProblem(''); setScheduled(false);
    const r = await a.keepMany(ids.map((id) => all.find((m) => m.id === id)).filter((m): m is Moment => Boolean(m)));
    setBusy(false);
    if (r.stopped) setProblem(`${r.done} kept. ${r.stopped}`);
  };

  if (!waiting.length && !line) return null;
  return (
    <div data-testid="moment-bulk" className="mb-3 flex flex-wrap items-center gap-2 rounded-[16px] bg-[#F6F7F8] p-3">
      {waiting.length > 0 && <>
        <button type="button" disabled={busy} onClick={() => { void run('all'); }} className={BTN_SECONDARY} data-testid="keep-all">
          {busy && <Loader2 size={14} className="animate-spin" aria-hidden />}Keep all ({Math.min(waiting.length, KEEP_MAX)})
        </button>
        <span className="flex items-center gap-1.5">
          <button type="button" disabled={busy} onClick={() => { void run(top); }} className={BTN_SECONDARY} data-testid="keep-top">Keep top</button>
          <select aria-label="How many of the best to keep" value={top} onChange={(e) => setTop(Number(e.target.value))} className={`${INPUT} !w-auto !py-1.5`} data-testid="keep-top-count">
            {TOP_CHOICES.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
          <span className="text-[13px] text-[#6B6F76]">by score</span>
        </span>
      </>}
      {line && (
        <span className="ml-auto flex flex-wrap items-center gap-2">
          <span role="status" className="text-[14px] text-[#4A4E55]" data-testid="kept-line">{scheduled ? `${line} Drip scheduled: see Publish > Posts.` : line}</span>
          <button type="button" disabled={!state.ready.length || state.cutting > 0} onClick={() => setDrip(true)} className={BTN_PRIMARY_SM} data-testid="drip-kept"
            title={state.cutting ? 'Drip opens once every kept clip is cut' : undefined}>
            <CalendarClock size={14} aria-hidden />{state.cutting ? 'Waiting for cuts' : `Drip ${state.ready.length} kept clip${state.ready.length === 1 ? '' : 's'}`}
          </button>
        </span>
      )}
      {problem && <p role="alert" className="w-full text-[14px] text-[#C42A14]">{problem}</p>}
      {drip && <DripDialog open onClose={() => setDrip(false)} onDone={() => setScheduled(true)} preselect={state.ready} />}
    </div>
  );
}
