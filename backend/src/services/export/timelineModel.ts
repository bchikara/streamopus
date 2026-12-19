import type { EditDoc } from '../../utils/editSchema';
import type { MediaRef, SourcePerson } from '../editSource';
import { canvasFor, frameCuts, soundTrackOf, type AudioCut, type PlanSource } from './planTimeline';
import { isSilent, rateOf } from './timing';
import { fileChapters, firstPlayed, type TakeChapter } from './planChapters';

/**
 * The edit as a timeline for another editor (Final Cut Pro, DaVinci Resolve, Premiere): one lane per
 * person's camera, other angles, shared screen and sound, each holding the edit's cuts with the
 * original file's in point, on the frame grid of the edit's rate. Pure, no I/O (checked by
 * __checks__/export-timeline.check.ts); writeFcpxml.ts and writeXmeml.ts turn it into files.
 *
 * Frame math: the cuts are frameCuts (planTimeline.ts) on the chosen rate, so a cut starts on the frame
 * nearest to where it starts in edited seconds, measured from the start of the edit (no drift). A source
 * in point is the frame of the original file nearest to the moment shown, on the same grid. NTSC rates
 * (23.976, 29.97, 59.94) are counted as 1001/30000-style rationals, never as decimals.
 */

/** A frame rate as NLEs write it: `timebase` whole frames a second, slowed by 1000/1001 when `ntsc`. */
export interface TimelineRate { timebase: number; ntsc: boolean }
export const TIMELINE_RATES: ReadonlyArray<TimelineRate> = [
  { timebase: 24, ntsc: true }, { timebase: 24, ntsc: false }, { timebase: 25, ntsc: false }, { timebase: 30, ntsc: true },
  { timebase: 30, ntsc: false }, { timebase: 50, ntsc: false }, { timebase: 60, ntsc: true }, { timebase: 60, ntsc: false },
];
export const fpsOf = (r: TimelineRate): number => (r.ntsc ? (r.timebase * 1000) / 1001 : r.timebase);
export const rateLabel = (r: TimelineRate): string => (r.ntsc ? (Math.floor(fpsOf(r) * 100) / 100).toFixed(r.timebase === 24 ? 3 : 2) : String(r.timebase));

/** The standard rate nearest to the footage's (faster than 60 makes 60); unknown is 30, what Cue records at. */
export function rateFor(fps: number | null | undefined): TimelineRate {
  if (!fps || !Number.isFinite(fps) || fps <= 0) return { timebase: 30, ntsc: false };
  if (fps >= 60) return { timebase: 60, ntsc: false };
  return TIMELINE_RATES.reduce((best, r) => (Math.abs(fpsOf(r) - fps) < Math.abs(fpsOf(best) - fps) ? r : best), TIMELINE_RATES[0]);
}

/** One frame in seconds as a fraction [numerator, denominator]: 1001/30000 at 29.97, 1/25 at 25. */
export const frameDuration = (r: TimelineRate): [number, number] => (r.ntsc ? [1001, r.timebase * 1000] : [1, r.timebase]);
const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

/** `frames` frames as an FCPXML time: "0s", "5s", "3003/30000s" (reduced). */
export function fcpTime(frames: number, r: TimelineRate): string {
  if (frames === 0) return '0s';
  const [n, d] = frameDuration(r);
  const num = frames * n;
  const g = gcd(Math.abs(num), d);
  return d / g === 1 ? `${num / g}s` : `${num / g}/${d / g}s`;
}

/** Drop-frame timecode exists only at 29.97 and 59.94. */
export const canDrop = (r: TimelineRate): boolean => r.ntsc && (r.timebase === 30 || r.timebase === 60);

/** "HH:MM:SS:FF" (non-drop), or "HH:MM:SS;FF" drop-frame at 29.97 and 59.94 (two or four frame numbers skipped each minute but every tenth). */
export function timecode(frames: number, r: TimelineRate, drop = false): string {
  const tb = r.timebase;
  let f = Math.max(0, Math.round(frames));
  const df = drop && canDrop(r);
  if (df) {
    const skip = tb / 15;
    const perTen = Math.round(fpsOf(r) * 600);
    const perMin = tb * 60 - skip;
    const tens = Math.floor(f / perTen);
    const rest = f % perTen;
    f += skip * 9 * tens + (rest > skip ? skip * Math.floor((rest - skip) / perMin) : 0);
  }
  const two = (n: number) => String(n).padStart(2, '0');
  const ff = f % tb;
  const s = Math.floor(f / tb);
  return `${two(Math.floor(s / 3600))}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}${df ? ';' : ':'}${two(ff)}`;
}

