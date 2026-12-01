'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Download, Pause, Play, Wand2 } from 'lucide-react';
import { api } from '@/lib/api';
import { API_BASE_URL } from '@/lib/api-config';
import { logger } from '@/lib/logger';
import {
  TARGET_HINT, TARGET_LABEL, enhancePath, isWorking, parseSummary, resultLine, sizeWords, workingLine,
  type EnhanceSummary, type EnhanceTarget, type Rendition,
} from '@/lib/enhance/enhanceView';
import { NotSetUp } from '../states/NotSetUp';
import { BTN_SECONDARY, FOCUS, SEGMENT, SEGMENTED } from '../ui';

/**
 * Enhance audio on a take (backend services/audioEnhance/). References:
 * Adobe Podcast Enhance (one action, then an Original / Enhanced switch on the
 * same player that keeps the playhead, so the comparison is instant), Riverside
 * Magic Audio (one button on the recording, speakers levelled, runs in the
 * background with its state on the recording), Auphonic (the loudness target
 * is one preset choice and the result reports the numbers before and after),
 * Descript Studio Sound (never destructive). Lives in place in the Overview's
 * side column, never a dialog; the original take is not touched and says so.
 * States: not set up, idle, waiting/working with progress, ready (A/B, numbers,
 * download), changed since, failed (one line + Try again).
 */

const POLL_MS = 3000;
const DRIFT_SEC = 0.15;

async function read(recordingId: string): Promise<EnhanceSummary | null> {
  return parseSummary(await api.get(`/api/recordings/${recordingId}/enhance-audio`));
}

/** Two players started together; the switch only changes which one is heard, so there is no reload and no jump. */
function Compare({ recordingId, target }: { recordingId: string; target: EnhanceTarget }) {
  const before = useRef<HTMLAudioElement | null>(null);
  const after = useRef<HTMLAudioElement | null>(null);
  const [enhanced, setEnhanced] = useState(true);
  const [playing, setPlaying] = useState(false);
  const [at, setAt] = useState(0);
  const [length, setLength] = useState(0);
  const [failed, setFailed] = useState(false);
  const both = (fn: (a: HTMLAudioElement) => void) => [before.current, after.current].forEach((a) => { if (a) fn(a); });

  useEffect(() => {
    if (before.current) before.current.muted = enhanced;
    if (after.current) after.current.muted = !enhanced;
  }, [enhanced]);

  const toggle = () => {
    if (playing) { both((a) => a.pause()); setPlaying(false); return; }
    const from = at >= length - 0.2 ? 0 : at;
    both((a) => { a.currentTime = from; void a.play().catch(() => setFailed(true)); });
    setPlaying(true);
  };
  const onTime = () => {
    const lead = after.current;
    if (!lead) return;
    setAt(lead.currentTime);
    const other = before.current;
    if (other && !other.ended && Math.abs(other.currentTime - lead.currentTime) > DRIFT_SEC) other.currentTime = lead.currentTime;
  };
  const seek = (sec: number) => { both((a) => { a.currentTime = sec; }); setAt(sec); };
  const src = (file: 'before' | 'after') => `${API_BASE_URL}${enhancePath(recordingId, target, file)}`;
  const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

  return (
    <div className="space-y-2">
      <div role="radiogroup" aria-label="Hear" className={SEGMENTED}>
        <button type="button" role="radio" aria-checked={!enhanced} onClick={() => setEnhanced(false)} className={`flex-1 ${SEGMENT}`}>Original</button>
        <button type="button" role="radio" aria-checked={enhanced} onClick={() => setEnhanced(true)} data-testid="enhance-hear-enhanced" className={`flex-1 ${SEGMENT}`}>Enhanced</button>
      </div>
      <div className="flex items-center gap-2">
        <button type="button" onClick={toggle} aria-label={playing ? 'Pause' : 'Play'} className={`grid h-9 w-9 shrink-0 place-items-center rounded-full border-[1.5px] border-black bg-white hover:bg-[#F6F7F8] ${FOCUS}`}>
          {playing ? <Pause size={15} aria-hidden /> : <Play size={15} aria-hidden />}
        </button>
        <input type="range" min={0} max={length || 1} step={0.1} value={at} onChange={(e) => seek(Number(e.target.value))} aria-label="Position" className="min-w-0 flex-1 accent-black" />
        <span className="w-[72px] shrink-0 text-right text-[12px] tabular-nums text-[#4A4E55]">{clock(at)} / {clock(length)}</span>
      </div>
      {failed && <p className="text-[13px] text-[#4A4E55]">This browser would not play the preview. Download it instead.</p>}
      <audio ref={before} src={src('before')} preload="auto" muted={enhanced} />
      <audio ref={after} src={src('after')} preload="auto" muted={!enhanced} onTimeUpdate={onTime} onLoadedMetadata={(e) => setLength(e.currentTarget.duration || 0)}
        onEnded={() => { both((a) => a.pause()); setPlaying(false); setAt(length); }} data-testid="enhance-after-audio" />
    </div>
  );
}

