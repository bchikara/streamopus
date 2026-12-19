import { CENTRE, imageView, moves, viewOf, type Ease, type ImageLook, type Size, type View } from '../../utils/keyframes';

/**
 * An image clip in the export (utils/keyframes.ts; the preview draws the same numbers in
 * frontend components/tape/edit/images/StillTile.tsx). Pure (checked by __checks__/export-stills.check.ts).
 *
 * How: the part of the picture the clip ever shows (both Ken Burns framings, grown to the canvas's shape;
 * with Fit, the margins around the picture too) is laid once on a large "stage" in the background colour,
 * and ffmpeg zoompan cuts each frame's view out of it and scales it to the tile. The view of frame k is
 * `imageView` at the frame's own edited time, written as an ffmpeg expression of zoompan's frame counter, so
 * the motion is the preview's, easing and all. zoompan places its crop on whole stage pixels; the stage is
 * made at least twice the view's size in the output (up to MAX_STAGE pixels wide), so that rounding stays
 * under half an output pixel.
 */

const FPS = 30;
export const MAX_STAGE = 8192;
/** zoompan's own ceiling. A Ken Burns move whose views differ in size by more than this cannot be drawn exactly. */
export const MAX_STAGE_ZOOM = 10;

/** What an image tile draws: the picture's size, its look, and the clip's start and length in EDITED seconds. */
export interface StillTile { w: number; h: number; look?: ImageLook; from: number; len: number }

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
const num = (n: number) => Number(n.toFixed(6)).toString();

export interface StagePlan {
  /** The stage on the picture, in picture pixels (may reach past it). */ stage: { x: number; y: number; w: number; h: number };
  /** Stage size in pixels. */ sw: number; sh: number;
  /** The picture pixels laid on the stage and where (stage pixels); null when none of the picture is seen. */
  crop: { x: number; y: number; w: number; h: number; ow: number; oh: number; ox: number; oy: number } | null;
  a: View; b: View;
}

/** The stage for an image tile on an output `out` pixels large. */
export function stagePlan(tile: StillTile, out: Size): StagePlan {
  const img = { w: tile.w, h: tile.h };
  const fill = tile.look?.fill === true;
  const a = viewOf(img, out, fill, tile.look?.from ?? CENTRE);
  const b = moves(tile.look) ? viewOf(img, out, fill, tile.look?.to ?? CENTRE) : a;
  const px = (v: View) => ({ x: v.x * img.w, y: v.y * img.h, w: v.w * img.w, h: v.h * img.h });
  const pa = px(a); const pb = px(b);
  const x0 = Math.min(pa.x, pb.x); const y0 = Math.min(pa.y, pb.y);
  let w = Math.max(pa.x + pa.w, pb.x + pb.w) - x0;
  let h = Math.max(pa.y + pa.h, pb.y + pb.h) - y0;
  const cx = x0 + w / 2; const cy = y0 + h / 2;
  const A = out.w / out.h;
  if (w / h > A) h = w / A; else w = h * A;
  const stage = { x: cx - w / 2, y: cy - h / 2, w, h };
  const zmax = Math.min(MAX_STAGE_ZOOM, stage.w / Math.min(pa.w, pb.w));
  const sw = even(Math.min(MAX_STAGE, Math.max(out.w, Math.ceil(out.w * zmax * 2))));
  const sh = even(sw / A);
  const g = sw / stage.w;
  const ix0 = Math.max(0, Math.floor(stage.x)); const iy0 = Math.max(0, Math.floor(stage.y));
  const ix1 = Math.min(img.w, Math.ceil(stage.x + stage.w)); const iy1 = Math.min(img.h, Math.ceil(stage.y + stage.h));
  const crop = ix1 > ix0 && iy1 > iy0
    ? { x: ix0, y: iy0, w: ix1 - ix0, h: iy1 - iy0, ow: Math.max(1, Math.round((ix1 - ix0) * g)), oh: Math.max(1, Math.round((iy1 - iy0) * g)), ox: Math.round((ix0 - stage.x) * g), oy: Math.round((iy0 - stage.y) * g) }
    : null;
  return { stage, sw, sh, crop, a, b };
}

/** The eased progress as an ffmpeg expression of zoompan's output frame number `on` (keyframes.ts imageProgress). */
export function progressExpr(tile: StillTile, firstFrame: number, fps: number = FPS): string {
  const len = Math.max(1e-6, tile.len);
  const q = `(clip((${firstFrame}+on)/${fps}-${num(tile.from)},0,${num(len)})/${num(len)})`;
  const [p0, p1] = tile.look?.part ?? [0, 1];
  const u = `(${num(p0)}+${num(p1 - p0)}*${q})`;
  const ease: Ease | undefined = tile.look?.ease;
  if (ease === 'in') return `(${u}*${u})`;
  if (ease === 'out') return `(1-(1-${u})*(1-${u}))`;
  if (ease === 'inOut') return `if(lt(${u},0.5),2*${u}*${u},1-2*(1-${u})*(1-${u}))`;
  return u;
}

/** Stage pixels of a picture-units coordinate along one axis. */
const onStage = (v: number, size: number, start: number, g: number) => (v * size - start) * g;

/**
 * The filters that draw an image tile `frames` frames long whose first frame is frame `firstFrame` of the edit:
 * from input `[inp]` to `[out]`, `out` pixels large.
 */
export function stillFilters(tile: StillTile, inp: string, outLabel: string, tag: string, frames: number, firstFrame: number, out: Size, background: string, fps: number = FPS): string[] {
  const s = stagePlan(tile, out);
  const g = s.sw / s.stage.w;
  const filters = [`color=c=${background}:s=${s.sw}x${s.sh}:r=${fps},trim=end_frame=1[${tag}b]`];
  if (s.crop) {
    const c = s.crop;
    filters.push(`[${inp}]crop=${c.w}:${c.h}:${c.x}:${c.y},scale=${c.ow}:${c.oh}:flags=lanczos,setsar=1,trim=end_frame=1,setpts=PTS-STARTPTS[${tag}i]`);
    filters.push(`[${tag}b][${tag}i]overlay=x=${c.ox}:y=${c.oy}:eof_action=pass,format=yuv420p[${tag}s]`);
  } else filters.push(`[${inp}]nullsink;[${tag}b]format=yuv420p[${tag}s]`);
  const P = progressExpr(tile, firstFrame, fps);
  const lin = (a: number, b: number) => (Math.abs(b - a) < 1e-9 ? num(a) : `(${num(a)}+${num(b - a)}*${P})`);
  const x = lin(onStage(s.a.x, tile.w, s.stage.x, g), onStage(s.b.x, tile.w, s.stage.x, g));
  const y = lin(onStage(s.a.y, tile.h, s.stage.y, g), onStage(s.b.y, tile.h, s.stage.y, g));
  const w = lin(s.a.w * tile.w * g, s.b.w * tile.w * g);
  filters.push(`[${tag}s]zoompan=z='${s.sw}/${w}':x='${x}':y='${y}':d=${frames}:s=${out.w}x${out.h}:fps=${fps},setsar=1,trim=end_frame=${frames},setpts=PTS-STARTPTS[${outLabel}]`);
  return filters;
}

/** The view frame k (of the edit) of an image tile shows, as the preview computes it: for checks. */
export function viewAtFrame(tile: StillTile, out: Size, k: number, fps: number = FPS): View {
  return imageView({ w: tile.w, h: tile.h }, out, tile.look, k / fps - tile.from, tile.len);
}
