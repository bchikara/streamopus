import type { BackgroundFiles } from './backgroundFilter';
import type { EditSource, SourcePerson } from '../editSource';
import type { EditClip, EditDoc, EditLayout } from '../../utils/editSchema';
import type { StillTile } from './stillGraph';
import { CANVAS, seatRects, type Seat, type SeatRect } from './peopleLayout';
import { pictureFor, splitForPunches } from './planPicture';
import type { EditZoom, Picture } from '../../utils/picture';
import type { OverlayKey } from '../../utils/keyframes';
import { tileKeysActive } from '../../utils/tileKeys';
import { audioJoins, framedTransitions, withTransitions, type AudioJoin, type TransitionPiece } from './planTransitions';
import { editedLength, isFreeze, sameRun, type ClipTiming } from '../../utils/clipTime';
import { isPlain, sameTiming, srcAtFrame, timingKeys, timingOfClip, type Timing } from './timing';
import { shotAt, sortedAngles, type EditAngle } from '../../utils/angles';
import { camOffsetOf } from '../../utils/camOffsets';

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
 *
 * A clip played at another speed, reversed or frozen (utils/clipTime.ts) is its own run and carries its
 * timing (timing.ts) through cuts, segments and chunks: its frames show `srcStart` moved on by the
 * clip's rate per frame, and the renderers read and time its footage and sound to match.
 */

export const FPS = 30;
export const SAMPLE_RATE = 48000;
export const SAMPLES_PER_FRAME = SAMPLE_RATE / FPS;
/**
 * The frame rates an export can be made at. The grid above is 30 fps by default; every planner function takes the
 * rate as its last argument (default FPS), so a 24, 25 or 60 fps export is the same plan on another grid. Each rate
 * divides 48000, so a frame is always a whole number of samples. 10, 15 and 20 are for GIFs.
 */
export const EXPORT_RATES = [10, 15, 20, 24, 25, 30, 50, 60] as const;
export const samplesPerFrame = (fps: number = FPS): number => SAMPLE_RATE / fps;
/** Two clips this close in the take play straight through (the preview's rule, frontend/lib/edit/playback.ts). */
const JOIN_SEC = 0.002;
const EPS = 0.0005;

export type Resolution = '720p' | '1080p' | '4k';
export const RESOLUTION_SCALE: Record<Resolution, number> = { '720p': 2 / 3, '1080p': 1, '4k': 2 };

export interface Canvas { w: number; h: number }
/** One person (or their shared screen) on the canvas, in pixels. `trackId` is missing for someone with no picture. Tiles are listed in drawing order. */
export interface Tile {
  seatId: string; personId: string; kind: Seat['kind']; trackId?: string; x: number; y: number; w: number; h: number;
  /** Colour and framing (planPicture.ts); `punch`: the punch-in on this tile. Absent when untouched. */ picture?: Picture; punch?: EditZoom;
  /** Keyframes on the tile (utils/tileKeys.ts, drawn by tileMotion.ts); absent when there are none. */ keys?: OverlayKey[];
  /** An image clip's picture (stillGraph.ts): drawn from `trackId` with its framing of each frame. */ image?: StillTile;
  /** A removed background's files (backgroundMasks.ts), set just before the chunk is drawn. */ bgFiles?: BackgroundFiles;
  /** A camera moved by Sync by sound or a nudge (utils/camOffsets.ts): its file is read this many seconds earlier. */ shift?: number;
}
/**
 * A stretch of the edit that plays one stretch of one source under one layout. `srcStart` is on the
 * source axis (utils/editSchema.ts SOURCE_STRIDE); `offset` is where that source starts on it, so the
 * source's own files are read from `srcStart - offset`.
 */
export interface Segment extends Timing {
  startFrame: number; frames: number; srcStart: number; /** 0 when not set. */ offset?: number; tiles: Tile[];
  /** A transition between two clips (planTransitions.ts): drawn from its two sides; `tiles` then lists both sides' tiles. */
  transition?: TransitionPiece;
}
/** A stretch of one source's sound and where it lands in the edit. `source` is the source's key (planSources). */
export interface AudioCut extends Timing {
  startFrame: number; frames: number; srcStart: number; offset: number; source: string;
  /** A clip of a picture: where it starts and how long it is (EDITED seconds) and how it frames the picture. */ image?: Pick<StillTile, 'from' | 'len' | 'look'>;
  /** A gap left by a lifted clip (utils/editSchema.ts EditClip.gap): held still and silent, and nothing is drawn. */ gap?: boolean;
}
/** Someone who is heard, the file their sound is in, and how loud. `source`: whose people they are (a person can be in several sources). */
export interface Voice { personId: string; name: string; trackId: string; gain: number; source: string }
/**
 * A take or added file the edit plays from, where it sits on the source axis. The edit's own take is
 * the first, at 0; added ones follow in the order of `doc.sources`.
 */
