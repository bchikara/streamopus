'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import { logger } from '@/lib/logger';
import { FOCUS } from '../../ui';

/**
 * The live picture for the view-only audience: low-latency HLS from Cue's
 * media server. Safari (and iOS) play HLS natively; elsewhere hls.js, loaded
 * from the same media server that serves the stream (MediaMTX ships it next
 * to every stream), so the app bundle carries no player. Adaptive bitrate
 * comes from the playlist. Starts muted, because browsers refuse sound
 * without a tap (Twitch / YouTube autoplay), with one clear Unmute button.
 * Stalls and errors are reported up; the page keeps the frame and retries.
 */

interface HlsLike {
  loadSource: (src: string) => void;
  attachMedia: (el: HTMLVideoElement) => void;
  on: (event: string, cb: (event: string, data: { fatal?: boolean; type?: string }) => void) => void;
  destroy: () => void;
}
interface HlsCtor {
  new (config: Record<string, unknown>): HlsLike;
  isSupported: () => boolean;
  Events: { ERROR: string };
}

const scripts = new Map<string, Promise<HlsCtor | null>>();

function loadHls(url: string): Promise<HlsCtor | null> {
  const known = (window as unknown as { Hls?: HlsCtor }).Hls;
  if (known) return Promise.resolve(known);
  const hit = scripts.get(url);
  if (hit) return hit;
  const p = new Promise<HlsCtor | null>((resolve) => {
    const el = document.createElement('script');
    el.src = url; el.async = true;
    el.onload = () => resolve((window as unknown as { Hls?: HlsCtor }).Hls ?? null);
    el.onerror = () => { scripts.delete(url); resolve(null); };
    document.head.appendChild(el);
  });
  scripts.set(url, p);
  return p;
}

/** Low-latency settings: stay about three parts behind live, catch up gently, keep little back buffer. */
const HLS_CONFIG = { lowLatencyMode: true, liveSyncDurationCount: 3, maxLiveSyncPlaybackRate: 1.1, backBufferLength: 30, enableWorker: true };

export interface HlsPlayerProps {
  src: string;
  script: string;
  title: string;
  onPlaying: () => void;
  onStall: () => void;
  /** Gave up on this source (fatal error); the parent asks again. */
  onFail: () => void;
}

function useHlsSource(ref: RefObject<HTMLVideoElement | null>, src: string, script: string, onFail: () => void): void {
  const fail = useRef(onFail);
  fail.current = onFail;
  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    let hls: HlsLike | null = null;
    let alive = true;
    if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = src;
      void video.play().catch(() => undefined);
    } else {
      void loadHls(script).then((Hls) => {
        if (!alive) return;
        if (!Hls || !Hls.isSupported()) { logger.warn('[watch] no HLS player available'); fail.current(); return; }
        hls = new Hls(HLS_CONFIG);
        hls.on(Hls.Events.ERROR, (_e, data) => { if (data.fatal) { logger.info('[watch] stream error', { type: data.type }); fail.current(); } });
        hls.loadSource(src);
        hls.attachMedia(video);
        void video.play().catch(() => undefined);
      });
    }
    return () => { alive = false; hls?.destroy(); video.removeAttribute('src'); video.load(); };
  }, [ref, src, script]);
}

export function HlsPlayer({ src, script, title, onPlaying, onStall, onFail }: HlsPlayerProps) {
  const ref = useRef<HTMLVideoElement | null>(null);
  const [muted, setMuted] = useState(true);
  useHlsSource(ref, src, script, onFail);
  const unmute = () => {
    const v = ref.current;
    if (!v) return;
    v.muted = !muted;
    setMuted(!muted);
    void v.play().catch(() => undefined);
  };
  return (
    <>
      <video ref={ref} aria-label={title} muted={muted} playsInline autoPlay controls={false}
        onPlaying={onPlaying} onWaiting={onStall} onStalled={onStall} onError={onFail}
        className="absolute inset-0 h-full w-full bg-black object-contain" />
      <button type="button" onClick={unmute} className={`absolute bottom-3 left-3 inline-flex items-center gap-1.5 rounded-full border-[1.5px] border-black bg-white px-3 py-1.5 text-[14px] font-medium text-black ${FOCUS}`}>
        {muted ? <><VolumeX size={16} aria-hidden="true" /> Unmute</> : <><Volume2 size={16} aria-hidden="true" /> Mute</>}
      </button>
    </>
  );
}