function Ready({ r, recordingId, voices, busy, onAgain }: { r: Rendition; recordingId: string; voices: number; busy: boolean; onAgain: () => void }) {
  return (
    <div className="space-y-3" data-testid="enhance-ready">
      <Compare key={`${r.target}-${r.measured?.after.lufs}`} recordingId={recordingId} target={r.target} />
      <p className="text-[13px] text-black">{resultLine(r, voices)}</p>
      <p className="text-[13px] text-[#4A4E55]">Your original recording is kept as it was.</p>
      {r.stale && (
        <p className="text-[13px] text-[#4A4E55]">The take&rsquo;s files changed since this was made. <button type="button" disabled={busy} onClick={onAgain} className={`underline ${FOCUS}`}>Enhance again</button></p>
      )}
      <a href={`${API_BASE_URL}${enhancePath(recordingId, r.target, 'download')}`} className={`w-full ${BTN_SECONDARY}`} data-testid="enhance-download">
        <Download size={15} aria-hidden /> Download enhanced (FLAC{r.sizeBytes ? `, ${sizeWords(r.sizeBytes)}` : ''})
      </a>
    </div>
  );
}

function Working({ r }: { r: Rendition }) {
  return (
    <div className="space-y-2" data-testid="enhance-working">
      <p className="text-[14px]" aria-live="polite">{workingLine(r)}</p>
      <div className="h-2 overflow-hidden rounded-full border-[1.5px] border-black bg-white" aria-hidden>
        <div className="h-full bg-[#C7F000] transition-[width] duration-500" style={{ width: `${Math.max(4, Math.round(r.progress * 100))}%` }} />
      </div>
      <p className="text-[13px] text-[#4A4E55]">You can leave this page; it carries on.</p>
    </div>
  );
}

function useEnhance(recordingId: string) {
  const [s, setS] = useState<EnhanceSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try { const next = await read(recordingId); if (next) setS(next); } catch (e) { logger.warn('Audio enhance status failed', e); }
  }, [recordingId]);
  useEffect(() => { void load(); }, [load]);
  const working = Boolean(s?.renditions.some(isWorking));
  useEffect(() => {
    if (!working) return;
    const id = window.setInterval(() => void load(), POLL_MS);
    return () => window.clearInterval(id);
  }, [working, load]);
  const start = async (target: EnhanceTarget) => {
    setBusy(true); setError('');
    const res = await api.post(`/api/recordings/${recordingId}/enhance-audio`, { target });
    const next = parseSummary(res);
    if (res.success && next) setS(next);
    else setError(res.message || 'Could not start. Try again in a moment.');
    setBusy(false);
  };
  return { s, busy, error, start };
}

export function TakeEnhance({ recordingId, canEdit }: { recordingId: string; canEdit: boolean }) {
  const { s, busy, error, start } = useEnhance(recordingId);
  const [target, setTarget] = useState<EnhanceTarget>('podcast');
  if (!s || s.voices === 0) return null;
  const r = s.renditions.find((x) => x.target === target);
  const status = r?.status ?? 'none';
  return (
    <section aria-labelledby="enhance-heading" data-testid="take-enhance">
      <h2 id="enhance-heading" className="mb-2 text-[15px] font-semibold">Sound</h2>
      <div className="space-y-3 rounded-[20px] border-[1.5px] border-black bg-white p-4">
        <div role="radiogroup" aria-label="Loudness for" className={SEGMENTED}>
          {(['podcast', 'video'] as const).map((t) => (
            <button key={t} type="button" role="radio" aria-checked={target === t} onClick={() => setTarget(t)} title={TARGET_HINT[t]} className={`flex-1 ${SEGMENT}`}>{TARGET_LABEL[t]}</button>
          ))}
        </div>
        <p className="text-[12px] text-[#6B6F76]">{TARGET_HINT[target]}</p>
        {r && isWorking(r) && <Working r={r} />}
        {r && status === 'ready' && <Ready r={r} recordingId={recordingId} voices={s.voices} busy={busy || !canEdit} onAgain={() => void start(target)} />}
        {(status === 'none' || status === 'error') && (
          s.canEnhance ? (
            <div className="space-y-2">
              {status === 'error'
                ? <p className="text-[13px] text-[#C42A14]" role="alert">Enhancing this take did not finish.</p>
                : <p className="text-[13px] text-[#4A4E55]">Takes out background noise and room echo, evens out {s.voices > 1 ? 'the speakers' : 'the level'} and sets the loudness. Your original stays as recorded.</p>}
              {canEdit && (
                <button type="button" disabled={busy} onClick={() => void start(target)} data-testid="enhance-start" className={`w-full ${BTN_SECONDARY}`}>
                  <Wand2 size={15} aria-hidden /> {status === 'error' ? 'Try again' : 'Enhance audio'}
                </button>
              )}
            </div>
          ) : <NotSetUp what="Audio enhance" testId="enhance-not-set-up" />
        )}
        {error && <p className="text-[13px] text-[#4A4E55]" role="status">{error}</p>}
      </div>
    </section>
  );
}
