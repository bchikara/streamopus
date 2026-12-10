'use client';

import { useCallback, useEffect, useState } from 'react';
import { Music } from 'lucide-react';
import { BTN_SECONDARY } from '../ui';
import { fetchTakeMusic, muteComputerSound, type TakeMusic } from '@/lib/music/musicApi';
import { clock } from '@/lib/stage/playback';

/**
 * "Music may be included" (rec-music-filter, backend utils/musicFilter.ts), in the editor and
 * clip review. Pattern: YouTube Studio's copyright Checks: a calm inline line next to the work,
 * never a modal and never a block, with one way to act on it (YouTube offers "Mute song" for the
 * stretch; Cue offers muting the take's computer sound for a stretch, the one mixed source it
 * cannot split). States: hidden (nothing that may be music) -> warning -> muting -> muted (the
 * stretch is listed) -> failed (one line, try again).
 */

type State = 'idle' | 'muting' | 'done' | 'failed';

/** m:ss or h:mm:ss (or plain seconds) to seconds; NaN when it is not a time. */
export function parseClock(text: string): number {
  const parts = text.trim().split(':').map((p) => p.trim());
  if (!parts.length || parts.some((p) => !/^\d+(\.\d+)?$/.test(p))) return Number.NaN;
  return parts.reduce((total, p) => total * 60 + Number(p), 0);
}

/** `range`: the stretch to offer (clip review: the clip). Without it (the editor) the stretch is typed in. */
export function MusicNotice({ recordingId, range: given, className = '' }: { recordingId: string; range?: { startSec: number; endSec: number }; className?: string }) {
  const [music, setMusic] = useState<TakeMusic | null>(null);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const typed = { startSec: parseClock(from), endSec: parseClock(to) };
  const range = given ?? (typed.endSec > typed.startSec ? typed : undefined);
  const [state, setState] = useState<State>('idle');
  const [problem, setProblem] = useState('');
  useEffect(() => {
    let live = true;
    void fetchTakeMusic(recordingId).then((m) => { if (live) setMusic(m); });
    return () => { live = false; };
  }, [recordingId]);

  const mute = useCallback(async () => {
    if (!music || !range) return;
    setState('muting');
    const r = await muteComputerSound(recordingId, [...music.mutes, range]);
    if (r.error) { setProblem(r.error); setState('failed'); return; }
    setMusic({ ...music, mutes: r.mutes ?? music.mutes });
    setState('done');
  }, [music, range, recordingId]);

  if (!music?.warning) return null;
  const stretch = range ? `${clock(range.startSec * 1000)} to ${clock(range.endSec * 1000)}` : '';
  return (
    <div role="note" data-testid="music-notice" className={`flex flex-wrap items-start gap-3 rounded-[14px] border border-[#E3E5E8] bg-white px-3 py-2.5 text-[14px] ${className}`}>
      <Music size={16} aria-hidden className="mt-0.5 shrink-0" />
      <div className="min-w-0 flex-1">
        <p>{music.warning}</p>
        {music.mutes.length > 0 && <p className="mt-0.5 text-[13px] text-[#4A4E55]" data-testid="music-muted">Computer sound muted: {music.mutes.map((m) => `${clock(m.startSec * 1000)}-${clock(m.endSec * 1000)}`).join(', ')}.</p>}
        {music.canMute && state !== 'done' && <p className="mt-0.5 text-[13px] text-[#4A4E55]">Muting changes the take&apos;s computer sound file for good; your voices are not touched.</p>}
        {state === 'done' &&<p className="mt-0.5 text-[13px] text-[#4A4E55]" role="status">Muting {stretch} of the computer sound. It takes a minute.</p>}
        {state === 'failed' && <p className="mt-0.5 text-[13px] text-[#C42A14]" role="alert">{problem}</p>}
      </div>
      {music.canMute && !given && (
        <span className="flex items-center gap-1.5 text-[13px]">
          <label>From <input value={from} onChange={(e) => setFrom(e.target.value)} placeholder="0:00" aria-label="Mute from" className="w-16 rounded-[8px] border border-[#C9CDD2] px-2 py-1" /></label>
          <label>to <input value={to} onChange={(e) => setTo(e.target.value)} placeholder="0:30" aria-label="Mute to" className="w-16 rounded-[8px] border border-[#C9CDD2] px-2 py-1" /></label>
        </span>
      )}
      {music.canMute && range && (
        <button type="button" onClick={() => { void mute(); }} disabled={state === 'muting'} aria-busy={state === 'muting' || undefined} className={BTN_SECONDARY}>
          {state === 'muting' ? 'Muting…' : `Mute computer sound ${stretch}`}
        </button>
      )}
    </div>
  );
}
