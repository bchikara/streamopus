import type { EditDoc } from '../../utils/editSchema';
import { placeTransitions, showsBoth, type PlacedTransition, type Range, type TransitionKind } from '../../utils/editTransitions';
import { FPS, SAMPLE_RATE, samplesPerFrame, type AudioCut, type PlanSource, type Segment, type Tile } from './planTimeline';
import { rateOf, srcAtFrame, timingKeys, type Timing } from './timing';

/**
 * Transitions in the export plan. Pure (checked by __checks__/export-transitions.check.ts).
 *
 * Picture: each transition becomes one segment of its own, `2 * halfFrames` long and centred on the cut, carved
 * out of the segments around it. It is drawn from two sides, each a whole canvas: side A is the clip that ends,
 * running on past its end (into the footage that was cut, up to `aLimit`, then holding its edge frame), side B the
 * clip that starts, starting early (from `bLimit`, holding its first frame before that). planChunks never splits it
 * and chunkArgs blends the two sides (ffmpeg xfade for dissolve, push and wipe; fade then concat for the dips), so
 * a transition is always rendered whole inside one chunk. A dip needs no extra footage: each side is the clip's
 * own `halfFrames` frames.
 *
 * A side whose clip plays at another speed, backwards or frozen (timing.ts) carries that timing: it is drawn
 * the way its clip is, and holds its edge frame past the clip's edge (utils/editTransitions.ts gives such a
 * clip no spare footage).
 *
 * Sound: `audioJoins` lists where each transition's crossfade goes, in samples, for renderAudio.ts.
 */

/** One side of a transition: what plays, from where, and how many frames hold the edge frame before or after. */
export interface TransitionSide extends Timing { srcStart: number; offset: number; tiles: Tile[]; frames: number; holdBefore: number; holdAfter: number }
/** `skip`: frames of the transition left out at its start, when an exported range begins inside it (planRange.ts). */
export interface TransitionPiece { kind: TransitionKind; halfFrames: number; a: TransitionSide; b: TransitionSide; skip?: number }

/** Where the edit's sources sit on the source axis. A source whose length is not known runs on (its file ends where it ends). */
export function rangesOf(doc: Pick<EditDoc, 'sources'>, sources: ReadonlyArray<PlanSource & { dur?: number }>): Range[] {
  const main = sources[0];
  return [
    { at: 0, end: main?.dur && main.dur > 0 ? main.dur : Number.MAX_SAFE_INTEGER },
    ...(doc.sources ?? []).map((s) => ({ at: s.at, end: s.at + s.dur })),
  ];
}

/** The transitions that play, each with the frame its cut lands on (the start of the cut after it, as frameCuts placed it). */
export function framedTransitions(doc: EditDoc, sources: ReadonlyArray<PlanSource & { dur?: number }>, cuts: AudioCut[], fps: number = FPS): Array<PlacedTransition & { frame: number }> {
  const out: Array<PlacedTransition & { frame: number }> = [];
  for (const t of placeTransitions(doc, rangesOf(doc, sources), fps)) {
    if (t.halfFrames < 1) continue;
    // bStart is the moment side B starts on, which is where its cut starts (a reversed clip starts on its end).
    const cut = cuts.find((c) => Math.abs(c.srcStart - t.bStart) < 0.0005 && Math.abs(c.startFrame - t.at * fps) <= 1.5);
    out.push({ ...t, frame: cut ? cut.startFrame : Math.round(t.at * fps) });
  }
  return out;
}

interface Found extends Timing { srcStart: number; offset: number; tiles: Tile[] }

/** The segment playing frame `f`, and the source moment it shows there. */
function at(segments: Segment[], f: number, fps: number): Found | null {
  const s = segments.find((x) => f >= x.startFrame && f < x.startFrame + x.frames);
  return s ? { srcStart: srcAtFrame(s, f - s.startFrame, fps), offset: s.offset ?? 0, tiles: s.tiles, ...timingKeys(s) } : null;
}

/** The segments with frames [from, to) taken out. */
function without(segments: Segment[], from: number, to: number, fps: number): Segment[] {
  const out: Segment[] = [];
  for (const s of segments) {
    const end = s.startFrame + s.frames;
    if (end <= from || s.startFrame >= to) { out.push(s); continue; }
    if (s.startFrame < from) out.push({ ...s, frames: from - s.startFrame });
    if (end > to) out.push({ ...s, startFrame: to, frames: end - to, srcStart: srcAtFrame(s, to - s.startFrame, fps) });
  }
  return out;
}