export interface PlanSource {
  key: string; at: number; title: string; people: SourcePerson[]; /** The take's length, seconds (the edit's own take; added ones are in doc.sources). */ dur?: number;
  /** A picture (services/stillRecording.ts): its image file and size. */ still?: { trackId: string; width: number; height: number };
}
export interface PlanSeat extends Seat { trackId?: string; picture?: Picture; keys?: OverlayKey[] }
export interface TimelinePlan {
  canvas: Canvas;
  totalFrames: number;
  durationSec: number;
  segments: Segment[];
  cuts: AudioCut[];
  voices: Voice[];
  /** What the document asks for that this renderer leaves out. */
  skipped: string[];
  /** Each transition's sound crossfade (planTransitions.ts). */
  joins: AudioJoin[];
  /** The frame rate the plan is counted in; absent for 30 (FPS). */
  fps?: number;
}

const even = (n: number, min = 0) => Math.max(min, Math.round(n / 2) * 2);

export function canvasFor(format: EditDoc['format'], resolution: Resolution): Canvas {
  const base = CANVAS[format];
  const k = RESOLUTION_SCALE[resolution];
  return { w: even(base.w * k), h: even(base.h * k) };
}

const MAIN = 'main';

/** The edit's own take and its added sources, ready for the planner. */
export function planSources(main: Pick<EditSource, 'people'> & Partial<Pick<EditSource, 'recordingId' | 'title' | 'duration'>>, added: ReadonlyArray<Pick<EditSource, 'people' | 'recordingId' | 'title'> & Partial<Pick<EditSource, 'still'>> & { at: number }> = []): PlanSource[] {
  return [
    { key: main.recordingId ?? MAIN, at: 0, title: main.title ?? '', people: main.people, ...(main.duration ? { dur: main.duration } : {}) },
    ...added.map((a) => ({ key: a.recordingId, at: a.at, title: a.title, people: a.people, ...(a.still ? { still: { trackId: a.still.trackId, width: a.still.width, height: a.still.height } } : {}) })),
  ];
}

type SourcesIn = Pick<EditSource, 'people'> | ReadonlyArray<PlanSource>;
const asSources = (x: SourcesIn): PlanSource[] => (Array.isArray(x) ? [...(x as PlanSource[])] : planSources(x as Pick<EditSource, 'people'>));

/** The source a moment of the source axis belongs to: the last one starting at or before it. */
export function sourceAt(sources: ReadonlyArray<PlanSource>, t: number): PlanSource {
  let hit = sources[0];
  for (const s of sources) if (s.at <= t + EPS && s.at >= hit.at) hit = s;
  return hit;
}

const hidden = (doc: EditDoc, id: string) => doc.people[id]?.hidden === true;

/** Who is on the canvas, in the preview's order: every person not hidden as their camera (or a plain tile when they have no picture), then any screen they shared. */
export function seatsOf(source: Pick<EditSource, 'people'>, doc: EditDoc, /** An added source's id (its own picture settings), null for the take. */ src: string | null = null): PlanSeat[] {
  const out: PlanSeat[] = [];
  const pic = (id: string, kind: 'camera' | 'screen') => {
    const p = pictureFor(doc, id, kind, src);
    const keys = doc.people[id]?.tileKeys?.[kind];
    return { ...(p ? { picture: p } : {}), ...(tileKeysActive(keys) ? { keys } : {}) };
  };
  for (const p of source.people) {
    if (hidden(doc, p.id)) continue;
    if (p.video) out.push({ id: `${p.id}:camera`, personId: p.id, kind: 'camera', trackId: p.video.trackId, ...pic(p.id, 'camera') });
    else if (p.audio) out.push({ id: `${p.id}:voice`, personId: p.id, kind: 'voice' });
    if (p.screen) out.push({ id: `${p.id}:screen`, personId: p.id, kind: 'screen', trackId: p.screen.trackId, ...pic(p.id, 'screen') });
  }
  return out;
}

