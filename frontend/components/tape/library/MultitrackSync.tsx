'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Loader2, Minus, Plus } from 'lucide-react';
import { logger } from '@/lib/logger';
import { BTN_PRIMARY_SM, BTN_SECONDARY, FOCUS } from '../ui';
import { frameMs, readSync, ROLE_LABEL, sendNudges, syncWords, type SyncFile, type SyncState } from '@/lib/upload/multitrack';

/**
 * Where each file of a multitrack import landed, and a nudge per file.
 * PluralEyes and Resolve list the clips that synced and the ones that did
 * not; Premiere's failure ("A match could not be found") leaves you nothing
 * to adjust. Here every file shows how sure the match is, a file that did not
 * match says so instead of sitting at a guessed place, and any file can be
 * moved by frames or milliseconds; the take is then built again and checked
 * against the sound once more. Calm by default: red only when it failed.
 */

const POLL_MS = 3000;

const sec = (ms?: number) => (ms === undefined ? '' : `${ms >= 0 ? '+' : '-'}${(Math.abs(ms) / 1000).toFixed(3)} s`);

function Row({ f, nudge, busy, onNudge }: { f: SyncFile; nudge: number; busy: boolean; onNudge: (ms: number) => void }) {
  const frame = frameMs(f.fps);
  const words = syncWords(f);
  const step = (ms: number) => onNudge(Math.round((nudge + ms) * 10) / 10);
  const btn = `grid h-7 min-w-7 place-items-center rounded-full border-[1.5px] border-black bg-white px-1.5 text-[12px] font-medium hover:bg-[#F6F7F8] disabled:opacity-40 ${FOCUS}`;
  return (
    <li className="px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="min-w-0 flex-1 truncate text-[14px] font-medium" title={f.name}>{f.person} · {ROLE_LABEL[f.role]}</span>
        <span className={`text-[13px] ${f.found === false && !f.reference ? 'text-[#C42A14]' : 'text-[#4A4E55]'}`}>
          {words}{f.found && !f.reference && f.confidence !== undefined ? ` (${Math.round(f.confidence * 100)}%)` : ''}
        </span>
      </div>
      <p className="mt-0.5 truncate text-[12px] text-[#6B6F76]">
        {f.name}{f.offsetMs !== undefined && f.role !== 'sync' ? ` · starts at ${sec(f.offsetMs)}` : ''}
        {f.driftPpm && Math.abs(f.driftPpm) >= 1 ? ` · clock drift ${f.driftPpm > 0 ? '+' : ''}${f.driftPpm} ppm corrected` : ''}
        {f.checkMs !== undefined && Math.abs(f.checkMs) >= 1 ? ` · by its sound ${sec(f.checkMs)} off` : ''}
        {f.found === false && f.reason ? ` · ${f.reason}` : ''}
      </p>
      {!f.reference && f.role !== 'sync' && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5" aria-label={`Move ${f.person}'s ${ROLE_LABEL[f.role].toLowerCase()}`}>
          <button type="button" disabled={busy} onClick={() => step(-frame)} className={btn} aria-label="One frame earlier"><Minus size={12} aria-hidden />1f</button>
          <button type="button" disabled={busy} onClick={() => step(-10)} className={btn} aria-label="10 ms earlier"><Minus size={12} aria-hidden />10ms</button>
          <span className="min-w-[84px] text-center text-[13px] tabular-nums" aria-live="polite">{nudge === 0 ? 'Not moved' : `${nudge > 0 ? '+' : ''}${nudge.toFixed(1)} ms`}</span>
          <button type="button" disabled={busy} onClick={() => step(10)} className={btn} aria-label="10 ms later"><Plus size={12} aria-hidden />10ms</button>
          <button type="button" disabled={busy} onClick={() => step(frame)} className={btn} aria-label="One frame later"><Plus size={12} aria-hidden />1f</button>
          {nudge !== 0 && <button type="button" disabled={busy} onClick={() => onNudge(0)} className={`ml-1 text-[12px] underline ${FOCUS}`}>Reset</button>}
        </div>
      )}
    </li>
  );
}