export type MediaKind = 'video' | 'audio' | 'still';
/** A file the timeline points at. `file` is its name next to the timeline file (the job adds the extension). */
export interface TimelineMedia { id: string; name: string; file: string; kind: MediaKind; seconds: number; hasVideo: boolean; hasAudio: boolean; width?: number; height?: number }
/**
 * One clip on a lane. `start` and `frames` are timeline frames; `srcIn` is the frame of the file (same grid)
 * shown on the clip's first frame; `rate` is file frames per timeline frame, negative backwards, 0 for a freeze frame.
 */
export interface TimelineClip { media: string; name: string; start: number; frames: number; srcIn: number; rate: number; enabled: boolean; /** Linear, 1 untouched. */ gain: number }
export interface TimelineLane { id: string; kind: 'video' | 'audio'; name: string; clips: TimelineClip[] }
export interface TimelineMarker { frame: number; name: string; chapter: boolean }
export interface TimelineModel {
  name: string; rate: TimelineRate; width: number; height: number; totalFrames: number;
  media: TimelineMedia[]; video: TimelineLane[]; audio: TimelineLane[]; markers: TimelineMarker[];
}

/** The file frames a clip reads, [lo, hi): forwards from its in point, backwards up to it, one frame for a freeze. */
export function srcRange(c: Pick<TimelineClip, 'srcIn' | 'frames' | 'rate'>): { lo: number; hi: number } {
  if (c.rate === 0) return { lo: c.srcIn, hi: c.srcIn + 1 };
  const span = Math.max(1, Math.round(c.frames * Math.abs(c.rate)));
  return c.rate > 0 ? { lo: c.srcIn, hi: c.srcIn + span } : { lo: Math.max(0, c.srcIn - span), hi: c.srcIn };
}

export interface TimelineInput {
  doc: EditDoc; sources: ReadonlyArray<PlanSource>; rate: TimelineRate; name: string;
  /** The take's chapters on the SOURCE axis (exportOptions chapters), placed as chapter markers. */ chapters?: TakeChapter[];
  /** The file's extension (no dot) for a track, from where it is stored. */ extOf?: (trackId: string, kind: MediaKind) => string;
}

const clean = (s: string) => s.replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Media';

class Builder {
  readonly media = new Map<string, TimelineMedia>();
  readonly lanes = new Map<string, TimelineLane>();
  private readonly names = new Set<string>();
  constructor(private readonly fps: number, private readonly extOf: NonNullable<TimelineInput['extOf']>) {}

  file(m: Pick<MediaRef, 'trackId' | 'duration' | 'width' | 'height'>, name: string, kind: MediaKind, audio: boolean): TimelineMedia {
    const had = this.media.get(m.trackId);
    if (had) { if (audio) had.hasAudio = true; return had; }
    let base = clean(name);
    for (let i = 2; this.names.has(base.toLowerCase()); i++) base = `${clean(name)} ${i}`;
    this.names.add(base.toLowerCase());
    const made: TimelineMedia = {
      id: m.trackId, name: base, file: `${base}.${this.extOf(m.trackId, kind)}`, kind, seconds: m.duration || 0,
      hasVideo: kind !== 'audio', hasAudio: audio, ...(m.width ? { width: m.width } : {}), ...(m.height ? { height: m.height } : {}),
    };
    this.media.set(m.trackId, made);
    return made;
  }

  clip(laneId: string, kind: 'video' | 'audio', laneName: string, media: TimelineMedia, cut: AudioCut, extra: Pick<TimelineClip, 'enabled' | 'gain'> = { enabled: true, gain: 1 }): void {
    const lane = this.lanes.get(laneId) ?? (this.lanes.set(laneId, { id: laneId, kind, name: laneName, clips: [] }).get(laneId) as TimelineLane);
    const rate = media.kind === 'still' ? 0 : rateOf(cut);
    const srcIn = media.kind === 'still' ? 0 : Math.max(0, Math.round((cut.srcStart - cut.offset) * this.fps));
    lane.clips.push({ media: media.id, name: media.name, start: cut.startFrame, frames: cut.frames, srcIn, rate, ...extra });
  }
}