/**
 * A side that shows `frames` frames from `srcStart`, holding its edge frame outside [lo, hi] (source seconds).
 * Played at another speed the limits are reached sooner or later; played backwards the side comes from `hi`
 * and goes towards `lo`; a freeze frame is its one frame throughout.
 */
function side(found: Found, srcStart: number, frames: number, lo: number, hi: number, fps: number): TransitionSide {
  const timing = timingKeys(found);
  const rate = rateOf(timing);
  if (rate === 0) return { srcStart, offset: found.offset, tiles: found.tiles, frames, holdBefore: 0, holdAfter: 0, ...timing };
  const per = Math.abs(rate);
  const [first, last] = rate > 0 ? [lo - srcStart, hi - srcStart] : [srcStart - hi, srcStart - lo];
  const holdBefore = Math.min(frames, Math.max(0, Math.round((first / per) * fps)));
  const shown = Math.max(0, Math.floor((last / per) * fps + 1e-6));
  const holdAfter = Math.min(frames - holdBefore, Math.max(0, frames - shown));
  return { srcStart, offset: found.offset, tiles: found.tiles, frames, holdBefore, holdAfter, ...timing };
}

/** What side A may show: up to its limit going forwards, down to it going backwards. */
const aLimits = (a: Found, limit: number): [number, number] => (rateOf(a) < 0 ? [limit, Infinity] : [-Infinity, limit]);
/** What side B may show: from its limit going forwards, from above it going backwards. */
const bLimits = (b: Found, limit: number): [number, number] => (rateOf(b) < 0 ? [-Infinity, limit] : [limit, Infinity]);

/** The transition's own segment from the segments around its cut, or null when they are not there. */
function pieceFor(segments: Segment[], t: PlacedTransition & { frame: number }, fps: number): Segment | null {
  const h = t.halfFrames;
  const a = at(segments, t.frame - h, fps);
  const b = at(segments, t.frame, fps);
  if (!a || !b) return null;
  const both = showsBoth(t.kind);
  const piece: TransitionPiece = {
    kind: t.kind, halfFrames: h,
    a: side(a, a.srcStart, both ? 2 * h : h, ...aLimits(a, both ? t.aLimit : t.aEnd), fps),
    b: both ? side(b, srcAtFrame(b, -h, fps), 2 * h, ...bLimits(b, t.bLimit), fps) : side(b, b.srcStart, h, -Infinity, Infinity, fps),
  };
  return { startFrame: t.frame - h, frames: 2 * h, srcStart: a.srcStart, offset: a.offset, tiles: [...a.tiles, ...b.tiles], transition: piece };
}

/** `segments` with each transition carved in. Segments are in order and touch, as planTimeline makes them. */
export function withTransitions(segments: Segment[], placed: Array<PlacedTransition & { frame: number }>, fps: number = FPS): Segment[] {
  let out = segments;
  for (const t of placed) {
    const piece = pieceFor(out, t, fps);
    if (!piece) continue;
    out = without(out, piece.startFrame, piece.startFrame + piece.frames, fps);
    const i = out.findIndex((s) => s.startFrame >= piece.startFrame);
    out.splice(i < 0 ? out.length : i, 0, piece);
  }
  return out;
}

/** A transition's crossfade in one person's sound: centred on `at` (a sample), `half` samples each side. `spareA`/`spareB`: samples of cut sound each side may use (silence past them). */
export interface AudioJoin { at: number; half: number; kind: 'mix' | 'dip'; spareA: number; spareB: number }

export function audioJoins(placed: Array<PlacedTransition & { frame: number }>, fps: number = FPS): AudioJoin[] {
  const spf = samplesPerFrame(fps);
  return placed.map((t) => {
    const half = t.halfFrames * spf;
    return { at: t.frame * spf, half, kind: showsBoth(t.kind) ? 'mix' : 'dip', spareA: Math.min(half, Math.round(t.spareA * SAMPLE_RATE)), spareB: Math.min(half, Math.round(t.spareB * SAMPLE_RATE)) };
  });
}