/** The file a person's sound is read from: their own sound file, else the sound inside their picture file. */
export function soundTrackOf(p: SourcePerson): string | undefined {
  return p.audio?.trackId ?? (p.video?.hasAudio ? p.video.trackId : undefined);
}

/** Everyone who is heard, in every source. A muted person, or one turned down to nothing, is left out (people are set by person, in every source they are in). */
export function voicesOf(sources: SourcesIn, doc: EditDoc): Voice[] {
  const out: Voice[] = [];
  for (const src of asSources(sources)) {
    for (const p of src.people) {
      const mix = doc.people[p.id] ?? {};
      const gain = mix.muted ? 0 : Math.min(2, Math.max(0, typeof mix.volume === 'number' ? mix.volume : 1));
      const trackId = soundTrackOf(p);
      if (trackId && gain > 0) out.push({ personId: p.id, name: p.name, trackId, gain, source: src.key });
    }
  }
  return out;
}

/** The layout showing at a source time: the last entry at or before it (the preview's rule). */
export function layoutAt(doc: EditDoc, source: number): EditLayout {
  let current: EditLayout | undefined;
  for (const l of doc.layouts) if (l.at <= source + EPS && (!current || l.at >= current.at)) current = l;
  return current ?? doc.layouts[0] ?? { id: 'default', at: 0, kind: 'grid' };
}

interface Run { start: number; end: number; clip: ClipTiming }

/**
 * Clips that follow each other in the take with nothing removed, at the same speed, are one run (two sources
 * never touch: they sit far apart on the source axis). A reversed clip or a freeze frame is always a run of its own.
 */
function runsOf(doc: EditDoc): Run[] {
  const runs: Run[] = [];
  let prev: ClipTiming | null = null;
  for (const c of doc.clips) {
    const last = runs[runs.length - 1];
    if (last && prev && Math.abs(last.end - c.start) <= JOIN_SEC && sameRun(prev, c)) last.end = c.end;
    else runs.push({ start: c.start, end: c.end, clip: c });
    prev = c;
  }
  return runs;
}

/** Each run on the frame grid, with the source it plays and how. A run too short to own a frame is dropped. */
export function frameCuts(doc: EditDoc, sources: SourcesIn = { people: [] }, fps: number = FPS): AudioCut[] {
  const all = asSources(sources);
  const cuts: AudioCut[] = [];
  let edited = 0;
  for (const run of runsOf(doc)) {
    const startFrame = Math.round(edited * fps);
    const timing = timingOfClip(run.clip);
    edited += isFreeze(run.clip) ? editedLength(run.clip) : (run.end - run.start) / (timing.speed ?? 1);
    const frames = Math.round(edited * fps) - startFrame;
    const src = sourceAt(all, run.start);
    const len = isFreeze(run.clip) ? editedLength(run.clip) : (run.end - run.start) / (timing.speed ?? 1);
    // A picture's clip carries its own place and look (a freeze frame is always a run of its own).
    const gap = isFreeze(run.clip) && (run.clip as EditClip).gap === true ? { gap: true } : {};
    const image = src.still && !('gap' in gap) ? { image: { from: edited - len, len, ...((run.clip as EditClip).image ? { look: (run.clip as EditClip).image } : {}) } } : {};
    if (frames > 0) cuts.push({ startFrame, frames, srcStart: timing.reverse ? run.end : run.start, offset: src.at, source: src.key, ...timing, ...image, ...gap });
  }
  return cuts;
}

/** The cuts that play one source, for reading that source's sound. */
export const cutsOfSource = (cuts: AudioCut[], key: string): AudioCut[] => cuts.filter((c) => c.source === key);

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
    tiles.push({ seatId: seat.id, personId: seat.personId, kind: seat.kind, ...(seat.trackId ? { trackId: seat.trackId } : {}), x, y, w, h, ...(seat.picture ? { picture: seat.picture } : {}), ...(seat.keys ? { keys: seat.keys } : {}), z: r.z ?? 0 });
  });
  // Drawn in this order: a picture-in-picture inset comes after (so over) the large picture. The sort is stable.
  return tiles.sort((a, b) => a.z - b.z).map(({ z: _z, ...tile }) => tile);
}

/** Each camera of a source's people shown (main camera and other angles) to its person, for multicam switches (utils/angles.ts). */
export function cameraOwners(source: Pick<EditSource, 'people'>, doc: EditDoc): Map<string, string> {
  const out = new Map<string, string>();
  for (const p of source.people) {
    if (hidden(doc, p.id) || !p.video) continue;
    out.set(p.video.trackId, p.id);
    for (const a of p.angles ?? []) out.set(a.trackId, p.id);
  }
  return out;
}

