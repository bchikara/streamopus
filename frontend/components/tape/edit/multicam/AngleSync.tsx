'use client';

import { useMemo, useState } from 'react';
import { AudioLines, Loader2, Minus, Plus } from 'lucide-react';
import { applySync, camOffsetOf, defaultReference, driftMs, frameSec, matchWords, nudgeCam, syncFilesOf, syncTargets, withCamOffsets, type SyncFile, type SyncResult } from '@/lib/edit/angleSync';
import { syncBySound } from '@/lib/edit/angleSyncApi';
import { logger } from '@/lib/logger';
import { BTN_PRIMARY_SM, FOCUS } from '@/components/tape/ui';
import type { EditSource } from '@/lib/edit/api';
import type { Editor } from '../editor';

/**
 * Sync by sound for the cameras of the source under the playhead (lib/edit/angleSync.ts), inline
 * under the angle strip so the result is watched while it is checked. Premiere's "Synchronize" by
 * audio, Final Cut's "Synchronize clips" and PluralEyes are the reference: pick the reference, sync,
 * each camera says how sure the match is or why it did not match, and any camera can be nudged by a
 * frame or 10 ms afterwards (the multitrack dialog's controls, library/MultitrackSync.tsx). The sync
 * is one undo step; so is each nudge. Calm: red only when the request itself failed.
 */

type Phase = { step: 'idle' } | { step: 'syncing' } | { step: 'done'; results: SyncResult[]; reference: string } | { step: 'failed'; message: string };

const ms = (sec: number) => `${sec > 0 ? '+' : sec < 0 ? '-' : ''}${Math.round(Math.abs(sec) * 1000)} ms`;
const STEP = `grid h-7 min-w-7 place-items-center rounded-full border-[1.5px] border-black bg-white px-1.5 text-[12px] font-medium hover:bg-[#F6F7F8] disabled:opacity-40 ${FOCUS}`;

/** What one camera's row says after a sync. */
function resultLine(r: SyncResult | undefined, duration: number): string {
  if (!r) return '';
  if (!r.found) return `${matchWords(r)}: ${r.reason ?? 'its sound does not match the reference.'}`;
  const drift = driftMs(r.driftPpm, duration);
  return `${matchWords(r)} (${Math.round(r.confidence * 100)}%)${drift ? ` · drifts ${drift} ms by the end, nudge it there if needed` : ''}`;
}

function CamRow({ f, offset, result, duration, busy, onNudge, onReset }: { f: SyncFile; offset: number; result?: SyncResult; duration: number; busy: boolean; onNudge: (sec: number) => void; onReset: () => void }) {
  const frame = frameSec(f.fps);
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2" data-testid="angle-sync-row" data-cam={f.id}>
      <span className="min-w-[120px] flex-1 truncate text-[13px] font-medium">{f.label}</span>
      <span className={`text-[12px] ${result && !result.found ? 'text-[#4A4E55]' : 'text-[#6B6F76]'}`} role="status">{resultLine(result, duration) || (f.hasAudio ? '' : 'No sound in this file: nudge it by hand')}</span>
      <div className="flex items-center gap-1" aria-label={`Move ${f.label}`}>
        <button type="button" disabled={busy} onClick={() => onNudge(-frame)} className={STEP} aria-label="One frame earlier"><Minus size={12} aria-hidden />1f</button>
        <button type="button" disabled={busy} onClick={() => onNudge(-0.01)} className={STEP} aria-label="10 ms earlier"><Minus size={12} aria-hidden />10ms</button>
        <span className="min-w-[72px] text-center text-[12px] tabular-nums" data-testid="angle-sync-offset">{offset === 0 ? 'Not moved' : ms(offset)}</span>
        <button type="button" disabled={busy} onClick={() => onNudge(0.01)} className={STEP} aria-label="10 ms later"><Plus size={12} aria-hidden />10ms</button>
        <button type="button" disabled={busy} onClick={() => onNudge(frame)} className={STEP} aria-label="One frame later"><Plus size={12} aria-hidden />1f</button>
        {offset !== 0 && <button type="button" disabled={busy} onClick={onReset} className={`ml-1 text-[12px] underline ${FOCUS}`}>Reset</button>}
      </div>
    </li>
  );
}