function personClips(b: Builder, doc: EditDoc, p: SourcePerson, cut: AudioCut): void {
  const mix = doc.people[p.id] ?? {};
  const sound = soundTrackOf(p);
  if (mix.hidden !== true) {
    if (p.video) b.clip(`${p.id}:camera`, 'video', `${p.name} camera`, b.file(p.video, `${p.name} camera`, 'video', sound === p.video.trackId), cut);
    (p.angles ?? []).forEach((a, i) => b.clip(`${p.id}:angle${i + 2}`, 'video', `${p.name} camera ${i + 2}`, b.file(a, `${p.name} camera ${i + 2}`, 'video', false), cut));
    if (p.screen) b.clip(`${p.id}:screen`, 'video', `${p.name} screen`, b.file(p.screen, `${p.name} screen`, 'video', false), cut);
  }
  // Reversed stretches and freeze frames are silent in Cue, so they leave a gap on the sound lane.
  if (!sound || isSilent(cut)) return;
  const ref = p.audio ?? p.video;
  if (!ref) return;
  const media = b.file(ref, p.audio ? `${p.name} sound` : `${p.name} camera`, p.audio ? 'audio' : 'video', true);
  const gain = Math.min(2, Math.max(0, typeof mix.volume === 'number' ? mix.volume : 1));
  b.clip(`${p.id}:sound`, 'audio', `${p.name} sound`, media, cut, { enabled: mix.muted !== true && gain > 0, gain: gain > 0 ? gain : 1 });
}

/** The edit's markers and the take's chapters where they first play, on the frame grid. */
function markersOf(doc: EditDoc, chapters: TakeChapter[], totalFrames: number, fps: number): TimelineMarker[] {
  const out: TimelineMarker[] = fileChapters(doc, chapters, totalFrames / fps, fps).map((c) => ({ frame: Math.round(c.start * fps), name: c.title, chapter: true }));
  for (const m of doc.markers ?? []) {
    const at = firstPlayed(doc.clips, m.at, m.at + 0.01);
    if (at !== null) out.push({ frame: Math.min(Math.max(0, totalFrames - 1), Math.round(at * fps)), name: m.label, chapter: false });
  }
  return out.sort((a, b) => a.frame - b.frame || Number(b.chapter) - Number(a.chapter));
}

/** The timeline of an edit: lanes in the order people appear (cameras, angles, screens; then sounds), with pictures on a lane of their own. */
export function buildTimeline(i: TimelineInput): TimelineModel {
  const fps = fpsOf(i.rate);
  const b = new Builder(fps, i.extOf ?? ((_id, kind) => (kind === 'audio' ? 'wav' : kind === 'still' ? 'jpg' : 'mp4')));
  const cuts = frameCuts(i.doc, i.sources as PlanSource[], fps);
  const byKey = new Map(i.sources.map((s) => [s.key, s]));
  for (const cut of cuts) {
    const src = byKey.get(cut.source);
    // A gap (a lifted clip) is empty space on every lane, as it is in Premiere.
    if (!src || cut.gap) continue;
    if (src.still) { b.clip('pictures', 'video', 'Pictures', b.file({ trackId: src.still.trackId, duration: 0, width: src.still.width, height: src.still.height }, src.title || 'Picture', 'still', false), cut); continue; }
    for (const p of src.people) personClips(b, i.doc, p, cut);
  }
  const totalFrames = cuts.reduce((sum, c) => sum + c.frames, 0);
  const canvas = canvasFor(i.doc.format, '1080p');
  const lanes = [...b.lanes.values()];
  return {
    name: i.name, rate: i.rate, width: canvas.w, height: canvas.h, totalFrames, media: [...b.media.values()],
    video: lanes.filter((l) => l.kind === 'video'), audio: lanes.filter((l) => l.kind === 'audio'),
    markers: markersOf(i.doc, i.chapters ?? [], totalFrames, fps),
  };
}

/** The file's length in timeline frames: what it says, or at least as far as the timeline reads it. */
export function mediaFrames(m: TimelineMedia, model: TimelineModel): number {
  const said = Math.round(m.seconds * fpsOf(model.rate));
  const read = [...model.video, ...model.audio].flatMap((l) => l.clips).filter((c) => c.media === m.id).reduce((max, c) => Math.max(max, srcRange(c).hi), 0);
  return Math.max(said, read, 1);
}

export const escapeXml = (s: string): string => s.replace(/[<>&"']/g, (ch) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[ch] as string)).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');
