'use client';

import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState, type CSSProperties } from 'react';
import { Pause, Play } from 'lucide-react';
import { assetUrl } from '@/lib/stage/assets';
import { trackUrl } from '../library/data';
import { audiogramLayout, luminance, textColorFor, type AudiogramAspect, type AudiogramStyle } from '@/lib/clips/audiogram';
import type { Range } from '@/lib/clips/adjust';
import { CaptionOverlay, type ClipCaptionView } from './ClipCaptions';
import { FOCUS } from '../ui';

/**
 * The audiogram as it will be made, drawn from the same layout numbers as the
 * file (lib/clips/audiogram, the backend's twin): background or dimmed
 * picture, title and speaker, the waveform, the captions. Play runs the take's
 * sound through the range.
 *
 * The bars follow the take's real stored loudness (the review's `levels`);
 * how that loudness spreads across the bars is a fixed profile here, where the
 * file draws the true spectrum. With no stored loudness the bars stay still
 * rather than move to invented sound.
 */

export interface AudiogramLevels { levels: number[] | null; levelsFrom: number; levelsPerSec: number }
export interface AudiogramPreviewHandle { time: () => number; toggle: () => void; playFrom: (sec: number) => void }

interface Props {
  style: AudiogramStyle; aspect: AudiogramAspect; range: Range;
  trackId: string | null; levels: AudiogramLevels | null;
  captions: ClipCaptionView | null; onTime?: (sec: number) => void;
}

const pct = (n: number) => `${(n * 100).toFixed(3)}%`;
/** A spectrum-like resting shape for each bar: speech is loudest low and falls off. */
const profile = (i: number, n: number) => 0.35 + 0.65 * Math.abs(Math.sin((i + 1) * 1.7)) * (1 - (0.6 * i) / n);

function levelAt(levels: AudiogramLevels | null, sec: number): number | null {
  if (!levels?.levels?.length) return null;
  const i = Math.floor((sec - levels.levelsFrom) * levels.levelsPerSec);
  return levels.levels[Math.min(levels.levels.length - 1, Math.max(0, i))] ?? 0;
}

function Wave({ style, aspect, level }: { style: AudiogramStyle; aspect: AudiogramAspect; level: number }) {
  const l = audiogramLayout(aspect);
  const box: CSSProperties = { position: 'absolute', left: pct(l.waveX / l.width), top: pct(l.waveY / l.height), width: pct(l.waveW / l.width), height: pct(l.waveH / l.height) };
  if (style.wave === 'line') {
    const points = Array.from({ length: 81 }, (_, i) => `${i},${(50 + Math.sin(i * 0.9) * 46 * Math.max(0.03, level)).toFixed(2)}`).join(' ');
    return (
      <svg aria-hidden viewBox="0 0 80 100" preserveAspectRatio="none" style={box}>
        <polyline points={points} fill="none" stroke={style.waveColor} strokeWidth={2} vectorEffect="non-scaling-stroke" />
      </svg>
    );
  }
  return (
    <div aria-hidden style={{ ...box, display: 'flex', alignItems: 'center', gap: pct(l.barGap / l.waveW) }}>
      {Array.from({ length: l.bars }, (_, i) => (
        <span key={i} style={{ flex: 1, background: style.waveColor, height: pct(Math.max(0.04, level * profile(i, l.bars))) }} />
      ))}
    </div>
  );
}

/** The picture: background or dimmed picture, title and speaker, the waveform, the captions. */
function Stage({ style, aspect, level, captions, clock }: { style: AudiogramStyle; aspect: AudiogramAspect; level: number; captions: ClipCaptionView | null; clock: number }) {
  const l = audiogramLayout(aspect);
  const text = textColorFor(style);
  const speakerColor = style.image || luminance(style.background) <= 0.45 ? style.waveColor : '#4A4E55';
  return (
    <div className="relative mx-auto overflow-hidden rounded-[14px] border-[1.5px] border-black" style={{ aspectRatio: `${l.width} / ${l.height}`, maxHeight: 420, background: style.background, containerType: 'size' }}>
      {style.image && <div aria-hidden className="absolute inset-0 bg-cover bg-center" style={{ backgroundImage: `url("${assetUrl(style.image)}")` }} />}
      {style.image && <div aria-hidden className="absolute inset-0 bg-black/45" />}
      {(style.title || style.speaker) && (
        <div className="absolute inset-x-[8%] text-center" style={{ top: pct(l.titleY / l.height), fontFamily: 'var(--font-inter), Inter, Helvetica, Arial, sans-serif', lineHeight: 1.2 }}>
          {style.title && <p data-testid="audiogram-title" className="font-bold" style={{ color: text, fontSize: `${((l.titleSize / l.width) * 100).toFixed(3)}cqw` }}>{style.title}</p>}
          {style.speaker && <p data-testid="audiogram-speaker" style={{ color: speakerColor, fontSize: `${((l.speakerSize / l.width) * 100).toFixed(3)}cqw` }}>{style.speaker}</p>}
        </div>
      )}
      <Wave style={style} aspect={aspect} level={level} />
      {captions && <CaptionOverlay view={captions} t={clock} box={{ left: 0, top: 0, width: 1, height: 1 }} />}
    </div>
  );
}

