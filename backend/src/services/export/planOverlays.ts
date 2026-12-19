import type { EditDoc, EditOverlay } from '../../utils/editSchema';
import type { Layer, Scene } from '../../utils/sceneSchema';
import { FPS, SAMPLE_RATE, samplesPerFrame, type AudioCut, type Canvas } from './planTimeline';
import type { SliceCut } from './planAudio';
import { motionReach, moving } from '../../utils/overlayMotion';
import { keyedBox, keysMoving, keyValuesAt, type OverlayKey } from '../../utils/keyframes';
import { editedLength, pieceOf } from '../../utils/clipTime';
import { isPlain, srcAtFrame } from './timing';

/**
 * The overlay half of the export planner: which added layers are on screen on
 * every frame of the edit, what each one shows there, and the stretches of
 * frames that look the same (so a logo shown for two hours is drawn once and
 * held). Pure, no I/O (checked by __checks__/export-overlays.check.ts).
 *
 * The rules are the editor preview's (frontend/lib/edit/overlays.ts and
 * components/tape/edit/overlays/OverlayStage.tsx):
 *   - on screen: the SOURCE time a frame shows is inside [start, end) and the
 *     layer is visible; later in the list is drawn on top;
 *   - the overlay clock: seconds of the overlay shown so far, counting kept
 *     pieces only (anchor.ts `pieces`, overlays.ts `overlayClock`);
 *   - slideshows, countdowns, clocks and scenes read the clock in tenths of a
 *     second; tickers and videos read it exactly; web pages and custom widgets
 *     run on their own time from the moment they appear.
 */

const EPS = 0.0005;
/** A video that has played to its end holds its last frame (useOverlayClock.ts END_SEC). */
export const VIDEO_END_SEC = 0.04;

/** How an overlay changes over time. */
export type Motion = 'static' | 'tenths' | 'frame' | 'live' | 'video';
export interface FrameRun { from: number; to: number }
export interface OverlayTrack {
  /** Place in doc.overlays (drawing order). */
  index: number;
  overlay: EditOverlay;
  motion: Motion;
  /** Frames on screen, in edit order, as [from, to). */
  runs: FrameRun[];
  /** The preview's pieces in EDITED seconds, for the clock. */
  pieces: Array<{ from: number; to: number }>;
  /** Seconds seen in all (the pieces added up): what entry and exit animations fit in. */
  seen: number;
  /** The frame rate `runs` count in; absent for 30 (FPS). */
  fps?: number;
}
/** One overlay as drawn on a stretch of frames. `run` counts its appearances (a web page starts again on each). */
export interface StretchItem { id: string; index: number; run: number; tenths: number; clockMs: number; liveMs: number; videoFrame?: number; /** Entry/exit animation clock (overlays with one): seconds shown, seconds seen. */ anim?: { at: number; total: number } }
export interface Stretch { startFrame: number; frames: number; key: string; items: StretchItem[]; /** The caption's look on these frames (empty: none). */ caption?: string; captionPhase?: number }
/** Frames [from, to) on which the caption looks the same; `key` from the layer page (app/export-layer/captions.tsx captionKeys). */
export interface CaptionRun { from: number; to: number; key: string; /** Frames since the caption last changed, up to TRANSITION_FRAMES (settled). */ phase?: number }
/**
 * The app's stylesheet fades every colour change over 150 ms (frontend app/globals.css), so a word that turns to
 * the highlight colour in the preview takes 4.5 frames to get there. The first frames after each change are drawn
 * one by one with the fade at that point; from this frame on the caption is settled.
 */
export const TRANSITION_FRAMES = 5;