/** What the picture is at a moment: the layout shown and each person's camera. */
interface View { layout: EditLayout; cams: Map<string, string> }
function viewAt(doc: EditDoc, angles: EditAngle[], owners: ReadonlyMap<string, string>, source: number): View {
  const shot = shotAt(angles, owners, source);
  const base = layoutAt(doc, source);
  return { layout: shot.solo ? { id: base.id, at: base.at, kind: 'solo', focus: shot.solo } : base, cams: shot.cams };
}

/** The frames of a run where the layout or the camera changes, with the SOURCE moment whose view holds from there. */
function viewMarks(doc: EditDoc, cut: AudioCut, fps: number = FPS): Map<number, number> {
  const marks = new Map<number, number>([[0, cut.srcStart]]);
  const changes = [...doc.layouts.map((l) => l.at), ...(doc.angles ?? []).map((a) => a.at)];
  if (isPlain(cut)) {
    const srcEnd = cut.srcStart + cut.frames / fps;
    for (const t of changes) {
      if (t <= cut.srcStart + EPS || t >= srcEnd - EPS) continue;
      const at = Math.min(cut.frames - 1, Math.max(1, Math.round((t - cut.srcStart) * fps)));
      marks.set(at, t);
    }
    return marks;
  }
  // Another speed or backwards: each change lands on the frame that reaches it; a freeze frame never changes.
  const end = srcAtFrame(cut, cut.frames, fps);
  const lo = Math.min(cut.srcStart, end);
  const hi = Math.max(cut.srcStart, end);
  const per = Math.abs(cut.speed ?? 1);
  for (const t of cut.still ? [] : changes) {
    if (t <= lo + EPS || t >= hi - EPS) continue;
    const at = Math.min(cut.frames - 1, Math.max(1, Math.round((Math.abs(t - cut.srcStart) / per) * fps)));
    marks.set(at, cut.reverse ? t - 2 * EPS : t);
  }
  return marks;
}

/** The seats with each person's camera of the moment (their main camera unless a switch chose another). */
const onCams = (seats: PlanSeat[], cams: ReadonlyMap<string, string>): PlanSeat[] => (cams.size === 0 ? seats : seats.map((s) => {
  const cam = s.kind === 'camera' ? cams.get(s.personId) : undefined;
  return cam && cam !== s.trackId ? { ...s, trackId: cam } : s;
}));

/** Each camera tile with its sync offset (utils/camOffsets.ts); a shared screen never moves. */
export function shifted(tiles: Tile[], doc: Pick<EditDoc, 'camOffsets'>): Tile[] {
  if (!doc.camOffsets) return tiles;
  return tiles.map((t) => {
    const shift = t.kind === 'camera' ? camOffsetOf(doc, t.trackId) : 0;
    return shift ? { ...t, shift } : t;
  });
}

/** A run split wherever the layout or the camera changes inside it. */
function segmentsOfCut(doc: EditDoc, cut: AudioCut, seats: PlanSeat[], canvas: Canvas, fps: number, owners: ReadonlyMap<string, string> = new Map()): Segment[] {
  const marks = viewMarks(doc, cut, fps);
  const angles = sortedAngles(doc.angles);
  const starts = [...marks.keys()].sort((a, b) => a - b);
  return starts.map((at, i) => {
    const view = viewAt(doc, angles, owners, marks.get(at) as number);
    return {
      startFrame: cut.startFrame + at,
      frames: (starts[i + 1] ?? cut.frames) - at,
      srcStart: srcAtFrame(cut, at, fps),
      offset: cut.offset,
      tiles: shifted(tilesFor(onCams(seats, view.cams), view.layout, doc.format, canvas), doc),
      ...timingKeys(cut),
    };
  });
}

/** An image clip: one tile over the whole canvas drawing the picture (stillGraph.ts). */
function stillSegment(cut: AudioCut, still: NonNullable<PlanSource['still']>, canvas: Canvas, fps: number = FPS): Segment {
  const image: StillTile = { w: still.width, h: still.height, from: cut.image?.from ?? cut.startFrame / fps, len: cut.image?.len ?? cut.frames / fps, ...(cut.image?.look ? { look: cut.image.look } : {}) };
  return { startFrame: cut.startFrame, frames: cut.frames, srcStart: cut.srcStart, offset: cut.offset, tiles: [{ seatId: 'still', personId: '', kind: 'camera', trackId: still.trackId, x: 0, y: 0, w: canvas.w, h: canvas.h, image }], ...timingKeys(cut) };
}

