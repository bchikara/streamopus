'use client';

import { Music, Pause, Volume1 } from 'lucide-react';
import { FOCUS_DARK } from '../../ui';
import { apiUrl } from '../api';
import { useCountdown } from './useCountdown';
import { useWaitingMusic, type WaitingMusicSetting } from './useWaitingMusic';

/**
 * The starting-soon scene before the show (Webex and BigMarker waiting rooms,
 * the "Starting soon" screen every streamer runs in OBS): the same 16:9 frame
 * the live picture will fill, dark like a video tile, with the title, the
 * countdown and the host's music. Never a modal: the chat beside it stays in
 * reach. When the show goes live the page swaps this frame for the player in
 * place and the music fades out (useWaitingMusic).
 */

interface Props { token: string; title: string; host: string; start: number; accent: string; music: WaitingMusicSetting }

function MusicControl({ token, music }: { token: string; music: WaitingMusicSetting }) {
  const m = useWaitingMusic(music, apiUrl(`/api/webinars/watch/${encodeURIComponent(token)}/music`));
  if (!m.available) return null;
  return (
    <div className="absolute bottom-3 left-3 flex flex-wrap items-center gap-2" data-testid="waiting-music">
      <button type="button" aria-pressed={m.on} onClick={m.toggle} className={`inline-flex items-center gap-1.5 rounded-full border-[1.5px] border-black bg-white px-3 py-1.5 text-[14px] font-medium text-black ${FOCUS_DARK}`}>
        {m.on ? <><Pause size={15} aria-hidden="true" /> Pause music</> : <><Music size={15} aria-hidden="true" /> Play music</>}
      </button>
      {m.on && (
        <label className="inline-flex items-center gap-2 rounded-full bg-black/60 px-3 py-1.5 text-[13px] text-white">
          <Volume1 size={15} aria-hidden="true" />
          <span className="sr-only">Music volume</span>
          <input type="range" min={0} max={100} step={5} value={m.volume} onChange={(e) => m.setVolume(Number(e.target.value))} className="w-24 accent-[#C7F000]" />
        </label>
      )}
      {m.failed && <span role="status" className="rounded-full bg-black/60 px-3 py-1 text-[13px] text-white">The music did not load.</span>}
    </div>
  );
}

export function StartingSoon({ token, title, host, start, accent, music }: Props) {
  const countdown = useCountdown(start);
  return (
    <div data-testid="starting-soon" className="relative aspect-video w-full overflow-hidden rounded-[16px] border-2 border-black bg-[#0B0C0E] text-white">
      <div aria-hidden="true" className="absolute inset-x-0 top-0 h-1.5" style={{ background: accent }} />
      <div className="absolute inset-0 grid place-items-center p-6 text-center">
        <div className="max-w-lg space-y-3">
          <span className="inline-block rounded-full bg-[#C7F000] px-3 py-0.5 text-[12px] font-semibold uppercase tracking-wide text-black">Starting soon</span>
          <p className="font-tape-display text-[26px] font-medium leading-tight sm:text-[34px]">{title}</p>
          <p className="font-tape-display text-[22px] tabular-nums text-white/90" aria-live="off">{countdown}</p>
          <p className="text-[14px] text-white/70">with {host}</p>
        </div>
      </div>
      <MusicControl token={token} music={music} />
    </div>
  );
}
