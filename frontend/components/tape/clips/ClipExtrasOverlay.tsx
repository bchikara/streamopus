'use client';

import { useEffect, useRef, type CSSProperties } from 'react';
import { API_BASE_URL } from '@/lib/api-config';
import { logger } from '@/lib/logger';
import { DUCK_PREVIEW, MUSIC_FADE_IN_SEC, MUSIC_FADE_OUT_SEC, ctaLine, handleLine, speechAt, type ClipMusic, type HookWord } from '@/lib/clips/clipExtras';
import { ZOOM_ANCHOR_Y, zoomAt } from '@/lib/clips/clipZoom';
import type { ClipExtrasView } from '@/lib/clips/extrasView';
import type { CropFrame } from '@/lib/clips/adjust';
import { holdAudioContext } from '@/lib/audio/sharedAudioContext';

/**
 * The preview of a clip's extras over the player: the hook title and end
 * card drawn with the renderer's sizes and timing (backend
 * services/clipExtrasGraph.ts: the same font size share, box, pop and fades),
 * the auto-zoom as a CSS scale on the picture, and the music bed through Web
 * Audio, lowered while words are said. An approximation; the made file is
 * the authority.
 */

const pct = (n: number) => `${(n * 100).toFixed(3)}%`;
const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
/** Same share of the shorter side as the renderer's cards. */
const FONT_SHARE = 0.075;

/** The picture's zoom at clip time `t`, as a transform for the video in the shape view. */
export function zoomStyle(view: ClipExtrasView | null, t: number, bias: number): CSSProperties {
  if (!view?.moments.length) return {};
  const z = zoomAt(view.moments, t);
  return z === 1 ? {} : { transform: `scale(${z.toFixed(4)})`, transformOrigin: `${(bias * 100).toFixed(2)}% ${ZOOM_ANCHOR_Y * 100}%` };
}

interface Props {
  view: ClipExtrasView;
  /** Clip seconds. */
  t: number;
  /** The part of the stage the made picture covers, as fractions. */
  box: CropFrame;
  /** The made shape's size in pixels, for the text size. */
  shape: { width: number; height: number };
}

function HookCard({ view, t, em }: { view: ClipExtrasView; t: number; em: number }) {
  if (!view.hook || !view.extras.hook || t < view.hook[0] || t > view.hook[1]) return null;
  const into = t - view.hook[0];
  const scale = 0.78 + 0.22 * clamp01(into / 0.22);
  const opacity = Math.min(clamp01(into / 0.12), clamp01((view.hook[1] - t) / 0.2));
  const ink = inkOn(view.accent);
  return (
    <div data-testid="clip-hook-overlay" className="absolute inset-x-[8%] top-[14%] flex justify-center text-center" style={{ opacity }}>
      <span style={{ background: view.accent, color: ink, fontSize: `${em.toFixed(3)}cqw`, fontWeight: 700, lineHeight: 1.2, padding: '0.15em 0.3em', transform: `scale(${scale.toFixed(3)})`, boxDecorationBreak: 'clone', WebkitBoxDecorationBreak: 'clone', fontFamily: 'var(--font-inter), Inter, Helvetica, Arial, sans-serif' }}>
        {view.extras.hook.text}
      </span>
    </div>
  );
}

function EndCard({ view, t, em, shape }: { view: ClipExtrasView; t: number; em: number; shape: Props['shape'] }) {
  const cta = view.extras.cta;
  if (!view.cta || !cta || t < view.cta[0]) return null;
  const into = t - view.cta[0];
  const fade = clamp01(into / 0.25);
  const scale = 0.85 + 0.15 * clamp01(into / 0.26);
  const side = Math.min(shape.width, shape.height);
  const fs = side * FONT_SHARE;
  const lineY = shape.height * 0.52;
  const logoH = side * 0.2;
  const handle = handleLine(cta.handle);
  const text: CSSProperties = { position: 'absolute', left: 0, right: 0, textAlign: 'center', transform: 'translateY(-50%)', fontWeight: 700, fontFamily: 'var(--font-inter), Inter, Helvetica, Arial, sans-serif' };
  return (
    <div data-testid="clip-cta-overlay" className="absolute inset-0" style={{ opacity: fade }}>
      <div className="absolute inset-0" style={{ background: 'rgba(0,0,0,0.72)' }} />
      {view.logo && (
        // eslint-disable-next-line @next/next/no-img-element -- a brand picture from the API, drawn at the renderer's size
        <img src={`${API_BASE_URL}${view.logo}`} alt="" className="absolute left-1/2 -translate-x-1/2" style={{ top: pct((lineY - fs * 0.9 - logoH) / shape.height), height: pct(logoH / shape.height) }} />
      )}
      <div style={{ ...text, top: pct(lineY / shape.height), color: '#fff', fontSize: `${em.toFixed(3)}cqw`, transform: `translateY(-50%) scale(${scale.toFixed(3)})` }}>{ctaLine(cta)}</div>
      {handle && <div style={{ ...text, top: pct((lineY + fs * 1.35) / shape.height), color: view.accent, fontSize: `${(em * 0.7).toFixed(3)}cqw` }}>{handle}</div>}
    </div>
  );
}