export const AudiogramPreview = forwardRef<AudiogramPreviewHandle, Props>(function AudiogramPreview({ style, aspect, range, trackId, levels, captions, onTime }, ref) {
  const audio = useRef<HTMLAudioElement>(null);
  const [now, setNow] = useState(range.startSec);
  const [playing, setPlaying] = useState(false);
  const rangeRef = useRef(range);
  rangeRef.current = range;

  const tick = useCallback(() => {
    const el = audio.current;
    if (!el) return;
    const t = el.currentTime;
    if (t >= rangeRef.current.endSec) { el.pause(); el.currentTime = rangeRef.current.startSec; }
    setNow(el.currentTime);
    onTime?.(el.currentTime);
  }, [onTime]);

  useEffect(() => {
    if (!playing) return;
    let id = 0;
    const loop = () => { tick(); id = window.requestAnimationFrame(loop); };
    id = window.requestAnimationFrame(loop);
    return () => window.cancelAnimationFrame(id);
  }, [playing, tick]);

  const playFrom = useCallback((sec: number) => {
    const el = audio.current;
    if (!el) return;
    el.currentTime = Math.min(Math.max(sec, rangeRef.current.startSec), rangeRef.current.endSec - 0.05);
    void el.play().catch(() => setPlaying(false));
  }, []);
  const toggle = useCallback(() => {
    const el = audio.current;
    if (!el) return;
    if (!el.paused) { el.pause(); return; }
    const t = el.currentTime;
    playFrom(t < rangeRef.current.startSec || t >= rangeRef.current.endSec - 0.05 ? rangeRef.current.startSec : t);
  }, [playFrom]);
  useImperativeHandle(ref, () => ({ time: () => audio.current?.currentTime ?? rangeRef.current.startSec, toggle, playFrom }), [toggle, playFrom]);

  const level = levelAt(levels, now) ?? (levels?.levels ? 0 : 0.5);
  const clock = Math.max(0, now - range.startSec);
  return (
    <div className="space-y-2" data-testid="audiogram-preview" data-aspect={aspect}>
      <Stage style={style} aspect={aspect} level={playing ? level : Math.max(level, 0.25)} captions={captions} clock={clock} />
      <div className="flex items-center gap-3">
        <button type="button" onClick={toggle} disabled={!trackId} aria-label={playing ? 'Pause' : 'Play'} className={`inline-flex h-9 w-9 items-center justify-center rounded-full border-[1.5px] border-black bg-white disabled:opacity-50 ${FOCUS}`}>
          {playing ? <Pause size={16} aria-hidden /> : <Play size={16} aria-hidden />}
        </button>
        <span className="text-[13px] tabular-nums text-[#4A4E55]">{clock.toFixed(1)} s of {(range.endSec - range.startSec).toFixed(1)} s</span>
        {!trackId && <span className="text-[13px] text-[#6B6F76]">The sound is still being prepared.</span>}
        {trackId && !levels?.levels && <span className="text-[13px] text-[#6B6F76]">The bars follow the sound in the made file.</span>}
      </div>
      {trackId && (
        <audio
          ref={audio} src={`${trackUrl(trackId)}#t=${range.startSec.toFixed(2)}`} preload="metadata"
          onPlay={() => setPlaying(true)} onPause={() => { setPlaying(false); tick(); }} onEnded={() => setPlaying(false)} className="hidden"
        />
      )}
    </div>
  );
});
