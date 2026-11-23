'use client';

import { useEffect, useRef, useState } from 'react';
import { Flag, Scissors, Undo2 } from 'lucide-react';
import { removedSections, SOURCE_STRIDE, sourceToEdited, spoken, type EditDoc, type Removed } from '@/lib/edit/doc';
import { timecode } from '@/lib/edit/timeline';
import { BTN_PRIMARY_SM, FOCUS, MENU } from '@/components/tape/ui';
import type { Editor } from '../editor';
import { GRIP_H, PAD_X, RULER_H, TRACK_TOP, type Block } from './geometry';
import type { PlayerEngine } from '@/lib/edit/player/engine';

/**
 * What sits on the timeline besides clips: the take's markers and chapters as
 * pins, the cut points, and the playhead.
 *
 * A cut point is where part of the take was removed. Clicking it says what
 * was removed and offers to bring it back, in place (Descript shows removed
 * text struck through where it was; Riverside's timeline restores a cut from
 * the cut itself), so nothing removed is ever out of reach.
 */

export function Pins({ editor, pps, onSeek }: { editor: Editor; pps: number; onSeek: (edited: number) => void }) {
  return (
    <>
      {editor.pins.map((p) => {
        const at = sourceToEdited(editor.store.doc, p.at);
        if (at === null) return null;
        return (
          <button key={p.id} type="button" data-role="button" data-testid="edit-pin" onClick={() => onSeek(at)} title={`${p.label} (${timecode(at)})`} aria-label={`${p.kind === 'marker' ? 'Marker' : 'Chapter'}: ${p.label}, at ${timecode(at)}`}
            className={`absolute z-[3] grid h-[16px] -translate-x-1/2 place-items-center rounded-[5px] border border-black text-black ${p.kind === 'marker' ? 'w-[16px] bg-[#C7F000]' : 'max-w-[120px] bg-white px-1 text-[10px] font-medium leading-none'} ${FOCUS}`}
            style={{ left: PAD_X + at * pps, top: RULER_H + 2 }}>
            {p.kind === 'marker' ? <Flag size={9} aria-hidden /> : <span className="truncate">{p.label}</span>}
          </button>
        );
      })}
    </>
  );
}

export interface Cut { gap: Removed; x: number }

/** Each removed part with where its cut point is drawn: after the clip it followed in the take, else before the clip it came before. */
export function cutsOf(doc: EditDoc, duration: number, blocks: Block[]): Cut[] {
  const out: Cut[] = [];
  for (const gap of removedSections(doc, duration)) {
    const after = blocks.find((b) => b.span.clip.id === gap.after);
    const before = blocks.find((b) => b.span.clip.id === gap.before);
    if (after) out.push({ gap, x: after.x + after.w }); else if (before) out.push({ gap, x: before.x });
  }
  return out;
}

/** Cut points closer together than this are thinned out (zoom in to reach each one). */
const CUT_GAP_PX = 14;

export function CutPoints({ cuts, open, onOpen, from, to }: { cuts: Cut[]; open: Removed | null; onOpen: (gap: Removed | null) => void; /** Only cut points in this stretch of content pixels are rendered. */ from: number; to: number }) {
  let lastX = -Infinity;
  return (
    <>
      {[...cuts].sort((a, b) => a.x - b.x).map(({ gap, x }) => {
        if (x - lastX < CUT_GAP_PX) return null;
        lastX = x;
        if (x < from || x > to) return null;
        const on = open?.start === gap.start && open.end === gap.end;
        return (
          <button key={`${gap.start}-${gap.end}`} type="button" data-role="button" data-testid="edit-cut" aria-expanded={on} onClick={() => onOpen(on ? null : gap)}
            title={`${spoken(gap.end - gap.start)} removed here`} aria-label={`Cut: ${spoken(gap.end - gap.start)} removed here. Show it.`}
            className={`absolute z-[5] grid h-[18px] w-[18px] -translate-x-1/2 place-items-center rounded-full border-[1.5px] border-black ${on ? 'bg-black text-white' : 'bg-white text-black hover:bg-[#C7F000]'} ${FOCUS}`}
            style={{ left: x, top: TRACK_TOP + GRIP_H / 2 - 9 }}>
            <Scissors size={10} aria-hidden />
          </button>
        );
      })}
    </>
  );
}

/** What a cut point shows when opened. `left` is in pixels of the timeline's own box. */
export function CutCard({ gap, left, top, onRestore, onClose }: { gap: Removed; left: number; top: number; onRestore: () => void; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector('button')?.focus();
    const away = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node) && !(e.target as HTMLElement).closest('[data-testid="edit-cut"]')) onClose(); };
    window.addEventListener('pointerdown', away);
    return () => window.removeEventListener('pointerdown', away);
  }, [onClose]);
  return (
    <div ref={ref} role="dialog" aria-label="Removed part" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }} className={`${MENU} absolute z-30 w-[236px] !p-3`} style={{ left, top }}>
      <p className="text-[13px] font-semibold">{spoken(gap.end - gap.start)} removed</p>
      <p className="mt-0.5 text-[12px] tabular-nums text-[#4A4E55]">{timecode(gap.start % SOURCE_STRIDE, true)} to {timecode(gap.end % SOURCE_STRIDE, true)} of {gap.start >= SOURCE_STRIDE ? 'the added file' : 'the take'}</p>
      <button type="button" onClick={onRestore} className={`${BTN_PRIMARY_SM} mt-2.5 w-full !text-[13px]`}><Undo2 size={14} aria-hidden /> Bring it back</button>
    </div>
  );
}

/** The playhead. It moves every frame by listening to the player directly; React only re-renders its accessible value now and then. */
export function Playhead({ player, pps, height, total, scroller }: { player: PlayerEngine; pps: number; height: number; total: number; scroller: React.RefObject<HTMLDivElement | null> }) {
  const el = useRef<HTMLDivElement>(null);
  const [value, setValue] = useState(0);
  useEffect(() => {
    let last = -1;
    let told = 0;
    return player.onTime((t) => {
      if (t === last) return;
      const x = PAD_X + t * pps;
      if (el.current) el.current.style.transform = `translateX(${x}px)`;
      const view = scroller.current;
      // Keep the playhead in view as it moves (a page at a time while playing).
      if (view && last >= 0 && (x > view.scrollLeft + view.clientWidth - 24 || x < view.scrollLeft)) view.scrollLeft = Math.max(0, x - 80);
      last = t;
      if (performance.now() - told > 500) { told = performance.now(); setValue(t); }
    });
  }, [player, pps, scroller]);
  return (
    <div ref={el} data-role="playhead" data-testid="edit-playhead" role="slider" tabIndex={0} aria-label="Playhead" aria-orientation="horizontal" aria-valuemin={0} aria-valuemax={Math.round(total * 100) / 100} aria-valuenow={Math.round(value * 100) / 100} aria-valuetext={`${timecode(value)} of ${timecode(total)}`}
      className={`group/p absolute left-0 top-0 z-[6] -ml-[7px] w-[14px] cursor-ew-resize touch-none will-change-transform ${FOCUS}`} style={{ height }}>
      <span className="absolute left-[1px] top-[3px] h-[12px] w-[12px] rounded-[3px] rounded-b-[7px] border-[1.5px] border-black bg-[#C7F000]" />
      <span className="absolute bottom-0 left-[6px] top-[14px] w-[2px] bg-black" />
    </div>
  );
}
