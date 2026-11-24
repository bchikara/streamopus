import type { EditSound } from '../../utils/editSchema';
import type { GainPoint } from '../../utils/clipGain';
import type { OverlayTrack } from './planOverlays';
import { FPS, samplesPerFrame, type AudioCut, type Segment } from './planTimeline';
import type { AudioJoin } from './planTransitions';

/**
 * Exporting part of an edit (a selection, a still frame, a GIF). Pure, no I/O
 * (checked by __checks__/export-range.check.ts).
 *
 * The whole edit is planned as for a full export, then only the frames
 * [from, to) of it are made. Picture segments keep their frame numbers in the
 * whole edit, so added layers and captions are drawn exactly as they are on
 * those frames of the full export (an overlay's clock, a caption's words and a
 * transition half way through all come out the same). Sound is made for the
 * window alone: the cuts, joins, clip level curve, added sounds and overlay
 * sounds are moved to start at the window's first frame.
 *
 * Where the full export and a range differ, on purpose: each person's sound
 * fades in and out over 10 ms at the edges of the range (no click), and a
 * transition's sound crossfade that the range edge cuts through becomes that
 * short fade too (its picture is kept, frame for frame).
 */

/** Frames [from, to) of the whole edit. */
export interface FrameWindow { from: number; to: number }

/** The frames of a stretch of EDITED seconds, on the export's grid; null when it holds no whole frame. */
export function rangeWindow(totalFrames: number, fromSec: number, toSec: number, fps: number = FPS): FrameWindow | null {
  const from = Math.max(0, Math.min(totalFrames, Math.round(fromSec * fps)));
  const to = Math.max(0, Math.min(totalFrames, Math.round(toSec * fps)));
  return to > from ? { from, to } : null;
}

/** The single frame showing at EDITED time `at` (the frame the playhead is on). */
export function stillWindow(totalFrames: number, at: number, fps: number = FPS): FrameWindow | null {
  if (totalFrames <= 0) return null;
  const f = Math.max(0, Math.min(totalFrames - 1, Math.floor(at * fps + 1e-6)));
  return { from: f, to: f + 1 };
}

/** The picture segments inside the window, cut at its edges. Frame numbers stay those of the whole edit. */
export function windowSegments(segments: Segment[], w: FrameWindow, fps: number = FPS): Segment[] {
  const out: Segment[] = [];
  for (const s of segments) {
    const end = s.startFrame + s.frames;
    if (end <= w.from || s.startFrame >= w.to) continue;
    const skip = Math.max(0, w.from - s.startFrame);
    const frames = Math.min(end, w.to) - s.startFrame - skip;
    if (skip === 0 && frames === s.frames) { out.push(s); continue; }
    const cut: Segment = { ...s, startFrame: s.startFrame + skip, frames, srcStart: s.srcStart + skip / fps };
    // A transition is drawn whole and trimmed (planChunks.ts transitionGraph); its sides keep their own start.
    if (s.transition) { cut.srcStart = s.srcStart; cut.transition = { ...s.transition, skip: (s.transition.skip ?? 0) + skip }; }
    out.push(cut);
  }
  return out;
}

/** The sound cuts inside the window, moved so the window starts at frame 0. */
export function windowCuts(cuts: AudioCut[], w: FrameWindow, fps: number = FPS): AudioCut[] {
  const out: AudioCut[] = [];
  for (const c of cuts) {
    const end = c.startFrame + c.frames;
    if (end <= w.from || c.startFrame >= w.to) continue;
    const skip = Math.max(0, w.from - c.startFrame);
    const frames = Math.min(end, w.to) - c.startFrame - skip;
    out.push({ ...c, startFrame: c.startFrame + skip - w.from, frames, srcStart: c.srcStart + skip / fps });
  }
  return out;
}

/** Transition crossfades wholly inside the window, moved with it (one the edge cuts through is left to the plain cut fade). */
export function windowJoins(joins: AudioJoin[], w: FrameWindow, fps: number = FPS): AudioJoin[] {
  const spf = samplesPerFrame(fps);
  const from = w.from * spf;
  const to = w.to * spf;
  return joins.filter((j) => j.at - j.half >= from && j.at + j.half <= to && j.at > from && j.at < to).map((j) => ({ ...j, at: j.at - from }));
}

const lerp = (a: GainPoint, b: GainPoint, t: number): number => (b[0] === a[0] ? b[1] : a[1] + ((b[1] - a[1]) * (t - a[0])) / (b[0] - a[0]));

/** The level at EDITED time `t` on a curve of straight lines (1 outside it, as renderClipAudio.ts treats an empty curve). */
function levelAt(points: GainPoint[], t: number): number {
  if (t <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) if (t <= points[i][0]) return lerp(points[i - 1], points[i], t);
  return points[points.length - 1][1];
}

/** The clip level curve of the whole edit, cut to [fromSec, toSec) and moved to start at 0. Empty stays empty. */
export function windowCurve(points: GainPoint[], fromSec: number, toSec: number): GainPoint[] {
  if (points.length === 0) return points;
  const inside = points.filter((p) => p[0] > fromSec && p[0] < toSec).map((p): GainPoint => [p[0] - fromSec, p[1]]);
  return [[0, levelAt(points, fromSec)], ...inside, [toSec - fromSec, levelAt(points, toSec)]];
}

/**
 * Added sounds placed on EDITED time, as heard in the window: moved to start at 0, a sound that began
 * before the window starts later in its file, one past the window's end is left out. A fade that the
 * edge cuts through is shortened by what is cut (it then starts from silence, not from its level there).
 */
export function windowSounds(sounds: EditSound[], fromSec: number, toSec: number): EditSound[] {
  const out: EditSound[] = [];
  for (const s of sounds) {
    const length = s.end - s.start;
    if (s.at >= toSec || s.at + length <= fromSec) continue;
    const cut = Math.max(0, fromSec - s.at);
    const { anchor: _anchor, ...rest } = s;
    void _anchor;
    out.push({
      ...rest, at: Math.max(0, s.at - fromSec), start: s.start + cut,
      ...(s.fadeIn !== undefined ? { fadeIn: Math.max(0, s.fadeIn - cut) } : {}),
    });
  }
  return out;
}

/** Overlay tracks as the window's sound sees them: frames from the window's start, pieces from its start in seconds. */
export function windowTracks(tracks: OverlayTrack[], w: FrameWindow, fps: number = FPS): OverlayTrack[] {
  const shift = w.from / fps;
  return tracks.map((t) => ({
    ...t,
    runs: t.runs.filter((r) => r.to > w.from && r.from < w.to).map((r) => ({ from: Math.max(r.from, w.from) - w.from, to: Math.min(r.to, w.to) - w.from })),
    pieces: t.pieces.map((p) => ({ from: p.from - shift, to: p.to - shift })),
  })).filter((t) => t.runs.length > 0);
}
