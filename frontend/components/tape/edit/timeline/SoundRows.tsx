'use client';

import { useEffect, useMemo, type KeyboardEvent } from 'react';
import { Mic, Music, Zap } from 'lucide-react';
import { isTakeSound } from '@/lib/edit/clipAudio';
import { FRAME_SEC, type EditDoc, type EditSound } from '@/lib/edit/doc';
import { laneOf } from '@/lib/edit/overlays';
import { isMuted, isParked, kindOfSound, moveSound, soundEnd, soundLength, trimSound } from '@/lib/edit/sounds';
import { timecode } from '@/lib/edit/timeline';
import type { Editor } from '../editor';
import { useLibrary, wantPeaks } from '../sound/library';
import { fileLength, pickSound } from '../sound/ops';
import { isPicked, pickWith } from '../selection/ops';
import { PAD_X, ROW_GAP, ROWS_PAD, RULER_H } from './geometry';
import { useSoundDrag, type SoundGrab } from './useSoundDrag';
import type { TimelineView } from './useTimelineView';
import { addSoundKey, moveSoundKey, removeSoundKey, soundKeyViews, soundLine } from '@/lib/edit/volumeKeys';
import { LevelLine, type LevelOps } from './LevelLine';

/** A sound's volume line and points (lib/edit/volumeKeys.ts). */
const soundOps = (s: EditSound): LevelOps => ({
  line: (offset) => soundLine(s, offset), points: soundKeyViews(s),
  add: (doc, offset) => addSoundKey(doc, s.id, offset), move: (doc, i, offset, level) => moveSoundKey(doc, s.id, i, offset, level), remove: (doc, i) => removeSoundKey(doc, s.id, i),
});

/**
 * The sound lanes, under the overlay lanes: one block per added sound on
 * EDITED time with its waveform inside (every editor's audio track; Descript
 * and CapCut draw the wave in the clip). Same look and gestures as the
 * overlay blocks: drag to move, drag an end to trim inside the file, drag
 * the small square at a top corner to fade (Final Cut's fade handles); the
 * fades are drawn as ramps over the wave. Sounds that overlap stack in lanes.
 */

export const SOUND_H = 34;
/** Space the sound lanes take, for the timeline's height. */
export const soundsHeight = (lanes: number) => (lanes ? ROWS_PAD + lanes * (SOUND_H + ROW_GAP) : 0);

const FOCUS_IN = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-black';
const EDGE = `absolute inset-y-0 z-[7] w-[8px] cursor-ew-resize touch-none ${FOCUS_IN}`;
const HANDLE = `absolute top-[2px] z-[8] h-[9px] w-[9px] -translate-x-1/2 cursor-ew-resize touch-none rounded-[2px] border-[1.5px] border-black bg-white ${FOCUS_IN}`;
type Start = (e: React.PointerEvent, grab: SoundGrab) => void;

/** Lanes for the sounds that are heard (a sound whose kept moment was cut is not drawn). */
export function soundLanes(doc: EditDoc) {
  return laneOf(doc.sounds.filter((s) => !isParked(doc, s)).map((s) => ({ id: s.id, from: s.at, to: soundEnd(s) })));
}

function arrows(e: KeyboardEvent, act: (delta: number) => void): void {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  e.preventDefault();
  e.stopPropagation();
  act((e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 1 : FRAME_SEC));
}

