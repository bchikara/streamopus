import type { EditSource, SourcePerson } from '../editSource';
import type { EditDoc, EditLayout } from '../../utils/editSchema';
import { CANVAS, seatRects, type Seat, type SeatRect } from './peopleLayout';

/**
 * The first half of the export planner: an EditDoc and the take it edits
 * become a frame-exact timeline. Pure, no I/O (checked by
 * __checks__/export-plan.check.ts).
 *
 * Everything is counted in whole frames at 30 fps, and sound in whole samples
 * at 48 kHz (1600 samples per frame). A part of the edit starts on the frame
 * nearest to where it starts in edited time, measured from the start of the
 * edit and never from the part before it, so rounding cannot add up: the last
 * cut of a three-hour edit is within half a frame of where the editor shows
 * it, and picture and sound of every part cover exactly the same span.
 */

export const FPS = 30;
export const SAMPLE_RATE = 48000;
export const SAMPLES_PER_FRAME = SAMPLE_RATE / FPS;
/** Two clips this close in the take play straight through (the preview's rule, frontend/lib/edit/playback.ts). */
const JOIN_SEC = 0.002;
const EPS = 0.0005;

export type Resolution = '720p' | '1080p' | '4k';
export const RESOLUTION_SCALE: Record<Resolution, number> = { '720p': 2 / 3, '1080p': 1, '4k': 2 };

export interface Canvas { w: number; h: number }
/** One person (or their shared screen) on the canvas, in pixels. `trackId` is missing for someone with no picture. Tiles are listed in drawing order. */
export interface Tile { seatId: string; personId: string; kind: Seat['kind']; trackId?: string; x: number; y: number; w: number; h: number }
/** A stretch of the edit that plays one stretch of the take under one layout. */
export interface Segment { startFrame: number; frames: number; srcStart: number; tiles: Tile[] }
/** A stretch of the take's sound and where it lands in the edit. */
export interface AudioCut { startFrame: number; frames: number; srcStart: number }
/** Someone who is heard, the file their sound is in, and how loud. */
export interface Voice { personId: string; name: string; trackId: string; gain: number }
export interface PlanSeat extends Seat { trackId?: string }
export interface TimelinePlan {
  canvas: Canvas;
  totalFrames: number;
  durationSec: number;
  segments: Segment[];
  cuts: AudioCut[];
  voices: Voice[];
  /** What the document asks for that this renderer leaves out. */
  skipped: string[];
}

const even = (n: number, min = 0) => Math.max(min, Math.round(n / 2) * 2);

export function canvasFor(format: EditDoc['format'], resolution: Resolution): Canvas {
  const base = CANVAS[format];
  const k = RESOLUTION_SCALE[resolution];
  return { w: even(base.w * k), h: even(base.h * k) };
}

/** 4K is offered when someone on the canvas was recorded at 1440p or more. */
export function allows4k(source: Pick<EditSource, 'people'>): boolean {
  return source.people.some((p) => [p.video, p.screen].some((m) => Math.min(m?.width ?? 0, m?.height ?? 0) >= 1440));
}

const hidden = (doc: EditDoc, id: string) => doc.people[id]?.hidden === true;

/** Who is on the canvas, in the preview's order: every person not hidden as their camera (or a plain tile when they have no picture), then any screen they shared. */
export function seatsOf(source: Pick<EditSource, 'people'>, doc: EditDoc): PlanSeat[] {
  const out: PlanSeat[] = [];
  for (const p of source.people) {
    if (hidden(doc, p.id)) continue;
    if (p.video) out.push({ id: `${p.id}:camera`, personId: p.id, kind: 'camera', trackId: p.video.trackId });
    else if (p.audio) out.push({ id: `${p.id}:voice`, personId: p.id, kind: 'voice' });
    if (p.screen) out.push({ id: `${p.id}:screen`, personId: p.id, kind: 'screen', trackId: p.screen.trackId });
  }
  return out;
}

/** The file a person's sound is read from: their own sound file, else the sound inside their picture file. */
export function soundTrackOf(p: SourcePerson): string | undefined {
  return p.audio?.trackId ?? (p.video?.hasAudio ? p.video.trackId : undefined);
}

/** Everyone who is heard. A muted person, or one turned down to nothing, is left out. */
export function voicesOf(source: Pick<EditSource, 'people'>, doc: EditDoc): Voice[] {
  const out: Voice[] = [];
  for (const p of source.people) {
    const mix = doc.people[p.id] ?? {};
    const gain = mix.muted ? 0 : Math.min(2, Math.max(0, typeof mix.volume === 'number' ? mix.volume : 1));
    const trackId = soundTrackOf(p);
    if (trackId && gain > 0) out.push({ personId: p.id, name: p.name, trackId, gain });
  }
  return out;
}

/** The layout showing at a source time: the last entry at or before it (the preview's rule). */
export function layoutAt(doc: EditDoc, source: number): EditLayout {
  let current: EditLayout | undefined;
  for (const l of doc.layouts) if (l.at <= source + EPS && (!current || l.at >= current.at)) current = l;
  return current ?? doc.layouts[0] ?? { id: 'default', at: 0, kind: 'grid' };
}

/** Clips that follow each other in the take with nothing removed are one run. */
function runsOf(doc: EditDoc): Array<{ start: number; end: number }> {
  const runs: Array<{ start: number; end: number }> = [];
  for (const c of doc.clips) {
    const last = runs[runs.length - 1];
    if (last && Math.abs(last.end - c.start) <= JOIN_SEC) last.end = c.end;
    else runs.push({ start: c.start, end: c.end });
  }
  return runs;
}

