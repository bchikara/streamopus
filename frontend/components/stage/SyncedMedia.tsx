'use client';

import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { hasEnded, mediaFromLayer, syncStep, type MediaPlayback } from '@/lib/stage/playback';
import type { Layer } from '@/lib/stage/scene';
import { ProgramDuck } from './programDuck';
import { ProgramMusicLevel } from './ProgramAudio';

/**
 * A clip playing into the show, drawn as a scene layer (lib/stage/playback.ts
 * mediaLayer). Every renderer keeps its own player on the server's clock:
 * the stream page and the program recording play the file themselves, with
 * sound, so the stream never depends on the host's browser (vMix and OBS
 * media sources play on the machine that outputs, same idea). Studio previews
 * stay silent: the room hears the clip from the host's `media:playback` track.
 */

/** True only on the stream renderer (app/egress): its players are heard, everyone else's are muted. */
export const MediaAudible = createContext(false);

const TICK_MS = 250;

/**
 * Keeps a media element on the server's position: play or pause with it, jump when it drifts.
 * `ownVolume` false: the caller sets the level elsewhere (a Web Audio gain) and the element stays at full.
 */
export function useClipSync(el: HTMLMediaElement | null, m: MediaPlayback | null, offset: number, ownVolume = true): boolean {
  const [ended, setEnded] = useState(false);
  useEffect(() => {
    if (!el || !m?.item) return;
    const step = () => {
      const now = Date.now() + offset;
      const s = syncStep(m, now, el.currentTime);
      if (s.seekTo !== null && Number.isFinite(s.seekTo)) el.currentTime = s.seekTo;
      if (s.play && el.paused) void el.play().catch(() => undefined);
      if (!s.play && !el.paused) el.pause();
      setEnded(hasEnded(m, now));
    };
    el.loop = m.loop;
    el.volume = ownVolume ? Math.min(1, Math.max(0, m.volume)) : 1;
    step();
    const id = window.setInterval(step, TICK_MS);
    return () => window.clearInterval(id);
  }, [el, m, offset, ownVolume]);
  return ended;
}

/** On the stream page, a clip marked "Duck under voices" follows the program ducker (programDuck.ts). */
function useDuckedLevel(el: HTMLMediaElement | null, m: MediaPlayback | null): void {
  const duck = useContext(ProgramDuck);
  const on = Boolean(el && m?.duck && duck);
  const base = Math.min(1, Math.max(0, m?.volume ?? 1));
  useEffect(() => {
    if (!on || !el || !duck) return;
    const off = duck.subscribe((g) => { el.volume = Math.min(1, Math.max(0, base * g)); });
    return () => { off(); el.volume = base; };
  }, [on, el, duck, base]);
}

/** `src`: the file as this page loads it (the renderer's asset resolver). */
export function SyncedMedia({ layer, src }: { layer: Layer; src: string }) {
  const audible = useContext(MediaAudible);
  const [el, setEl] = useState<HTMLMediaElement | null>(null);
  const offset = Number(layer.props.offset) || 0;
  // One state per change of the layer's timing, so the sync effect restarts only when the server changed something.
  const key = JSON.stringify(layer.props);
  // The program mix's music level (stream page only; 1 elsewhere) scales the clip's own volume.
  const music = useContext(ProgramMusicLevel);
  const m = useMemo(() => { const x = mediaFromLayer(layer); return x && music !== 1 ? { ...x, volume: Math.min(1, x.volume * music) } : x; }, [key, music]); // eslint-disable-line react-hooks/exhaustive-deps -- `key` is the layer's props, the only part that matters
  const ended = useClipSync(el, m, offset);
  useDuckedLevel(el, audible ? m : null);
  if (layer.props.kind === 'audio') return <audio ref={setEl} src={src} preload="auto" muted={!audible} />;
  return (
    <video
      ref={setEl} src={src} preload="auto" playsInline muted={!audible} data-testid="playback-video"
      className="h-full w-full bg-black" style={{ objectFit: 'contain', visibility: ended ? 'hidden' : 'visible' }}
    />
  );
}
