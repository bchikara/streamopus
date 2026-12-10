'use client';

import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { nextPhase, retryDelayMs, slateCopy, type PlayerPhase } from '@/lib/webinar/audience';
import { HlsPlayer } from './HlsPlayer';
import { Watermark } from '../Watermark';
import type { Admission } from './useAudience';

/**
 * The frame the live show plays in (YouTube Live / Twitch / StreamYard
 * On-Air): one 16:9 box that is always there. Before the stream: a "starting
 * soon" slate; room full: a calm "you are next" slate that checks again by
 * itself; a stall: a small "Reconnecting" chip over the last frame, never a
 * modal and never a counter; when the stream stops, the end slate, and the
 * page moves on to the replay once it exists.
 */

interface Props {
  title: string;
  connected: boolean;
  watch: () => Promise<Admission>;
  unwatch: () => void;
  /** The stream stopped under the player: the page reads its state again (ended, replay). */
  onGone: () => void;
  /** The viewer's email to draw over the picture (Watermark.tsx), when the host turned it on. */
  watermark?: string | null;
  /** The embed's postMessage events (components/tape/embed/postEvents.ts): first picture, and the stream ending. */
  onEvent?: (event: 'play' | 'ended') => void;
}

function Slate({ phase }: { phase: PlayerPhase }) {
  const copy = slateCopy(phase);
  if (!copy) return null;
  return (
    <div className="absolute inset-0 grid place-items-center bg-[#0B0C0E] p-6 text-center text-white" role="status" aria-live="polite">
      <div className="max-w-sm space-y-2">
        {phase === 'connecting' && <Loader2 size={22} className="mx-auto animate-spin text-[#C7F000]" aria-hidden="true" />}
        <p className="font-tape-display text-[22px] font-medium">{copy.title}</p>
        <p className="text-[15px] text-white/75">{copy.body}</p>
      </div>
    </div>
  );
}

function useAdmission(connected: boolean, watch: Props['watch'], onGone: () => void) {
  const [phase, dispatch] = useReducer(nextPhase, 'connecting' as PlayerPhase);
  const [player, setPlayer] = useState<{ src: string; script: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const played = useRef(false);
  const ended = useRef(false);
  const gone = useRef(onGone);
  gone.current = onGone;

  useEffect(() => {
    if (!connected || player || ended.current) return;
    let alive = true;
    let timer: number | undefined;
    void watch().then((a) => {
      if (!alive) return;
      if (a.ok) { setPlayer(a.player); dispatch({ type: 'admitted' }); return; }
      // Not live any more after it played: the show ended.
      if (a.waiting === 'not-live' && played.current) { ended.current = true; dispatch({ type: 'ended' }); gone.current(); return; }
      dispatch({ type: 'refused', waiting: a.waiting });
      const wait = a.waiting === 'full' ? 'full' : 'waiting';
      timer = window.setTimeout(() => setAttempt((n) => n + 1), retryDelayMs(wait, attempt));
    });
    return () => { alive = false; window.clearTimeout(timer); };
  }, [connected, player, attempt, watch]);

  const onPlaying = useCallback(() => { played.current = true; setAttempt(0); dispatch({ type: 'playing' }); }, []);
  const onStall = useCallback(() => dispatch({ type: 'stall' }), []);
  // A fatal error drops this source; after a pause the page asks again (the seat is kept).
  const onFail = useCallback(() => {
    dispatch({ type: 'stall' });
    window.setTimeout(() => { setPlayer(null); setAttempt((n) => n + 1); }, retryDelayMs('stalled', attempt));
  }, [attempt]);
  return { phase, player, onPlaying, onStall, onFail };
}

export function AudienceStage({ title, connected, watch, unwatch, onGone, watermark, onEvent }: Props) {
  const { phase, player, onPlaying, onStall, onFail } = useAdmission(connected, watch, onGone);
  useEffect(() => () => unwatch(), [unwatch]);
  const tell = useRef(onEvent);
  tell.current = onEvent;
  useEffect(() => { if (phase === 'playing') tell.current?.('play'); else if (phase === 'ended') tell.current?.('ended'); }, [phase]);
  return (
    <div className="relative aspect-video w-full overflow-hidden rounded-[16px] border-2 border-black bg-black">
      {player && phase !== 'ended' && <HlsPlayer src={player.src} script={player.script} title={title} onPlaying={onPlaying} onStall={onStall} onFail={onFail} />}
      {phase !== 'ended' && <Watermark text={watermark} />}
      <Slate phase={phase} />
      {phase === 'stalled' && (
        <span role="status" className="absolute right-3 top-3 inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-[13px] font-medium text-black">
          <Loader2 size={13} className="animate-spin" aria-hidden="true" /> Reconnecting
        </span>
      )}
      {phase === 'playing' && (
        <span className="absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-full bg-[#FF3B1F] px-2.5 py-0.5 text-[12px] font-semibold uppercase tracking-wide text-black">Live</span>
      )}
    </div>
  );
}