/** Where a SOURCE span is seen, in EDITED seconds (frontend/lib/edit/anchor.ts `pieces`). */
export function piecesOf(doc: Pick<EditDoc, 'clips'>, start: number, end: number): Array<{ from: number; to: number }> {
  const out: Array<{ from: number; to: number }> = [];
  let at = 0;
  for (const clip of doc.clips) {
    const from = at;
    at += editedLength(clip);
    // The clip's speed and direction counted in (utils/clipTime.ts); a freeze frame of a moment inside the span shows it.
    const inClip = pieceOf(clip, start, end);
    if (!inClip) continue;
    const piece = { from: from + inClip.from, to: from + inClip.to };
    const last = out[out.length - 1];
    if (last && Math.abs(last.to - piece.from) <= EPS) last.to = piece.to; else out.push(piece);
  }
  return out;
}

/** Seconds of the overlay shown at an EDITED time (overlays.ts `overlayClock`); 0 when off screen. */
export function clockAt(pieces: Array<{ from: number; to: number }>, edited: number): number {
  let before = 0;
  for (const p of pieces) {
    if (edited >= p.from - EPS && edited <= p.to + EPS) return Math.max(0, before + (edited - p.from));
    before += p.to - p.from;
  }
  return 0;
}

/** The frames of each run that show SOURCE times inside [start, end). */
export function frameRuns(cuts: AudioCut[], start: number, end: number, fps: number = FPS): FrameRun[] {
  const out: FrameRun[] = [];
  for (const c of cuts) {
    const shows = (k: number) => { const s = srcAtFrame(c, k, fps); return s >= start - EPS && s < end - EPS; };
    if (!isPlain(c)) {
      // Another speed, backwards or a freeze frame (timing.ts): the frames showing the span, found one by one.
      for (let k = 0; k < c.frames; k++) {
        if (!shows(k)) continue;
        const last = out[out.length - 1];
        if (last && last.to === c.startFrame + k) last.to++; else out.push({ from: c.startFrame + k, to: c.startFrame + k + 1 });
      }
      continue;
    }
    let a = Math.max(0, Math.ceil((start - EPS - c.srcStart) * fps - 1e-6));
    while (a > 0 && shows(a - 1)) a--;
    while (a < c.frames && !shows(a)) a++;
    let b = Math.min(c.frames, Math.max(a, Math.ceil((end - EPS - c.srcStart) * fps - 1e-6)));
    while (b < c.frames && shows(b)) b++;
    while (b > a && !shows(b - 1)) b--;
    if (b <= a) continue;
    const run = { from: c.startFrame + a, to: c.startFrame + b };
    const last = out[out.length - 1];
    if (last && last.to === run.from) last.to = run.to; else out.push(run);
  }
  return out;
}

const TIMED_WIDGETS = ['countdown', 'clock'];

/** How a layer changes over time; a Scene source takes the busiest of what it shows. */
export function motionOf(layer: Layer, scenes: Scene[], depth = 0): Motion {
  if (layer.type === 'video') return 'video';
  if (layer.type === 'web') return 'live';
  if (layer.type === 'slideshow') return 'tenths';
  if (layer.type === 'widget') {
    const kind = String(layer.props.kind);
    if (kind === 'custom') return 'live';
    if (kind === 'ticker') return 'frame';
    return TIMED_WIDGETS.includes(kind) || !['lowerThird', 'goal', 'title'].includes(kind) ? 'tenths' : 'static';
  }
  if (layer.type !== 'scene') return 'static';
  const child = depth < 3 ? scenes.find((s) => s.id === String(layer.props.sceneId)) : undefined;
  const inner = (child?.layers ?? []).filter((l) => l.visible).map((l) => motionOf(l, scenes, depth + 1));
  // A video inside a scene is not drawn (exportSkips), so on its own it does not make the scene move.
  if (inner.includes('live')) return 'live';
  if (inner.includes('frame')) return 'frame';
  return 'tenths';
}