/** The waveform of the part of the file the sound plays, as one SVG path (at most ~1 point per pixel). */
function Wave({ s, width, peaks }: { s: EditSound; width: number; peaks: { per: number; peaks: number[] } | undefined }) {
  const d = useMemo(() => {
    if (!peaks || width < 2) return '';
    const from = Math.floor(s.start * peaks.per);
    const to = Math.min(peaks.peaks.length, Math.ceil(s.end * peaks.per));
    const n = Math.max(1, Math.min(to - from, Math.round(width), 1500));
    const step = (to - from) / n;
    let path = '';
    for (let i = 0; i < n; i++) {
      let max = 0;
      for (let k = Math.floor(from + i * step); k < Math.min(to, from + (i + 1) * step); k++) max = Math.max(max, peaks.peaks[k] ?? 0);
      const h = Math.max(0.5, (max / 255) * 13);
      path += `M${((i + 0.5) / n) * 100} ${15 - h}V${15 + h}`;
    }
    return path;
  }, [s.start, s.end, width, peaks]);
  if (!d) return null;
  return <svg aria-hidden viewBox="0 0 100 30" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full"><path d={d} stroke="#2B2E33" strokeOpacity={0.55} strokeWidth={1} vectorEffect="non-scaling-stroke" fill="none" /></svg>;
}

/** The fade ramps, shaded over the wave. */
function Fades({ s, pps, width }: { s: EditSound; pps: number; width: number }) {
  const fi = (s.fadeIn ?? 0) * pps;
  const fo = (s.fadeOut ?? 0) * pps;
  if (fi < 1 && fo < 1) return null;
  return (
    <svg aria-hidden width={width} height={SOUND_H} className="pointer-events-none absolute left-0 top-0">
      {fi >= 1 && <polygon points={`0,0 ${fi},0 0,${SOUND_H}`} fill="#000" fillOpacity={0.14} />}
      {fo >= 1 && <polygon points={`${width},0 ${width - fo},0 ${width},${SOUND_H}`} fill="#000" fillOpacity={0.14} />}
      {fi >= 1 && <line x1={0} y1={SOUND_H} x2={fi} y2={0} stroke="#000" strokeWidth={1} />}
      {fo >= 1 && <line x1={width - fo} y1={0} x2={width} y2={SOUND_H} stroke="#000" strokeWidth={1} />}
    </svg>
  );
}

