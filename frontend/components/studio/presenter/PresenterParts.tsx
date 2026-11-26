'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Pause, Play, RotateCcw } from 'lucide-react';
import { assetUrl } from '@/lib/stage/assets';
import { clockText, type Deck } from '@/lib/stage/presenter';
import { FOCUS, INPUT } from '@/components/tape/ui';

/**
 * Pieces of the presenter window (Keynote's and PowerPoint's presenter view:
 * current slide large, next slide, notes, timer and clock, a slide grid).
 * Slides are dark like every picture surface; the rest is the light tape look.
 */

/** The slide at the shape its box has on the program, so a point on it maps straight onto the canvas. */
export function SlideFrame({ deck, index, children, label }: { deck: Deck; index: number; children?: ReactNode; label: string }) {
  const src = deck.srcs[index];
  const fit = String(deck.layer.props.fit) === 'cover' ? 'cover' : 'contain';
  const aspect = `${Math.max(1, deck.rect.w * 16)} / ${Math.max(1, deck.rect.h * 9)}`;
  return (
    <div className="relative w-full overflow-hidden rounded-[16px] bg-[#111]" style={{ aspectRatio: aspect }} aria-label={label}>
      {/* eslint-disable-next-line @next/next/no-img-element -- slide pictures come from the API, sized by the deck box */}
      {src && <img src={assetUrl(src)} alt="" draggable={false} className="h-full w-full select-none" style={{ objectFit: fit }} />}
      {children}
    </div>
  );
}

/**
 * The whole program canvas laid over a slide box: marks (canvas fractions)
 * drawn inside it land where they are on air, and what falls outside the
 * slide is cut off.
 */
export function CanvasOverSlide({ deck, children }: { deck: Deck; children: ReactNode }) {
  const { x, y, w, h } = deck.rect;
  return (
    <div className="pointer-events-none absolute" style={{ left: `${(-x / w) * 100}%`, top: `${(-y / h) * 100}%`, width: `${(100 / w) * 100}%`, height: `${(100 / h) * 100}%` }}>
      {children}
    </div>
  );
}

const NOTE_SAVE_MS = 600;

/** The slide's speaker notes, saved a moment after typing stops (and when leaving the slide). */
export function NotesEditor({ index, value, onSave }: { index: number; value: string; onSave: (index: number, text: string) => void }) {
  const [text, setText] = useState(value);
  const dirty = useRef<{ index: number; text: string } | null>(null);
  const live = useRef(onSave);
  live.current = onSave;
  useEffect(() => { if (!dirty.current) setText(value); }, [value]);
  useEffect(() => {
    setText(value);
    return () => { if (dirty.current) { live.current(dirty.current.index, dirty.current.text); dirty.current = null; } };
    // Only a new slide resets the box; `value` updates are handled above.
  }, [index]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!dirty.current) return;
    const id = window.setTimeout(() => { if (dirty.current) { live.current(dirty.current.index, dirty.current.text); dirty.current = null; } }, NOTE_SAVE_MS);
    return () => window.clearTimeout(id);
  }, [text]);
  return (
    <label className="flex min-h-0 flex-1 flex-col gap-1.5">
      <span className="text-[13px] font-semibold">Notes for slide {index + 1}</span>
      <textarea value={text} data-testid="presenter-notes" placeholder="Nothing yet. Type what you want to say on this slide."
        onChange={(e) => { setText(e.target.value); dirty.current = { index, text: e.target.value }; }}
        className={`${INPUT} min-h-[140px] flex-1 resize-none text-[17px] leading-relaxed`} />
    </label>
  );
}

/** Jump to any slide (PowerPoint's "See all slides"). */
export function SlideGrid({ deck, onPick }: { deck: Deck; onPick: (index: number) => void }) {
  return (
    <ol aria-label="All slides" data-testid="presenter-grid" className="grid grid-cols-[repeat(auto-fill,minmax(120px,1fr))] gap-2">
      {deck.srcs.map((src, i) => (
        <li key={`${src}-${i}`}>
          <button type="button" onClick={() => onPick(i)} aria-current={i === deck.index ? 'true' : undefined} aria-label={`Slide ${i + 1}`}
            className={`relative block w-full overflow-hidden rounded-[10px] border-2 bg-[#111] aria-[current]:border-black aria-[current]:shadow-[0_3px_0_0_#000] border-transparent ${FOCUS}`}>
            {/* eslint-disable-next-line @next/next/no-img-element -- thumbnails of the deck's own pictures */}
            <img src={assetUrl(src)} alt="" loading="lazy" className="aspect-video w-full object-contain" />
            <span className="absolute bottom-1 left-1 rounded-full bg-white px-1.5 text-[11px] font-semibold text-black">{i + 1}</span>
          </button>
        </li>
      ))}
    </ol>
  );
}

function useNow(ms: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const id = window.setInterval(() => setNow(Date.now()), ms); return () => window.clearInterval(id); }, [ms]);
  return now;
}

/** Elapsed time since the window opened (pause, reset) and the time of day. */
export function PresenterClock() {
  const now = useNow(500);
  const [start, setStart] = useState(() => Date.now());
  const [pausedAt, setPausedAt] = useState<number | null>(null);
  const elapsed = (pausedAt ?? now) - start;
  const toggle = () => {
    if (pausedAt === null) { setPausedAt(Date.now()); return; }
    setStart((s) => s + (Date.now() - pausedAt));
    setPausedAt(null);
  };
  const btn = `grid h-8 w-8 place-items-center rounded-full border-[1.5px] border-black bg-white hover:bg-[#F6F7F8] ${FOCUS}`;
  return (
    <div className="flex items-center gap-3">
      <span className="font-tape-display text-[28px] font-medium tabular-nums" data-testid="presenter-elapsed" aria-label="Time presenting">{clockText(elapsed)}</span>
      <button type="button" onClick={toggle} aria-label={pausedAt === null ? 'Pause timer' : 'Resume timer'} className={btn}>{pausedAt === null ? <Pause size={14} /> : <Play size={14} />}</button>
      <button type="button" onClick={() => { setStart(Date.now()); setPausedAt(null); }} aria-label="Reset timer" className={btn}><RotateCcw size={14} /></button>
      <span className="ml-2 text-[15px] tabular-nums text-[#4A4E55]" aria-label="Time of day">{new Date(now).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
    </div>
  );
}