/** Black or white, whichever reads on the accent (the renderer's inkFor). */
function inkOn(hex: string): string {
  const h = hex.replace('#', '').padEnd(6, '0');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.55 ? '#000' : '#fff';
}

/** The hook title and the end card at clip time `t`. */
export function ExtrasOverlay({ view, t, box, shape }: Props) {
  const em = ((Math.min(shape.width, shape.height) * FONT_SHARE) / shape.width) * 100;
  return (
    <div aria-hidden className="pointer-events-none absolute overflow-hidden" style={{ left: pct(box.left), top: pct(box.top), width: pct(box.width), height: pct(box.height), containerType: 'size' }}>
      <HookCard view={view} t={t} em={em} />
      <EndCard view={view} t={t} em={em} shape={shape} />
    </div>
  );
}

/** The bed's level at clip time `t`: faded in and out, lowered while someone talks. */
export function musicGain(music: ClipMusic, words: ReadonlyArray<HookWord>, t: number, lengthSec: number): number {
  const fade = Math.min(clamp01(t / MUSIC_FADE_IN_SEC), clamp01((lengthSec - t) / MUSIC_FADE_OUT_SEC));
  return music.level * fade * (music.duck && speechAt(words, t) ? DUCK_PREVIEW : 1);
}

interface Bed { el: HTMLAudioElement; ctx: AudioContext; gain: GainNode; src: MediaElementAudioSourceNode; release: () => void }

/** Plays the music bed with the clip: started and stopped with it, held to its time, ducked under the words. */
export function useClipMusic(view: ClipExtrasView | null, playing: boolean, t: number, lengthSec: number): void {
  const music = view?.extras.music ?? null;
  const file = music?.file ?? null;
  const bed = useRef<Bed | null>(null);
  useEffect(() => {
    if (!file) return;
    const el = document.createElement('audio');
    el.crossOrigin = 'use-credentials';
    el.loop = true;
    el.src = `${API_BASE_URL}/api/edit-sounds/file/${file}`;
    let made: Bed | null = null;
    const hold = holdAudioContext();
    try {
      if (!hold) throw new Error('Web Audio unavailable');
      const { ctx } = hold;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      const src = ctx.createMediaElementSource(el);
      src.connect(gain).connect(ctx.destination);
      made = { el, ctx, gain, src, release: hold.release };
      bed.current = made;
    } catch (error) {
      hold?.release();
      logger.warn('Music preview unavailable', { error: (error as Error).message });
    }
    return () => { el.pause(); bed.current = null; if (made) { made.src.disconnect(); made.gain.disconnect(); made.release(); } };
  }, [file]);

  useEffect(() => {
    const b = bed.current;
    if (!b) return;
    if (!playing) { b.el.pause(); return; }
    void b.ctx.resume().catch(() => undefined);
    const d = Number.isFinite(b.el.duration) && b.el.duration > 0 ? b.el.duration : 0;
    if (d) b.el.currentTime = t % d;
    void b.el.play().catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- start from where the clip is when it starts, not on every frame
  }, [playing, file]);

  useEffect(() => {
    const b = bed.current;
    if (!b || !music) return;
    b.gain.gain.setTargetAtTime(playing ? musicGain(music, view?.words ?? [], t, lengthSec) : 0, b.ctx.currentTime, 0.08);
  }, [t, playing, music, view?.words, lengthSec]);
}
