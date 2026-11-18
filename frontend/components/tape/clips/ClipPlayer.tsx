'use client';

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Pause, Play, Repeat } from 'lucide-react';
import { trackUrl } from '../library/data';
import { FOCUS, SEGMENT, SEGMENTED } from '../ui';
import { canMoveCrop, cropFrame, lengthLabel, positionFromPointer, type CropFrame, type Range } from '@/lib/clips/adjust';

/**
 * Plays the source take from the clip's start to its end, in place, with the
 * crop drawn on top. Nothing is rendered to preview: the take is streamed with
 * range requests and the player stops (or loops) at the end itself.
 *
 * The crop frame uses the renderer's own sums and the "9:16" view is the same
 * video cropped by the browser with the same offset, so what is shown is what
 * gets made (research need: "after downloading the clip, it looks entirely
 * different"). Reference: Riverside and CapCut's draggable crop frame.
 */

export interface ClipPlayerHandle { toggle: () => void; playFrom: (sec: number) => void; time: () => number }
type View = 'frame' | 'result';

interface Props {
  trackId: string; range: Range; bias: number; aspect: { w: number; h: number; label: string };
  /** Size from the server when it knows it; the video's own size is used once loaded. */
  size: { width: number | null; height: number | null };
  locked: boolean;
  onBias: (next: number) => void; onTime: (sec: number) => void; onCanCrop: (can: boolean | null) => void;
}

const pct = (n: number) => `${(n * 100).toFixed(3)}%`;

/** The part that will be kept, outlined; the rest dimmed. Drag it, or use the arrow keys. */
function CropOverlay({ frame: f, bias, label, locked, onBias }: { frame: CropFrame; bias: number; label: string; locked: boolean; onBias: (next: number) => void }) {
  const onKey = (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 0.1 : 0.02;
    const to = e.key === 'ArrowLeft' ? bias - step : e.key === 'ArrowRight' ? bias + step : e.key === 'Home' ? 0 : e.key === 'End' ? 1 : null;
    if (to === null || locked) return;
    e.preventDefault(); e.stopPropagation();
    onBias(Math.round(Math.min(1, Math.max(0, to)) * 1000) / 1000);
  };
  return (
    <>
      <div aria-hidden className="pointer-events-none absolute inset-y-0 left-0 bg-black/60" style={{ width: pct(f.left) }} />
      <div aria-hidden className="pointer-events-none absolute inset-y-0 right-0 bg-black/60" style={{ width: pct(1 - f.left - f.width) }} />
      <div
        role="slider" tabIndex={locked ? -1 : 0} aria-label={`Crop position for ${label}`} aria-orientation="horizontal"
        aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(bias * 100)}
        aria-valuetext={bias === 0 ? 'Left' : bias === 1 ? 'Right' : bias === 0.5 ? 'Centre' : `${Math.round(bias * 100)} percent from the left`}
        onKeyDown={onKey} data-testid="crop-frame"
        className="absolute border-2 border-[#C7F000] outline-none focus-visible:shadow-[0_0_0_3px_#fff]"
        style={{ left: pct(f.left), width: pct(f.width), top: pct(f.top), height: pct(f.height) }}
      />
    </>
  );
}

interface BarProps {
  playing: boolean; played: number; length: number; loop: boolean; view: View; label: string;
  onToggle: () => void; onSeek: (frac: number) => void; onLoop: () => void; onView: (v: View) => void;
}

function PlayerBar({ playing, played, length, loop, view, label, onToggle, onSeek, onLoop, onView }: BarProps) {
  const round = `grid h-9 w-9 shrink-0 place-items-center rounded-full border-[1.5px] border-black hover:bg-[#F6F7F8] ${FOCUS}`;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <button type="button" onClick={onToggle} aria-label={playing ? 'Pause' : 'Play the clip'} className={`${round} bg-white`}>
        {playing ? <Pause size={16} aria-hidden /> : <Play size={16} aria-hidden />}
      </button>
      <div
        className="h-2 min-w-[60px] flex-1 cursor-pointer overflow-hidden rounded-full bg-[#E3E5E8]" aria-hidden
        onClick={(e) => { const b = e.currentTarget.getBoundingClientRect(); onSeek((e.clientX - b.left) / b.width); }}
      >
        <div className="h-full bg-black" style={{ width: pct(length > 0 ? played / length : 0) }} />
      </div>
      <span className="text-[13px] tabular-nums text-[#4A4E55]" data-testid="clip-clock">{played.toFixed(1)} of {lengthLabel(length)}</span>
      <button type="button" onClick={onLoop} aria-pressed={loop} aria-label="Repeat the clip" title="Repeat" className={`${round} aria-pressed:bg-black aria-pressed:text-white`}>
        <Repeat size={15} aria-hidden />
      </button>
      <div role="group" aria-label="Preview" className={SEGMENTED}>
        <button type="button" aria-pressed={view === 'frame'} onClick={() => onView('frame')} className={`${SEGMENT} !px-3 !py-1 !text-[13px]`}>Whole picture</button>
        <button type="button" aria-pressed={view === 'result'} onClick={() => onView('result')} className={`${SEGMENT} !px-3 !py-1 !text-[13px]`}>{label}</button>
      </div>
    </div>
  );
}