/** Every overlay that is on screen at all, with its frames and its pieces. */
export function overlayTracks(doc: EditDoc, cuts: AudioCut[], scenes: Scene[], fps: number = FPS): OverlayTrack[] {
  const out: OverlayTrack[] = [];
  doc.overlays.forEach((overlay, index) => {
    if (!overlay.layer.visible || ['audio', 'desktop'].includes(overlay.layer.type)) return;
    const runs = frameRuns(cuts, overlay.start, overlay.end, fps);
    if (!runs.length) return;
    const pieces = piecesOf(doc, overlay.start, overlay.end);
    out.push({ index, overlay, motion: motionOf(overlay.layer, scenes), runs, pieces, seen: pieces.reduce((sum, p) => sum + (p.to - p.from), 0), ...(fps !== FPS ? { fps } : {}) });
  });
  return out;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** What a countdown shows (WidgetView.tsx `Countdown`), as a key. */
function countdownKey(layer: Layer, now: number): string {
  const until = Number(layer.props.until) || 0;
  if (until === 0) return 'unset';
  if (until <= now) return 'done';
  const s = Math.max(0, Math.ceil((until - now) / 1000));
  return `${Math.floor(s / 3600)}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
}

/** What makes one overlay look different from frame to frame. */
function stateKey(track: OverlayTrack, frame: number, tenths: number): string {
  const l = track.overlay.layer;
  switch (track.motion) {
    case 'static': return 's';
    case 'frame': case 'live': case 'video': return `f${frame}`;
    default: break;
  }
  if (l.type === 'slideshow') {
    const n = String(l.props.srcs).split('|').filter(Boolean).length;
    const each = Math.max(1, Number(l.props.seconds) || 8);
    return n ? `i${Math.floor(tenths / 10 / each) % n}` : 'i';
  }
  if (l.type === 'widget' && l.props.kind === 'clock') return `m${Math.floor(((Number(l.props.until) || 0) + Math.round(tenths * 100)) / 60000)}`;
  if (l.type === 'widget' && l.props.kind === 'countdown') return `c${countdownKey(l, Math.round(tenths * 100))}`;
  return `t${tenths}`;
}

/** Frames since the run this frame is in began, and which run it is. */
function runOf(track: OverlayTrack, frame: number): { run: number; since: number } | null {
  for (const [i, r] of track.runs.entries()) if (frame >= r.from && frame < r.to) return { run: i, since: frame - r.from };
  return null;
}

/**
 * The frames [startFrame, startFrame + frames) cut into stretches that look
 * the same. Consecutive frames whose overlays and their states match are one
 * stretch, drawn once and held; frames with nothing on screen are stretches
 * with no items.
 */
export function planStretches(tracks: OverlayTrack[], startFrame: number, frames: number): Stretch[] {
  const out: Stretch[] = [];
  const near = tracks.filter((t) => t.runs.some((r) => r.to > startFrame && r.from < startFrame + frames));
  for (let f = startFrame; f < startFrame + frames; f++) {
    const items: StretchItem[] = [];
    const keys: string[] = [];
    for (const t of near) {
      const at = runOf(t, f);
      if (!at) continue;
      const fps = t.fps ?? FPS;
      const clock = clockAt(t.pieces, f / fps);
      const tenths = Math.floor(clock * 10 + 1e-9);
      const item: StretchItem = { id: t.overlay.id, index: t.index, run: at.run, tenths, clockMs: Math.round(clock * 1000), liveMs: Math.round((at.since * 1000) / fps) };
      // An entry or exit animation, or keyframes, change every frame they run: those frames are drawn one by one, the rest held.
      const animated = Boolean(t.overlay.enter || t.overlay.exit || t.overlay.keys?.length);
      if (animated) item.anim = { at: clock, total: t.seen };
      items.push(item);
      const busy = animated && (moving(t.overlay, clock, t.seen) || keysMoving(t.overlay.keys, clock));
      // Held stretches of a keyframed overlay are keyed by where it is, so a hold before and after a move is not one stretch.
      const place = t.overlay.keys?.length ? `@${heldKey(t.overlay.keys, clock)}` : '';
      keys.push(`${t.index}:${at.run}:${busy ? `m${f}` : `${stateKey(t, f, tenths)}${place}`}`);
    }
    const key = keys.join('|');
    const last = out[out.length - 1];
    if (last && last.key === key) last.frames++;
    else out.push({ startFrame: f, frames: 1, key, items });
  }
  return out;
}

/** Where a keyframed overlay is held at a clock (when it is not moving), as a key: equal places draw the same. */
function heldKey(keys: OverlayKey[], clock: number): string {
  const v = keyValuesAt(keys, clock);
  return v ? [v.x, v.y, v.s, v.r, v.o].map((n) => n.toFixed(4)).join(',') : '';
}

/** Per-frame caption keys as runs (empty keys, no caption, are left out). */
export function captionRuns(keys: string[], from: number): CaptionRun[] {
  const out: CaptionRun[] = [];
  keys.forEach((key, i) => {
    const last = out[out.length - 1];
    if (last && last.key === key && last.to === from + i) last.to++;
    else if (key) out.push({ from: from + i, to: from + i + 1, key });
  });
  return out;
}

/** Runs with their first frames after a change split off one by one (the colour fade), each with its phase. */
export function phasedRuns(runs: CaptionRun[]): CaptionRun[] {
  const out: CaptionRun[] = [];
  runs.forEach((r, i) => {
    // Only a caption that stays and changes fades: a new cue is new elements, which appear at once.
    const cueOf = (k: string) => k.split('|')[0];
    const changed = i > 0 && runs[i - 1].to === r.from && cueOf(runs[i - 1].key) === cueOf(r.key);
    const fading = changed ? Math.min(TRANSITION_FRAMES, r.to - r.from) : 0;
    for (let k = 0; k < fading; k++) out.push({ from: r.from + k, to: r.from + k + 1, key: r.key, phase: k });
    if (r.from + fading < r.to) out.push({ from: r.from + fading, to: r.to, key: r.key, phase: TRANSITION_FRAMES });
  });
  return out;
}

/** Stretches cut again wherever the caption changes; a stretch then looks the same in overlays and caption alike. */
export function withCaptions(stretches: Stretch[], runs: CaptionRun[]): Stretch[] {
  if (runs.length === 0) return stretches;
  const out: Stretch[] = [];
  const runAt = (f: number) => runs.find((r) => f >= r.from && f < r.to);
  for (const s of stretches) {
    const end = s.startFrame + s.frames;
    const cuts = new Set<number>([s.startFrame]);
    for (const r of runs) {
      if (r.to <= s.startFrame || r.from >= end) continue;
      if (r.from > s.startFrame) cuts.add(r.from);
      if (r.to < end) cuts.add(r.to);
    }
    const starts = [...cuts].sort((a, b) => a - b);
    starts.forEach((at, i) => {
      const r = runAt(at);
      const caption = r ? `${r.key}~${r.phase ?? TRANSITION_FRAMES}` : '';
      out.push({ ...s, startFrame: at, frames: (starts[i + 1] ?? end) - at, key: `${s.key}#${caption}`, caption, ...(r ? { captionPhase: r.phase ?? TRANSITION_FRAMES } : {}) });
    });
  }
  return out;
}