/** Neighbours that show the same tiles and continue in the take are one segment. */
function merged(segments: Segment[], fps: number): Segment[] {
  const out: Segment[] = [];
  for (const s of segments) {
    const last = out[out.length - 1];
    const flows = last && (last.offset ?? 0) === (s.offset ?? 0) && sameTiming(last, s) && Math.abs(srcAtFrame(last, last.frames, fps) - s.srcStart) <= JOIN_SEC;
    if (last && flows && JSON.stringify(last.tiles) === JSON.stringify(s.tiles)) last.frames += s.frames;
    else out.push({ ...s });
  }
  return out;
}

/** What the edit asks for that the export leaves out. Nothing today: overlays and captions are drawn (renderOverlays.ts; what of them could not be is added by the video job) and sound clean-up is applied to each voice (cleanVoices.ts). */
export function skippedOf(_doc: EditDoc): string[] {
  return [];
}

/** `sources`: the edit's take alone (`{ people }`), or it and its added sources (planSources). Each cut shows the people of the source it plays. */
export function planTimeline(doc: EditDoc, sources: SourcesIn, resolution: Resolution = '1080p', fps: number = FPS): TimelinePlan {
  const all = asSources(sources);
  const canvas = canvasFor(doc.format, resolution);
  const seats = new Map(all.map((src) => [src.key, seatsOf(src, doc, src.at > 0 ? src.key : null)]));
  const owners = new Map(all.map((src) => [src.key, cameraOwners(src, doc)]));
  const cuts = frameCuts(doc, all, fps);
  const totalFrames = cuts.reduce((sum, c) => sum + c.frames, 0);
  const placed = framedTransitions(doc, all, cuts, fps);
  const stills = new Map(all.filter((s) => s.still).map((s) => [s.key, s.still as NonNullable<PlanSource['still']>]));
  const segments = withTransitions(splitForPunches(doc, merged(cuts.flatMap((cut) => {
    // A gap shows nothing: the canvas's own background (black unless the edit sets one).
    if (cut.gap) return [{ startFrame: cut.startFrame, frames: cut.frames, srcStart: cut.srcStart, offset: cut.offset, tiles: [], ...timingKeys(cut) }];
    const still = stills.get(cut.source);
    return still ? [stillSegment(cut, still, canvas, fps)] : segmentsOfCut(doc, cut, seats.get(cut.source) ?? [], canvas, fps, owners.get(cut.source));
  }), fps), fps), placed, fps);
  return {
    canvas, totalFrames, durationSec: totalFrames / fps, segments, cuts, voices: voicesOf(all, doc), skipped: skippedOf(doc), joins: audioJoins(placed, fps),
    ...(fps !== FPS ? { fps } : {}),
  };
}

/**
 * One person's own picture with the edit's cuts and nothing else (the
 * "separate tracks" export): their file fills a canvas of its own shape.
 * With several sources, the file is as long as the edit and is black where
 * another source plays, so every track lines up from the first frame.
 */
export function planSolo(doc: EditDoc, trackId: string, size: { width?: number; height?: number }, personId: string, sources: SourcesIn = { people: [] }, key = asSources(sources)[0].key, fps: number = FPS): Pick<TimelinePlan, 'canvas' | 'totalFrames' | 'segments'> {
  const sw = size.width && size.width > 0 ? size.width : 1280;
  const sh = size.height && size.height > 0 ? size.height : 720;
  const k = Math.min(1, 1920 / Math.max(sw, sh));
  const canvas = { w: even(sw * k, 2), h: even(sh * k, 2) };
  const tile: Tile = { seatId: `${personId}:solo`, personId, kind: 'camera', trackId, x: 0, y: 0, w: canvas.w, h: canvas.h };
  const cuts = frameCuts(doc, sources, fps);
  // Transitions play on each person's own file too: the side from another source is black, so they fade, push or wipe to and from it.
  const placed = framedTransitions(doc, asSources(sources), cuts, fps);
  return {
    canvas,
    totalFrames: cuts.reduce((sum, c) => sum + c.frames, 0),
    segments: withTransitions(cuts.map((c) => ({ startFrame: c.startFrame, frames: c.frames, srcStart: c.srcStart, offset: c.offset, tiles: c.source === key && !c.gap ? [tile] : [], ...timingKeys(c) })), placed, fps),
  };
}
