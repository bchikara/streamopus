'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pause, Play, Volume2, VolumeX } from 'lucide-react';
import { FOCUS } from '../ui';
import { trackUrl, type FileTrack, type SessionTake } from './data';

/**
 * Plays a take that has sound and no picture: every person's mic together,
 * one row each, the way a multitrack editor lays a podcast out (Descript's
 * and Riverside's editors, Audacity's tracks). A row can be silenced to hear
 * one voice at a time. Each person's file starts at the take's start (the
 * server pads late joins and dropouts), so playing them from the same moment
 * keeps them in step; rows that slip are pulled back to the first one.
 */

const DRIFT_SEC = 0.25;

function clock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** One voice per person: their compressed mic file when there is one (a WAV copy is the same sound, far larger). */
export function voicesOf(take: SessionTake): FileTrack[] {
  const byPerson = new Map<string, FileTrack>();
  for (const t of take.tracks) {
    if (t.type !== 'audio' || t.status !== 'ready' || t.source === 'system-audio' || t.source === 'music') continue;
    const have = byPerson.get(t.person);
    if (!have || (have.format.includes('wav') && !t.format.includes('wav'))) byPerson.set(t.person, t);
  }
  return Array.from(byPerson.values());
}

function Peaks({ peaks, progress }: { peaks?: number[]; progress: number }) {
  if (!peaks?.length) return <span className="block h-px w-full bg-white/30" aria-hidden />;
  // Drawn against the track's own loudest moment, so a quiet mic still shows its shape.
  const top = Math.max(...peaks, 0.01);
  return (
    <span className="flex h-10 w-full items-center gap-px" aria-hidden>
      {peaks.map((v, i) => (
        <span key={i} className={`min-w-0 flex-1 rounded-full ${i / peaks.length < progress ? 'bg-[#C7F000]' : 'bg-white/35'}`} style={{ height: `${Math.max(6, Math.min(100, (v / top) * 100))}%` }} />
      ))}
    </span>
  );
}

/** Play, pause and seek applied to every row's <audio> at once. */
function useTogether(count: number, lengthSec: number, leadIndex: number) {
  const els = useRef<Array<HTMLAudioElement | null>>([]);
  const [playing, setPlaying] = useState(false);
  const [at, setAt] = useState(0);
  const [failed, setFailed] = useState(false);

  const each = useCallback((fn: (a: HTMLAudioElement) => void) => { els.current.slice(0, count).forEach((a) => { if (a) fn(a); }); }, [count]);
  const seek = useCallback((sec: number) => {
    const to = Math.max(0, Math.min(lengthSec, sec));
    each((a) => { a.currentTime = to; });
    setAt(to);
  }, [each, lengthSec]);
  const toggle = useCallback(() => {
    if (playing) { each((a) => a.pause()); setPlaying(false); return; }
    const from = at >= lengthSec - 0.2 ? 0 : at;
    each((a) => { a.currentTime = from; void a.play().catch(() => setFailed(true)); });
    setPlaying(true);
  }, [playing, each, at, lengthSec]);

  // The longest row is the clock (it plays to the end of the take); the others are pulled back to it when they slip.
  const onTime = useCallback(() => {
    const lead = els.current[leadIndex];
    if (!lead) return;
    setAt(lead.currentTime);
    each((a) => { if (a !== lead && !a.ended && Math.abs(a.currentTime - lead.currentTime) > DRIFT_SEC) a.currentTime = lead.currentTime; });
  }, [each, leadIndex]);
  const onEnded = useCallback(() => {
    if (els.current.slice(0, count).every((a) => !a || a.ended)) { setPlaying(false); setAt(lengthSec); }
  }, [count, lengthSec]);

  useEffect(() => () => each((a) => a.pause()), [each]);
  return { els, playing, at, failed, setFailed, seek, toggle, onTime, onEnded };
}

export function TakeAudio({ take }: { take: SessionTake }) {
  const voices = useMemo(() => voicesOf(take), [take]);
  const lengthSec = Math.max(take.duration, ...voices.map((v) => v.duration), 1);
  const leadIndex = voices.reduce((best, v, i) => (v.duration > voices[best].duration ? i : best), 0);
  const p = useTogether(voices.length, lengthSec, leadIndex);
  const [muted, setMuted] = useState<Set<string>>(new Set());
  const progress = Math.min(1, p.at / lengthSec);
  const flip = (id: string) => setMuted((cur) => { const next = new Set(cur); if (next.has(id)) next.delete(id); else next.add(id); return next; });

  return (
    <section aria-label="Audio take" className="rounded-[20px] bg-[#2B2E33] p-4 text-white sm:p-5">
      <ul className="space-y-3">
        {voices.map((v, i) => (
          <li key={v.id} className="grid grid-cols-[minmax(0,110px)_minmax(0,1fr)_auto] items-center gap-3 sm:grid-cols-[minmax(0,150px)_minmax(0,1fr)_auto]">
            <span className="flex min-w-0 items-center gap-2">
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full border-[1.5px] border-black bg-[#C7F000] text-[14px] font-bold text-black" aria-hidden>{v.person.charAt(0).toUpperCase()}</span>
              <span className="truncate text-[14px] font-medium">{v.person}</span>
            </span>
            <span className={muted.has(v.id) ? 'opacity-35' : ''}><Peaks peaks={v.peaks} progress={progress} /></span>
            <button type="button" aria-pressed={muted.has(v.id)} aria-label={`${muted.has(v.id) ? 'Unmute' : 'Mute'} ${v.person}`} title={muted.has(v.id) ? 'Unmute' : 'Mute'} onClick={() => flip(v.id)} className={`grid h-8 w-8 place-items-center rounded-full border border-white/30 hover:border-white ${FOCUS}`}>
              {muted.has(v.id) ? <VolumeX size={15} aria-hidden /> : <Volume2 size={15} aria-hidden />}
            </button>
            <audio
              ref={(el) => { p.els.current[i] = el; }} src={trackUrl(v.id)} preload="metadata" muted={muted.has(v.id)}
              onTimeUpdate={i === leadIndex ? p.onTime : undefined} onEnded={p.onEnded} onError={() => p.setFailed(true)}
            />
          </li>
        ))}
      </ul>
      <div className="mt-4 flex items-center gap-3">
        <button type="button" onClick={p.toggle} aria-label={p.playing ? 'Pause' : 'Play'} className={`grid h-11 w-11 shrink-0 place-items-center rounded-full border-2 border-black bg-[#C7F000] text-black ${FOCUS}`}>
          {p.playing ? <Pause size={18} aria-hidden /> : <Play size={18} className="translate-x-[1px]" aria-hidden />}
        </button>
        <span className="w-12 text-right text-[13px] tabular-nums text-white/80">{clock(p.at)}</span>
        <input
          type="range" min={0} max={lengthSec} step={0.1} value={p.at} onChange={(e) => p.seek(Number(e.target.value))}
          aria-label="Position in the take" aria-valuetext={`${clock(p.at)} of ${clock(lengthSec)}`} className="h-1 min-w-0 flex-1 accent-[#C7F000]"
        />
        <span className="w-12 text-[13px] tabular-nums text-white/80">{clock(lengthSec)}</span>
      </div>
      {p.failed && <p role="alert" className="mt-3 text-[13px] text-[#FFB4A8]">This audio would not play here. The files are still safe: get them under Files.</p>}
    </section>
  );
}