/** A layer's box on the canvas, in pixels, after rotation, with room for its drop shadow. */
export function layerBounds(layer: Layer, canvas: Canvas): { x0: number; y0: number; x1: number; y1: number } {
  const w = (layer.w / 100) * canvas.w;
  const h = (layer.h / 100) * canvas.h;
  const cx = (layer.x / 100) * canvas.w + w / 2;
  const cy = (layer.y / 100) * canvas.h + h / 2;
  const a = ((layer.rotation || 0) * Math.PI) / 180;
  const hw = (Math.abs(w * Math.cos(a)) + Math.abs(h * Math.sin(a))) / 2;
  const hh = (Math.abs(w * Math.sin(a)) + Math.abs(h * Math.cos(a))) / 2;
  const cqw = canvas.w / 100;
  // filters.tsx: drop-shadow(0 size/76.8 cqw, blur size/19.2 cqw); a Gaussian blur reaches about three times its radius.
  const shadow = (layer.filters ?? []).filter((f) => f.on && f.type === 'shadow').reduce((m, f) => Math.max(m, f.type === 'shadow' ? f.size : 0), 0);
  const blur = (shadow / 19.2) * cqw * 3;
  const drop = (shadow / 76.8) * cqw;
  return { x0: cx - hw - blur, y0: cy - hh - blur, x1: cx + hw + blur, y1: cy + hh + blur + drop };
}