/** Polls while the take is being put together; `onReady` once it is built. */
export function MultitrackSync({ recordingId, onReady }: { recordingId: string; onReady?: () => void }) {
  const [s, setS] = useState<SyncState | null>(null);
  const [nudges, setNudges] = useState<Record<number, number>>({});
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);

  const load = useCallback(async () => {
    try {
      const next = await readSync(recordingId);
      if (!next) return;
      setS(next);
      if (next.state === 'ready') setNudges(Object.fromEntries(next.files.map((f) => [f.slot, f.nudgeMs])));
    } catch (e) { logger.warn('Multitrack status failed', e); }
  }, [recordingId]);

  useEffect(() => { void load(); }, [load]);
  const working = !s || s.state === 'uploading' || s.state === 'syncing';
  useEffect(() => {
    if (!working) return;
    const id = window.setInterval(() => void load(), POLL_MS);
    return () => window.clearInterval(id);
  }, [working, load]);
  // Told once each time a build finishes (not on every render).
  const wasWorking = useRef(false);
  const ready = s?.state === 'ready';
  const known = Boolean(s);
  useEffect(() => {
    if (working) { if (known) wasWorking.current = true; return; }
    if (ready && wasWorking.current) { wasWorking.current = false; onReady?.(); }
  }, [working, ready, known, onReady]);

  const changed = s ? s.files.filter((f) => (nudges[f.slot] ?? 0) !== f.nudgeMs) : [];
  const apply = async () => {
    setSending(true); setError('');
    const err = await sendNudges(recordingId, changed.map((f) => ({ slot: f.slot, nudgeMs: nudges[f.slot] ?? 0 })));
    setSending(false);
    if (err) { setError(err); return; }
    setS((cur) => cur && { ...cur, state: 'syncing' });
  };

  if (!s) return <p role="status" className="flex items-center gap-2 text-[14px] text-[#4A4E55]"><Loader2 size={16} className="animate-spin" aria-hidden /> Loading the sync…</p>;
  return (
    <section aria-label="Sync" className="space-y-3">
      {s.state === 'uploading' && <p role="status" className="flex items-center gap-2 text-[14px] text-[#4A4E55]"><Loader2 size={16} className="animate-spin" aria-hidden /> Waiting for every file to arrive…</p>}
      {s.state === 'syncing' && <p role="status" className="flex items-center gap-2 text-[14px] text-[#4A4E55]"><Loader2 size={16} className="animate-spin" aria-hidden /> Syncing by sound…</p>}
      {s.state === 'error' && <p role="alert" className="flex items-start gap-2 rounded-[16px] bg-[#FFF1EE] p-3 text-[14px] text-[#C42A14]"><AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden /> {s.error || 'These files could not be put together.'}</p>}
      {s.state === 'ready' && s.error && <p className="text-[13px] text-[#4A4E55]">The last move did not apply: {s.error}</p>}
      {s.state === 'ready' && (
        <>
          <ul className="tape-list divide-y divide-[#E3E5E8] rounded-[16px] border-[1.5px] border-black" aria-label="Files in this take">
            {s.files.map((f) => <Row key={f.slot} f={f} nudge={nudges[f.slot] ?? 0} busy={sending} onNudge={(ms) => setNudges((cur) => ({ ...cur, [f.slot]: ms }))} />)}
          </ul>
          {changed.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => void apply()} disabled={sending} className={BTN_PRIMARY_SM}>{sending && <Loader2 size={14} className="animate-spin" />} Apply and check again</button>
              <button type="button" onClick={() => setNudges(Object.fromEntries(s.files.map((f) => [f.slot, f.nudgeMs])))} disabled={sending} className={BTN_SECONDARY}>Undo</button>
            </div>
          )}
        </>
      )}
      {error && <p role="alert" className="text-[13px] text-[#C42A14]">{error}</p>}
    </section>
  );
}
