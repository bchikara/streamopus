'use client';

import { forwardRef, useEffect, useImperativeHandle, useRef, type ReactNode } from 'react';

/**
 * The review page's player: one file with picture and sound, or a picture
 * with its voice in a second file (a take recorded with separate mic files),
 * kept together: the voice follows the picture's play, pause, seek and rate.
 * Audio-only shares play as audio. Video stays dark like every tile.
 */

export interface ReviewPlayerHandle { time: () => number; pause: () => void; seek: (sec: number) => void }

function follow(video: HTMLVideoElement, audio: HTMLAudioElement): () => void {
  const sync = () => { if (Math.abs(audio.currentTime - video.currentTime) > 0.25) audio.currentTime = video.currentTime; };
  const play = () => { sync(); void audio.play().catch(() => undefined); };
  const pause = () => audio.pause();
  const rate = () => { audio.playbackRate = video.playbackRate; };
  const events: Array<[string, () => void]> = [['play', play], ['pause', pause], ['seeked', sync], ['ratechange', rate], ['waiting', pause], ['playing', play]];
  for (const [e, f] of events) video.addEventListener(e, f);
  return () => { for (const [e, f] of events) video.removeEventListener(e, f); };
}

export const ReviewPlayer = forwardRef<ReviewPlayerHandle, { video?: string; audio?: string; onTime: (sec: number) => void; onFirstPlay?: () => void; onPlaying?: (playing: boolean) => void; overlay?: ReactNode }>(function ReviewPlayer({ video, audio, onTime, onFirstPlay, onPlaying, overlay }, ref) {
  const v = useRef<HTMLVideoElement>(null);
  const a = useRef<HTMLAudioElement>(null);
  const main = () => (video ? v.current : a.current);
  useImperativeHandle(ref, () => ({
    time: () => main()?.currentTime ?? 0,
    pause: () => main()?.pause(),
    seek: (sec: number) => { const el = main(); if (el) el.currentTime = sec; },
  }));
  useEffect(() => {
    const el = video ? v.current : a.current;
    if (!el) return;
    const on = () => onTime(el.currentTime);
    el.addEventListener('timeupdate', on);
    const played = () => onFirstPlay?.();
    el.addEventListener('play', played, { once: true });
    const playOn = () => onPlaying?.(true);
    const playOff = () => onPlaying?.(false);
    el.addEventListener('play', playOn);
    el.addEventListener('pause', playOff);
    const unfollow = video && audio && v.current && a.current ? follow(v.current, a.current) : () => undefined;
    return () => { el.removeEventListener('timeupdate', on); el.removeEventListener('play', played); el.removeEventListener('play', playOn); el.removeEventListener('pause', playOff); unfollow(); };
  }, [video, audio, onTime, onFirstPlay, onPlaying]);
  if (!video && !audio) return <div className="grid aspect-video w-full place-items-center rounded-[20px] bg-[#2B2E33] text-[15px] text-white/70">Nothing to play here yet.</div>;
  return (
    <div>
      {video && (
        <div className="relative">
          <video ref={v} src={video} controls playsInline preload="metadata" data-testid="review-player" className="aspect-video w-full rounded-[20px] border-2 border-black bg-[#2B2E33]" />
          {overlay && <div className="pointer-events-none absolute inset-0">{overlay}</div>}
        </div>
      )}
      {audio && <audio ref={a} src={audio} preload="metadata" controls={!video} data-testid={video ? 'review-voice' : 'review-player'} className={video ? 'hidden' : 'w-full'} />}
    </div>
  );
});