function SoundBlock({ editor, s, top, pps, start, peaks }: { editor: Editor; s: EditSound; top: number; pps: number; start: Start; peaks: { per: number; peaks: number[] } | undefined }) {
  const { store, selection } = editor;
  const doc = store.doc;
  const x = PAD_X + s.at * pps;
  const w = Math.max(4, soundLength(s) * pps);
  const on = isPicked(selection, 'sound', s.id);
  const muted = isMuted(s);
  const take = isTakeSound(s);
  const Icon = take || kindOfSound(s) === 'voice' ? Mic : kindOfSound(s) === 'music' ? Music : Zap;
  const edge = (side: 'start' | 'end') => (
    <span data-role="button" data-edge={side} role="slider" tabIndex={0} aria-orientation="horizontal" aria-label={`${side === 'start' ? 'Start' : 'End'} of ${s.name}`} aria-valuemin={0} aria-valuemax={Math.round(editor.player.length * 100) / 100} aria-valuenow={Math.round((side === 'start' ? s.at : soundEnd(s)) * 100) / 100} aria-valuetext={timecode(side === 'start' ? s.at : soundEnd(s), true)}
      onPointerDown={(e) => start(e, { kind: side, id: s.id })}
      onKeyDown={(e) => arrows(e, (dt) => { const next = trimSound(doc, s.id, side, (side === 'start' ? s.at : soundEnd(s)) + dt, fileLength(s, editor)); if (next) store.commit(next, `Trimmed ${s.name}`); })}
      className={`${EDGE} ${side === 'start' ? 'left-0' : 'right-0'}`} />
  );
  const handle = (which: 'fadeIn' | 'fadeOut') => {
    const sec = (which === 'fadeIn' ? s.fadeIn : s.fadeOut) ?? 0;
    const left = which === 'fadeIn' ? Math.min(w - 6, 6 + sec * pps) : Math.max(6, w - 6 - sec * pps);
    return <span data-role="button" data-fade={which} role="slider" tabIndex={-1} aria-label={`${which === 'fadeIn' ? 'Fade in' : 'Fade out'} of ${s.name}`} aria-valuenow={sec} aria-valuetext={`${sec.toFixed(1)} s`} title={`${which === 'fadeIn' ? 'Fade in' : 'Fade out'}: ${sec.toFixed(1)} s (drag)`}
      onPointerDown={(e) => start(e, { kind: which, id: s.id })} className={HANDLE} style={{ left }} />;
  };
  return (
    <div data-role="button" data-testid="edit-sound-block" data-sound={s.id} role="button" tabIndex={0} aria-pressed={on} aria-label={`${s.name}, ${timecode(s.at)} to ${timecode(soundEnd(s))}${muted ? ', muted' : ''}. Arrow keys move it.`} title={s.name}
      onPointerDown={(e) => start(e, { kind: 'move', id: s.id })}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter') { e.preventDefault(); if (!pickWith(editor, { kind: 'sound', id: s.id }, e)) pickSound(editor, s.id, true); }
        arrows(e, (dt) => { const next = moveSound(doc, s.id, s.at + dt); if (next) store.commit(next, `Moved ${s.name}`); });
      }}
      className={`absolute flex cursor-grab touch-none select-none items-start overflow-hidden rounded-[6px] border-[1.5px] border-black active:cursor-grabbing ${FOCUS_IN} ${on ? 'bg-[#C7F000] shadow-[0_0_0_1.5px_#000]' : muted ? 'bg-[#EEF0F2]' : take ? 'bg-[#E8EEFB]' : s.kind === 'voice' ? 'bg-[#F1F8D0]' : 'bg-[#E4F5EC]'}`}
      style={{ left: x, width: w, top, height: SOUND_H }}>
      <Wave s={s} width={w} peaks={peaks} />
      <Fades s={s} pps={pps} width={w} />
      {!muted && <LevelLine editor={editor} ops={soundOps(s)} name={s.name} length={soundLength(s)} width={w} height={SOUND_H - 4} top={2} shown={on} />}
      {w > 30 && <span className={`relative z-[1] mt-[3px] flex min-w-0 items-center gap-1 px-1.5 text-[11px] font-medium leading-none ${muted ? 'text-[#6B6F76] line-through' : ''}`}><Icon size={11} aria-hidden className="ml-2 shrink-0" />{w > 64 && <span className="truncate">{s.name}</span>}</span>}
      {w > 18 && edge('start')}
      {w > 18 && edge('end')}
      {w > 36 && handle('fadeIn')}
      {w > 36 && handle('fadeOut')}
    </div>
  );
}

export function SoundRows({ editor, view, top, height, from, to }: { editor: Editor; view: TimelineView; /** Where the first sound lane starts, px. */ top: number; height: number; from: number; to: number }) {
  const drag = useSoundDrag(editor, view);
  const lib = useLibrary();
  const doc = editor.store.doc;
  const { lanes } = soundLanes(doc);
  // A detached clip sound has no file of its own to draw (its people's waves are in the rows above).
  const srcs = [...new Set(doc.sounds.filter((s) => !isTakeSound(s)).map((s) => s.src))].join('|');
  useEffect(() => { for (const src of srcs.split('|')) if (src) wantPeaks(src); }, [srcs, lib.sounds]);
  return (
    <>
      {doc.sounds.map((s) => {
        const lane = lanes.get(s.id);
        if (lane === undefined) return null;
        const x = PAD_X + s.at * view.pps;
        if (x + soundLength(s) * view.pps < from || x > to) return null;
        const p = lib.peaks[s.src];
        return <SoundBlock key={s.id} editor={editor} s={s} top={top + lane * (SOUND_H + ROW_GAP)} pps={view.pps} start={drag.start} peaks={typeof p === 'object' ? p : undefined} />;
      })}
      {drag.snapAt !== null && <div aria-hidden className="pointer-events-none absolute z-[5] w-px bg-[#FF3B1F]" style={{ left: PAD_X + drag.snapAt * view.pps, top: RULER_H, height: height - RULER_H }} />}
    </>
  );
}