/**
 * The part of the canvas a set of layers can paint, on even pixels, or null when it is empty.
 * `overlays` (optional, same order as `layers`): their entry and exit animations widen the area (a slide sweeps in from the edge).
 */
export function paintedRect(layers: Layer[], canvas: Canvas, overlays?: Array<Pick<EditOverlay, 'enter' | 'exit' | 'keys'>>): { x: number; y: number; w: number; h: number } | null {
  if (layers.length === 0) return null;
  const b = layers.flatMap((l, i) => keyedLayers(l, overlays?.[i]?.keys).map((k) => motionReach(layerBounds(k, canvas), [overlays?.[i]?.enter, overlays?.[i]?.exit], canvas))).reduce((u, r) => ({ x0: Math.min(u.x0, r.x0), y0: Math.min(u.y0, r.y0), x1: Math.max(u.x1, r.x1), y1: Math.max(u.y1, r.y1) }));
  const x = Math.max(0, Math.floor(b.x0 / 2) * 2 - 2);
  const y = Math.max(0, Math.floor(b.y0 / 2) * 2 - 2);
  const x1 = Math.min(canvas.w, Math.ceil(b.x1 / 2) * 2 + 2);
  const y1 = Math.min(canvas.h, Math.ceil(b.y1 / 2) * 2 + 2);
  return x1 - x >= 2 && y1 - y >= 2 ? { x, y, w: x1 - x, h: y1 - y } : null;
}

/**
 * Every place a keyframed layer passes through (each keyframe and points between, where a rotation can reach past
 * both ends), for the area it can paint; the layer alone when it has no keyframes.
 */
export function keyedLayers(layer: Layer, keys: OverlayKey[] | undefined): Layer[] {
  if (!keys?.length) return [layer];
  const out: Layer[] = [];
  const steps = 12;
  for (let i = 0; i < keys.length; i++) {
    const last = i === keys.length - 1;
    for (let k = 0; k < (last ? 1 : steps); k++) {
      const t = last ? keys[i].t : keys[i].t + ((keys[i + 1].t - keys[i].t) * k) / steps;
      out.push({ ...layer, ...keyedBox(layer, keys, t) });
    }
  }
  return out;
}

/** Where a video overlay's own file is at a clock (useOverlayClock.ts `wanted`): looped, or held on its end. */
export function videoTime(clock: number, length: number, loop: boolean): number {
  if (!(length > 0)) return clock;
  if (loop) return clock % length;
  return Math.min(clock, Math.max(0, length - VIDEO_END_SEC));
}

/**
 * The sound of a video overlay as stretches of its file placed on the edit,
 * in samples: one per appearance, split where a looping file starts again.
 * A file that does not loop is silent once it has ended (the preview pauses it).
 */
export function videoSoundCuts(track: OverlayTrack, length: number, loop: boolean): SliceCut[] {
  const out: SliceCut[] = [];
  if (!(length > 0)) return out;
  const fps = track.fps ?? FPS;
  const spf = samplesPerFrame(fps);
  for (const r of track.runs) {
    let dest = r.from * spf;
    const end = r.to * spf;
    let clock = clockAt(track.pieces, r.from / fps);
    while (dest < end) {
      const at = loop ? clock % length : clock;
      const left = Math.floor((length - at) * SAMPLE_RATE);
      if (!loop && left <= Math.round(VIDEO_END_SEC * SAMPLE_RATE)) break;
      const samples = Math.min(end - dest, Math.max(1, left));
      out.push({ srcSample: Math.round(at * SAMPLE_RATE), samples, destSample: dest });
      dest += samples;
      clock += samples / SAMPLE_RATE;
      if (!loop) break;
    }
  }
  return out;
}
