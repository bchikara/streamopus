'use client';

import { useCallback, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { clipLength, editedToSource, moveClip, setHold, sourceEdge, spans, spoken, sourceToEdited, totalLength, trimClip, type ClipEdge } from '@/lib/edit/doc';
import { isFreeze } from '@/lib/edit/clipTime';
import { snapTo } from '@/lib/edit/snap';
import { dropIndex } from '@/lib/edit/timeline';
import { itemsOf, marqueeBox, marqueeHits, type Box, type Item } from '@/lib/edit/selection';
import type { Editor } from '../editor';
import { pickItems, pickWith, setAnchor, wantsMulti, type Mods } from '../selection/ops';
import type { Ghost } from './geometry';
import type { TimelineView } from './useTimelineView';
import { endTrimDrag, startTrimDrag, trimDragTo, type TrimDrag } from '../trim/drags';
import { beginTrim, commitTrim, followEdge, liveTrim } from '../trim/session';

/**
 * Every pointer gesture on the timeline, decided by what was pressed
 * (`data-role` on the element):
 *   ruler / playhead  scrub
 *   handle            trim that edge of the clip (snaps; hold Cmd/Ctrl not to); on a freeze frame, how long it holds
 *   roll              the middle of a cut: roll it; Alt on a clip slips it, Alt on its grip slides it (trim/drags.ts)
 *   grip              drag the clip to another place in the order; a click selects it
 *   body              a click moves the playhead and selects the clip; a drag selects a range;
 *                     Shift-click picks a run of clips, Cmd/Ctrl-click adds or removes one
 *   empty space       a click clears the selection; a drag draws a marquee that picks every clip,
 *                     layer, sound and marker it touches (Final Cut, Premiere; Shift adds to what is picked)
 * Trims and range drags snap to the playhead, markers, chapters and clip
 * edges within a few pixels (CapCut and Premiere do the same).
 */

const SNAP_PX = 8;
const SLOP_PX = 4;
const EDGE_PX = 28;

export interface Moving { id: string; dx: number; index: number }
type Drag =
  | { kind: 'scrub' }
  /** `edge`: the SOURCE edge that moves, `side`: the edge dragged on the timeline, `k`: source seconds per edited second that way (lib/edit/doc.ts sourceEdge). */
  | { kind: 'trim'; id: string; edge: ClipEdge; side: ClipEdge; k: number; x0: number; orig: number; length: number; points: number[] }
  | { kind: 'hold'; id: string; side: ClipEdge; x0: number; orig: number }
  | { kind: 'move'; id: string; x0: number; started: boolean; index: number }
  | { kind: 'range'; id: string | null; x0: number; t0: number; started: boolean; points: number[] }
  | { kind: 'marquee'; x0: number; y0: number; t0: number; started: boolean; track: HTMLElement; base: Item[] }
  | { kind: 'picked' }
  | { kind: 'trimmer'; drag: TrimDrag };

interface Live { editor: Editor; view: TimelineView }
interface Shown { setGhost: (g: Ghost | null) => void; setMoving: (m: Moving | null) => void; setSnapAt: (s: number | null) => void; setMarquee: (b: Box | null) => void }

/** Everything drawn on the timeline that a marquee can pick, with its box on screen. */
function boxesIn(track: HTMLElement): Array<Item & Box> {
  const out: Array<Item & Box> = [];
  const add = (sel: string, kind: Item['kind'], attr: string) => track.querySelectorAll<HTMLElement>(sel).forEach((el) => {
    const id = el.dataset[attr];
    const r = el.getBoundingClientRect();
    if (id) out.push({ kind, id, x: r.left, y: r.top, w: r.width, h: r.height });
  });
  add('[data-role="body"][data-clip]', 'clip', 'clip');
  add('[data-overlay][data-testid="edit-overlay-block"]', 'overlay', 'overlay');
  add('[data-sound][data-testid="edit-sound-block"]', 'sound', 'sound');
  add('[data-marker]', 'marker', 'marker');
  return out;
}

function marqueeTo(live: Live, d: Extract<Drag, { kind: 'marquee' }>, e: PointerEvent, shown: Shown): void {
  const box = marqueeBox(d.x0, d.y0, e.clientX, e.clientY);
  const at = d.track.getBoundingClientRect();
  shown.setMarquee({ x: box.x - at.left, y: box.y - at.top, w: box.w, h: box.h });
  pickItems(live.editor, [...d.base, ...marqueeHits(boxesIn(d.track), box)]);
}

/** What a press starts, from what was pressed. */
function begin(live: Live, e: { clientX: number; clientY: number; currentTarget: EventTarget; altKey?: boolean } & Mods, role: string, id: string | null, edge: ClipEdge | null): Drag {
  const { clientX } = e;
  const { store, player, source, pins } = live.editor;
  const doc = store.base();
  const t = live.view.timeAt(clientX);
  if (role === 'ruler' || role === 'playhead') { player.seek(t); return { kind: 'scrub' }; }
  const trimmer = startTrimDrag(live.editor, role, id, e.altKey === true, clientX);
  if (trimmer) return { kind: 'trimmer', drag: trimmer };
  if (role === 'roll') return { kind: 'picked' };
  const clip = doc.clips.find((c) => c.id === id);
  if (role === 'handle' && clip && edge && isFreeze(clip)) return { kind: 'hold', id: clip.id, side: edge, x0: clientX, orig: clipLength(clip) };
  if (role === 'handle' && clip && edge) {
    const others = doc.clips.filter((c) => c.id !== clip.id).flatMap((c) => [c.start, c.end]);
    const src = sourceEdge(clip, edge);
    beginTrim(live.editor, { kind: 'ripple', id: clip.id, side: edge }, 'edge');
    return { kind: 'trim', id: clip.id, edge: src.edge, side: edge, k: src.k, x0: clientX, orig: clip[src.edge], length: clipLength(clip), points: [editedToSource(doc, player.time), ...pins.map((p) => p.at), ...others, 0, source.duration] };
  }
  if ((role === 'body' || role === 'grip') && clip && wantsMulti(e)) { pickWith(live.editor, { kind: 'clip', id: clip.id }, e); return { kind: 'picked' }; }
  if (role === 'grip' && clip) return { kind: 'move', id: clip.id, x0: clientX, started: false, index: doc.clips.indexOf(clip) };
  if (!clip && role === 'empty') return { kind: 'marquee', x0: clientX, y0: e.clientY, t0: t, started: false, track: e.currentTarget as HTMLElement, base: e.shiftKey ? itemsOf(live.editor.selection) : [] };
  const kept = pins.map((p) => sourceToEdited(doc, p.at)).filter((v): v is number => v !== null);
  return { kind: 'range', id: clip?.id ?? null, x0: clientX, t0: t, started: false, points: [player.time, ...kept, ...spans(doc).flatMap((s) => [s.from, s.to])] };
}

function trimTo(live: Live, d: Extract<Drag, { kind: 'trim' }>, e: PointerEvent, shown: Shown): void {
  const { store, source } = live.editor;
  if (!liveTrim()) return; // given back with Escape
  const raw = d.orig + (d.k * (e.clientX - d.x0)) / live.view.pps;
  const snapped = e.metaKey || e.ctrlKey ? { value: raw, to: null } : snapTo(raw, d.points, SNAP_PX / live.view.pps);
  const next = trimClip(store.base(), d.id, d.edge, snapped.value, source.duration);
  if (next) store.preview(next); else if (Math.abs(snapped.value - d.orig) < 0.001) store.cancel();
  const now = (next ?? store.current()).clips.find((c) => c.id === d.id);
  shown.setSnapAt(snapped.to !== null && now && Math.abs(now[d.edge] - snapped.to) < 0.001 ? snapped.to : null);
  shown.setGhost(d.side === 'start' && now ? { id: d.id, sec: d.length - clipLength(now) } : null);
  if (now) followEdge(d.side === 'start' ? d.length - clipLength(now) : clipLength(now) - d.length);
}

/** A freeze frame's edge: dragging it changes how long the picture holds. */
function holdTo(live: Live, d: Extract<Drag, { kind: 'hold' }>, e: PointerEvent, shown: Shown): void {
  const { store } = live.editor;
  const dx = (e.clientX - d.x0) / live.view.pps;
  const next = setHold(store.base(), d.id, d.orig + (d.side === 'end' ? dx : -dx));
  if (next) store.preview(next); else store.cancel();
  const now = (next ?? store.current()).clips.find((c) => c.id === d.id);
  shown.setGhost(d.side === 'start' && now ? { id: d.id, sec: d.orig - clipLength(now) } : null);
}

function onMove(live: Live, d: Drag, e: PointerEvent, shown: Shown): void {
  const { store, player, select } = live.editor;
  const el = live.view.scroller.current;
  if (el) { // near an edge of the view, a drag pulls the timeline along
    const box = el.getBoundingClientRect();
    if (e.clientX > box.right - EDGE_PX) el.scrollLeft += 14; else if (e.clientX < box.left + EDGE_PX) el.scrollLeft -= 14;
  }
  if (d.kind === 'scrub') { player.seek(live.view.timeAt(e.clientX)); return; }
  if (d.kind === 'picked') return;
  if (d.kind === 'trimmer') { trimDragTo(live.editor, d.drag, e.clientX, live.view.pps, e.metaKey || e.ctrlKey); return; }
  if (d.kind === 'trim') { trimTo(live, d, e, shown); return; }
  if (d.kind === 'hold') { holdTo(live, d, e, shown); return; }
  if (!d.started && Math.abs(e.clientX - d.x0) < SLOP_PX) return;
  d.started = true;
  if (d.kind === 'marquee') { marqueeTo(live, d, e, shown); return; }
  if (d.kind === 'move') {
    d.index = dropIndex(spans(store.base()), d.id, live.view.timeAt(e.clientX));
    shown.setMoving({ id: d.id, dx: e.clientX - d.x0, index: d.index });
    return;
  }
  const raw = live.view.timeAt(e.clientX);
  const to = e.metaKey || e.ctrlKey ? raw : snapTo(raw, d.points, SNAP_PX / live.view.pps).value;
  select({ kind: 'range', from: Math.min(d.t0, to), to: Math.max(d.t0, to) });
}

function onEnd(live: Live, d: Drag): void {
  const { store, player, select } = live.editor;
  if (d.kind === 'scrub' || d.kind === 'picked') return;
  if (d.kind === 'trimmer') { endTrimDrag(live.editor); return; }
  if (d.kind === 'marquee') {
    if (!d.started) { player.seek(d.t0); select(null); }
    return;
  }
  if (d.kind === 'hold') {
    const now = store.current().clips.find((c) => c.id === d.id);
    store.settle(`Freeze frame ${spoken(now ? clipLength(now) : d.orig)}`);
  } else if (d.kind === 'trim') {
    if (!liveTrim()) return;
    commitTrim(live.editor);
    const change = totalLength(store.current()) - totalLength(store.base());
    store.settle(change < 0 ? `Trimmed ${spoken(-change)}` : `Extended ${spoken(change)}`);
  } else if (d.kind === 'move') {
    const next = d.started ? moveClip(store.base(), d.id, d.index) : null;
    if (next) store.commit(next, 'Moved a clip');
    select({ kind: 'clip', id: d.id });
    setAnchor({ kind: 'clip', id: d.id });
  } else if (!d.started) {
    player.seek(d.t0);
    select(d.id ? { kind: 'clip', id: d.id } : null);
    setAnchor(d.id ? { kind: 'clip', id: d.id } : null);
  }
}

export function useTimelineDrag(editor: Editor, view: TimelineView) {
  const [ghost, setGhost] = useState<Ghost | null>(null);
  const [moving, setMoving] = useState<Moving | null>(null);
  const [snapAt, setSnapAt] = useState<number | null>(null);
  const [marquee, setMarquee] = useState<Box | null>(null);
  const drag = useRef<Drag | null>(null);
  const live = useRef<Live>({ editor, view });
  live.current = { editor, view };

  const move = useCallback((e: PointerEvent) => { if (drag.current) onMove(live.current, drag.current, e, { setGhost, setMoving, setSnapAt, setMarquee }); }, []);
  const end = useCallback(() => {
    const d = drag.current;
    drag.current = null;
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    setGhost(null); setMoving(null); setSnapAt(null); setMarquee(null);
    if (d) onEnd(live.current, d);
  }, [move]);

  const onPointerDown = useCallback((e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    const hit = (e.target as HTMLElement).closest<HTMLElement>('[data-role]');
    const role = hit?.dataset.role ?? 'empty';
    if (role === 'button') return;
    // A click anywhere on the timeline keeps what the precision trimmer did (Final Cut closes its precision editor so).
    if (liveTrim()?.via === 'keys') commitTrim(live.current.editor);
    drag.current = begin(live.current, e, role, hit?.dataset.clip ?? hit?.closest<HTMLElement>('[data-clip]')?.dataset.clip ?? null, (hit?.dataset.edge as ClipEdge | undefined) ?? null);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  }, [move, end]);

  return { onPointerDown, ghost, moving, /** SOURCE time an edge is snapped to right now. */ snapAt, /** The marquee being drawn, in pixels of the track. */ marquee };
}