/** Each run on the frame grid. A run too short to own a frame is dropped. */
export function frameCuts(doc: EditDoc): AudioCut[] {
  const cuts: AudioCut[] = [];
  let edited = 0;
  for (const run of runsOf(doc)) {
    const startFrame = Math.round(edited * FPS);
    edited += run.end - run.start;
    const frames = Math.round(edited * FPS) - startFrame;
    if (frames > 0) cuts.push({ startFrame, frames, srcStart: run.start });
  }
  return cuts;
}

function tilesFor(seats: PlanSeat[], layout: EditLayout, format: EditDoc['format'], canvas: Canvas): Tile[] {
  const rects: SeatRect[] = seatRects(seats, { kind: layout.kind, focus: layout.focus }, format);
  const tiles: Array<Tile & { z: number }> = [];
  seats.forEach((seat, i) => {
    const r = rects[i];
    if (!r || r.w <= 0 || r.h <= 0) return;
    const x = even((r.x / 100) * canvas.w);
    const y = even((r.y / 100) * canvas.h);
    const w = Math.min(even((r.w / 100) * canvas.w, 2), canvas.w - x);
    const h = Math.min(even((r.h / 100) * canvas.h, 2), canvas.h - y);
    tiles.push({ seatId: seat.id, personId: seat.personId, kind: seat.kind, ...(seat.trackId ? { trackId: seat.trackId } : {}), x, y, w, h, z: r.z ?? 0 });
  });
  // Drawn in this order: a picture-in-picture inset comes after (so over) the large picture. The sort is stable.
  return tiles.sort((a, b) => a.z - b.z).map(({ z: _z, ...tile }) => tile);
}

/** A run split wherever the layout changes inside it. */
function segmentsOfCut(doc: EditDoc, cut: AudioCut, seats: PlanSeat[], canvas: Canvas): Segment[] {
  const srcEnd = cut.srcStart + cut.frames / FPS;
  const marks = new Map<number, EditLayout>([[0, layoutAt(doc, cut.srcStart)]]);
  for (const l of doc.layouts) {
    if (l.at <= cut.srcStart + EPS || l.at >= srcEnd - EPS) continue;
    const at = Math.min(cut.frames - 1, Math.max(1, Math.round((l.at - cut.srcStart) * FPS)));
    marks.set(at, layoutAt(doc, l.at));
  }
  const starts = [...marks.keys()].sort((a, b) => a - b);
  return starts.map((at, i) => ({
    startFrame: cut.startFrame + at,
    frames: (starts[i + 1] ?? cut.frames) - at,
    srcStart: cut.srcStart + at / FPS,
    tiles: tilesFor(seats, marks.get(at) as EditLayout, doc.format, canvas),
  }));
}

/** Neighbours that show the same tiles and continue in the take are one segment. */
function merged(segments: Segment[]): Segment[] {
  const out: Segment[] = [];
  for (const s of segments) {
    const last = out[out.length - 1];
    const flows = last && Math.abs(last.srcStart + last.frames / FPS - s.srcStart) <= JOIN_SEC;
    if (last && flows && JSON.stringify(last.tiles) === JSON.stringify(s.tiles)) last.frames += s.frames;
    else out.push({ ...s });
  }
  return out;
}

export function skippedOf(doc: EditDoc): string[] {
  const skipped: string[] = [];
  // Overlays and captions are drawn (renderOverlays.ts); what of them could not be is added by the video job.
  if (doc.audio.enhance) skipped.push('enhance');
  return skipped;
}

export function planTimeline(doc: EditDoc, source: Pick<EditSource, 'people'>, resolution: Resolution = '1080p'): TimelinePlan {
  const canvas = canvasFor(doc.format, resolution);
  const seats = seatsOf(source, doc);
  const cuts = frameCuts(doc);
  const totalFrames = cuts.reduce((sum, c) => sum + c.frames, 0);
  const segments = merged(cuts.flatMap((cut) => segmentsOfCut(doc, cut, seats, canvas)));
  return { canvas, totalFrames, durationSec: totalFrames / FPS, segments, cuts, voices: voicesOf(source, doc), skipped: skippedOf(doc) };
}

/**
 * One person's own picture with the edit's cuts and nothing else (the
 * "separate tracks" export): their file fills a canvas of its own shape.
 */
export function planSolo(doc: EditDoc, trackId: string, size: { width?: number; height?: number }, personId: string): Pick<TimelinePlan, 'canvas' | 'totalFrames' | 'segments'> {
  const sw = size.width && size.width > 0 ? size.width : 1280;
  const sh = size.height && size.height > 0 ? size.height : 720;
  const k = Math.min(1, 1920 / Math.max(sw, sh));
  const canvas = { w: even(sw * k, 2), h: even(sh * k, 2) };
  const tile: Tile = { seatId: `${personId}:solo`, personId, kind: 'camera', trackId, x: 0, y: 0, w: canvas.w, h: canvas.h };
  const cuts = frameCuts(doc);
  return {
    canvas,
    totalFrames: cuts.reduce((sum, c) => sum + c.frames, 0),
    segments: cuts.map((c) => ({ startFrame: c.startFrame, frames: c.frames, srcStart: c.srcStart, tiles: [tile] })),
  };
}