export const ClipPlayer = forwardRef<ClipPlayerHandle, Props>(function ClipPlayer({ trackId, range, bias, aspect, size, locked, onBias, onTime, onCanCrop }, ref) {
  const video = useRef<HTMLVideoElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const first = useRef(range.startSec);
  const live = useRef({ range, loop: false });
  const [dims, setDims] = useState({ w: size.width ?? 0, h: size.height ?? 0 });
  const [playing, setPlaying] = useState(false);
  const [now, setNow] = useState(range.startSec);
  const [loop, setLoop] = useState(false);
  const [view, setView] = useState<View>('frame');
  const [broken, setBroken] = useState(false);
  live.current = { range, loop };

  const can = dims.w > 0 ? canMoveCrop(dims.w, dims.h, aspect.w, aspect.h) : null;
  useEffect(() => { onCanCrop(can); }, [can, onCanCrop]);

  const seek = (sec: number) => { const v = video.current; if (v) { v.currentTime = sec; setNow(sec); onTime(sec); } };
  const playFrom = (sec: number) => { const v = video.current; if (!v) return; seek(sec); void v.play().catch(() => setPlaying(false)); };
  const toggle = () => {
    const v = video.current;
    if (!v) return;
    if (!v.paused) { v.pause(); return; }
    const { startSec, endSec } = live.current.range;
    playFrom(v.currentTime < startSec || v.currentTime >= endSec - 0.05 ? startSec : v.currentTime);
  };
  useImperativeHandle(ref, () => ({ toggle, playFrom, time: () => video.current?.currentTime ?? live.current.range.startSec }));

  // Stop (or loop) exactly at the end: timeupdate fires too rarely to land on it.
  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const tick = () => {
      const v = video.current;
      if (v && v.currentTime >= live.current.range.endSec) {
        if (live.current.loop) v.currentTime = live.current.range.startSec;
        else { v.pause(); v.currentTime = live.current.range.startSec; }
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  // A moved edge shows its own frame while paused: the first frame, or the last.
  const edges = useRef(range);
  useEffect(() => {
    const was = edges.current;
    edges.current = range;
    const v = video.current;
    if (!v || !v.paused) return;
    if (was.startSec !== range.startSec) seek(range.startSec);
    else if (was.endSec !== range.endSec) seek(Math.max(range.startSec, range.endSec - 0.05));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- seek only reads refs
  }, [range]);

  const drag = (e: React.PointerEvent) => {
    const box = stage.current?.getBoundingClientRect();
    if (!box || locked) return;
    onBias(positionFromPointer((e.clientX - box.left) / box.width, cropFrame(dims.w, dims.h, bias, aspect.w, aspect.h).width));
  };
  const f = cropFrame(dims.w, dims.h, bias, aspect.w, aspect.h);
  const length = range.endSec - range.startSec;
  const played = Math.min(length, Math.max(0, now - range.startSec));
  const showFrame = view === 'frame' && can === true;

  return (
    <div>
      <div className="grid place-items-center overflow-hidden rounded-[14px] bg-[#1B1D21]">
        <div
          ref={stage} data-testid="clip-stage"
          className={`relative ${showFrame && !locked ? 'cursor-ew-resize touch-none' : ''}`}
          style={view === 'frame' ? { width: '100%', aspectRatio: dims.w > 0 ? `${dims.w} / ${dims.h}` : '16 / 9' } : { height: 320, aspectRatio: `${aspect.w} / ${aspect.h}` }}
          onPointerDown={showFrame ? (e) => { e.currentTarget.setPointerCapture(e.pointerId); drag(e); } : undefined}
          onPointerMove={showFrame ? (e) => { if (e.buttons === 1) drag(e); } : undefined}
        >
          <video
            ref={video} src={`${trackUrl(trackId)}#t=${first.current.toFixed(2)}`} preload="metadata" playsInline
            className="absolute inset-0 h-full w-full"
            style={{ objectFit: view === 'frame' ? 'contain' : 'cover', objectPosition: `${(bias * 100).toFixed(2)}% 50%` }}
            onLoadedMetadata={(e) => { const v = e.currentTarget; setDims({ w: v.videoWidth, h: v.videoHeight }); if (Math.abs(v.currentTime - first.current) > 0.5) v.currentTime = first.current; }}
            onTimeUpdate={(e) => { setNow(e.currentTarget.currentTime); onTime(e.currentTarget.currentTime); }}
            onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onError={() => setBroken(true)}
          />
          {showFrame && <CropOverlay frame={f} bias={bias} label={aspect.label} locked={locked} onBias={onBias} />}
          {broken && <p className="absolute inset-0 grid place-items-center p-4 text-center text-[14px] text-white/80">This take cannot be played here.</p>}
        </div>
      </div>
      <PlayerBar playing={playing} played={played} length={length} loop={loop} view={view} label={aspect.label} onToggle={toggle} onSeek={(frac) => seek(range.startSec + frac * length)} onLoop={() => setLoop((l) => !l)} onView={setView} />
    </div>
  );
});