function useSync(editor: Editor, files: SyncFile[]) {
  const [phase, setPhase] = useState<Phase>({ step: 'idle' });
  const run = async (reference: string) => {
    const targets = syncTargets(files, reference);
    if (!targets.length) { setPhase({ step: 'failed', message: 'No other camera here has sound to sync by. Nudge them by hand.' }); return; }
    setPhase({ step: 'syncing' });
    try {
      const answer = await syncBySound(editor.editId, reference, targets.map((f) => f.id));
      if (!answer.ok) { setPhase({ step: 'failed', message: answer.message }); return; }
      const next = applySync(editor.store.current(), reference, answer.results);
      if (next) editor.store.commit(next, 'Synced cameras by sound');
      setPhase({ step: 'done', results: answer.results, reference });
    } catch (e) {
      logger.warn('editor: sync by sound failed', e);
      setPhase({ step: 'failed', message: 'Could not sync these cameras. Try again.' });
    }
  };
  return { phase, run };
}

/** The panel for one source's cameras. */
export function AngleSync({ editor, source }: { editor: Editor; source: EditSource }) {
  const doc = editor.store.doc;
  const files = useMemo(() => syncFilesOf(source.people, doc), [source.people, doc]);
  const [picked, setPicked] = useState<string | null>(null);
  const reference = picked ?? defaultReference(files);
  const { phase, run } = useSync(editor, files);
  const busy = phase.step === 'syncing';
  const cams = files.filter((f) => f.movable && f.id !== reference);
  const results = phase.step === 'done' ? phase.results : [];
  const found = results.filter((r) => r.found).length;
  const commit = (next: ReturnType<typeof nudgeCam>, label: string) => { if (next) editor.store.commit(next, label); };
  const summary = phase.step === 'syncing' ? 'Syncing by sound… (up to a minute for long files)'
    : phase.step === 'failed' ? phase.message
      : phase.step === 'done' ? (found ? `${found} of ${results.length} synced. Watch a moment where someone claps or speaks, and nudge if needed.` : 'No camera matched the reference. Try another reference, or nudge them by hand.')
        : 'Line up cameras that were recorded apart: pick the sound to follow, then sync.';
  return (
    <section aria-label="Sync cameras by sound" data-testid="angle-sync" className="border-t border-[#E3E5E8] bg-[#F6F7F8] px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1.5 text-[12px] text-[#4A4E55]">Follow
          <select aria-label="Reference sound" data-testid="angle-sync-reference" value={reference ?? ''} disabled={busy} onChange={(e) => setPicked(e.target.value)}
            className={`h-8 rounded-full border-[1.5px] border-black bg-white px-2 text-[12px] font-medium ${FOCUS}`}>
            {files.filter((f) => f.hasAudio).map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
          </select>
        </label>
        <button type="button" data-testid="angle-sync-run" disabled={busy || !reference} onClick={() => reference && void run(reference)} className={`${BTN_PRIMARY_SM} !px-3 !py-1 !text-[12px]`}>
          {busy ? <Loader2 size={13} className="animate-spin" aria-hidden /> : <AudioLines size={13} aria-hidden />} Sync by sound
        </button>
        <p role="status" aria-live="polite" data-testid="angle-sync-status" className={`min-w-0 flex-1 text-[12px] ${phase.step === 'failed' ? 'text-[#C42A14]' : 'text-[#4A4E55]'}`}>{summary}</p>
      </div>
      {cams.length > 0 && (
        <ul className="mt-2 tape-list divide-y divide-[#E3E5E8] rounded-[12px] border border-[#E3E5E8] bg-white" aria-label="Cameras">
          {cams.map((f) => <CamRow key={f.id} f={f} offset={camOffsetOf(doc, f.id)} result={results.find((r) => r.id === f.id)} duration={editor.source.duration} busy={busy}
            onNudge={(sec) => commit(nudgeCam(editor.store.current(), f.id, sec), `Nudged ${f.label}`)} onReset={() => commit(withCamOffsets(editor.store.current(), { [f.id]: 0 }), `Reset ${f.label}`)} />)}
        </ul>
      )}
    </section>
  );
}
