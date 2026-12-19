'use client';

import { useEffect, useMemo, useState } from 'react';
import { Clapperboard } from 'lucide-react';
import { api } from '@/lib/api';
import { spans } from '@/lib/edit/doc';
import { shotTicks, splitAtShots, ticksIn, type ShotMap } from '@/lib/edit/smartTools';
import { FOCUS } from '@/components/tape/ui';
import type { Editor } from '../editor';
import { GRIP_H, PAD_X, TRACK_TOP } from './geometry';

/**
 * Shot changes in the footage, as suggestions on the timeline. The pattern
 * is Premiere's Scene Edit Detection with "Create markers" rather than
 * "Apply cuts": detection only marks where the picture changes (small ticks
 * on the clips' grip strip), and nothing is cut until the person asks with
 * Split at shots, for the selected clip or stretch, as one undo step. Users
 * of both Premiere and Resolve complain about false cuts on camera moves and
 * flashes; showing ticks first keeps a wrong one harmless.
 *
 * The analysis runs once per file in the background (backend
 * services/trackShots.ts); until it is done the timeline simply has no ticks
 * and asks again now and then.
 */

interface ShotsReply { success?: boolean; sources?: Array<{ id: string; status: string; cuts?: number[] }> }
const RETRY_MS = 10_000;
const MAX_TRIES = 60;
/** Ticks closer than this on screen are thinned (zoom in to see each). */
const TICK_GAP_PX = 4;

/** Every source's shot changes, asked for again while any file is still being read. */
export function useShots(editor: Editor): number[] {
  const { editId, store } = editor;
  const mainId = editor.source.recordingId;
  const ids = (store.doc.sources ?? []).map((s) => s.id).join(',');
  const [shots, setShots] = useState<ShotMap>(() => new Map());
  useEffect(() => {
    let alive = true;
    let timer: number | undefined;
    const ask = (tries: number) => {
      void (api.get(`/api/edits/${editId}/shots${ids ? `?sources=${ids}` : ''}`) as Promise<ShotsReply>).then((r) => {
        if (!alive || !r.success || !Array.isArray(r.sources)) return;
        setShots(new Map(r.sources.filter((s) => s.status === 'ready' && Array.isArray(s.cuts)).map((s) => [s.id === mainId ? null : s.id, s.cuts ?? []])));
        if (r.sources.some((s) => s.status === 'preparing') && tries < MAX_TRIES) timer = window.setTimeout(() => ask(tries + 1), RETRY_MS);
      }).catch(() => undefined);
    };
    ask(0);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [editId, ids, mainId]);
  return useMemo(() => shotTicks(store.doc, shots), [store.doc, shots]);
}

/** The ticks, drawn only for the visible stretch (`from..to`, content pixels). */
export function ShotTicks({ ticks, pps, from, to }: { ticks: ReadonlyArray<number>; pps: number; from: number; to: number }) {
  let lastX = -Infinity;
  return (
    <div aria-hidden data-testid="edit-shot-ticks" data-count={ticks.length} className="pointer-events-none absolute inset-0 z-[3]">
      {ticks.map((t) => {
        const x = PAD_X + t * pps;
        if (x - lastX < TICK_GAP_PX || x < from || x > to) return null;
        lastX = x;
        return <span key={t} data-testid="edit-shot-tick" className="absolute w-[2px] -translate-x-1/2 rounded-full bg-[#4A4E55]" style={{ left: x, top: TRACK_TOP + 3, height: GRIP_H - 6 }} />;
      })}
    </div>
  );
}

/** The stretch Split at shots works on: the selected clip, or the selected stretch of edited time. */
function targetOf(editor: Editor): { from: number; to: number } | null {
  const sel = editor.selection;
  if (sel?.kind === 'range') return { from: sel.from, to: sel.to };
  if (sel?.kind === 'clip') { const hit = spans(editor.store.doc).find((s) => s.clip.id === sel.id); return hit ? { from: hit.from, to: hit.to } : null; }
  return null;
}

/** "Split at shots" for the selection; shown only when there is a shot change inside it. */
export function SplitAtShots({ editor, ticks, className }: { editor: Editor; ticks: ReadonlyArray<number>; className: string }) {
  const target = targetOf(editor);
  const inside = target ? ticksIn(ticks, target.from, target.to).length : 0;
  if (!target || inside === 0) return null;
  const run = () => {
    const made = splitAtShots(editor.store.doc, ticks, target.from, target.to);
    if (!made) { editor.store.say('Those shot changes are too close to an edge to split.'); return; }
    editor.store.commit(made.doc, `Split at ${made.count} ${made.count === 1 ? 'shot' : 'shots'}`);
  };
  return (
    <button type="button" data-testid="edit-split-shots" onClick={run} title="Split where the picture changes shot" className={`${className} ${FOCUS}`}>
      <Clapperboard size={14} aria-hidden /> Split at shots <span className="tabular-nums text-[#4A4E55]">{inside}</span>
    </button>
  );
}
