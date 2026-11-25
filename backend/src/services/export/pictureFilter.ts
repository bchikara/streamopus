import { focusKeys, keyBefore, type FollowKey } from '../../utils/keepInFrame';
import { lookFilter } from './lookFilter';
import { effectStatements, gradeFilters, hasEffects } from './gradeFilter';
import { brightnessPower, colorNeutral, contrastPower, easeOf, gainsOf, saturationMatrix, type EditZoom, type Picture } from '../../utils/picture';

/**
 * A person's picture settings (utils/picture.ts) as ffmpeg filters, for one tile of one piece of
 * the export (planChunks.ts). The window and the colour are the preview's own maths:
 *
 *   rotate/flip -> crop (the picture's own crop) -> scale by K -> crop the tile's window -> colour
 *
 * with K = max (cameras) or min (screens) of tile/picture, times the zoom, and the window placed
 * so the focus point is as near the tile's middle as the edges allow (picture.ts `placement`).
 * A punch-in that moves during the piece is evaluated per frame (scale eval=frame, `t`); one that
 * holds still is plain numbers.
 *
 * Colour: the frame is turned into RGB with BT.709 (what Chrome assumes for untagged video, measured;
 * tagged BT.709 is the same), one table per channel (lutrgb, the curve as an expression), one
 * saturation matrix (colorchannelmixer), a camera's look (lut3d, lookFilter.ts), and back to BT.709 limited range.
 */

/** The fields of a plan Tile this file reads (planTimeline.ts Tile). */
export interface PictureTile { kind: 'camera' | 'screen' | 'voice'; w: number; h: number; picture?: Picture; punch?: EditZoom }

const num = (n: number) => (Math.round(n * 1e6) / 1e6).toString();
export const TILE_COLOR = '0x2B2E33';
const FPS = 30;
/**
 * swscale's exact conversion: without these flags ffmpeg's YUV to RGB came out about 2 levels darker than
 * Chrome's on a colour chart (grey 126 for 128), and the round trip lost another 2 to 3 (measured 2026-11-23).
 */
const EXACT = 'flags=accurate_rnd+full_chroma_int';

/** True when a tile needs this file's chain instead of the plain fill or fit. */
export const hasPicture = (t: PictureTile): boolean => Boolean(t.picture || t.punch);

function orient(p: Picture | undefined): string[] {
  const out: string[] = [];
  if (p?.rotate === 90) out.push('transpose=clock');
  else if (p?.rotate === 270) out.push('transpose=cclock');
  else if (p?.rotate === 180) out.push('hflip', 'vflip');
  if (p?.flipH) out.push('hflip');
  if (p?.flipV) out.push('vflip');
  return out;
}

function ownCrop(p: Picture | undefined): string[] {
  const c = p?.crop;
  if (!c || (!c.t && !c.r && !c.b && !c.l)) return [];
  return [`crop=w='iw*${num(1 - c.l - c.r)}':h='ih*${num(1 - c.t - c.b)}':x='iw*${num(c.l)}':y='ih*${num(c.t)}':exact=1`];
}

/** One channel's curve (picture.ts curveAt) as a lutrgb expression; +0.5 because lutrgb truncates. */
export function curveExpr(gain: number, brightness: number, contrast: number): string {
  const steps = [
    'st(0,val/maxval)',
    'st(0,if(lte(ld(0),0.04045),ld(0)/12.92,pow((ld(0)+0.055)/1.055,2.4)))',
    `st(0,min(1,ld(0)*${num(gain)}))`,
    'st(0,if(lte(ld(0),0.0031308),ld(0)*12.92,1.055*pow(ld(0),1/2.4)-0.055))',
    `st(0,pow(ld(0),${num(brightnessPower(brightness))}))`,
    `st(0,if(lt(ld(0),0.5),0.5*pow(2*ld(0),${num(contrastPower(contrast))}),1-0.5*pow(2-2*ld(0),${num(contrastPower(contrast))})))`,
    'clip(ld(0),0,1)*maxval+0.5',
  ];
  return steps.join(';');
}

/** The colour filters, or none when the colour is untouched. */
export function colorFilters(p: Picture | undefined): string[] {
  const look = lookFilter(p);
  const grade = gradeFilters(p);
  if (!p || (colorNeutral(p) && !look && grade.length === 0)) return [];
  const g = gainsOf(p);
  const b = p.brightness ?? 0;
  const c = p.contrast ?? 0;
  const out = [`scale=in_color_matrix=bt709:out_color_matrix=bt709:out_range=pc:${EXACT},format=rgb24`];
  if (!colorNeutral(p)) out.push(`lutrgb=r='${curveExpr(g[0], b, c)}':g='${curveExpr(g[1], b, c)}':b='${curveExpr(g[2], b, c)}'`);
  if (p.saturation) {
    const m = saturationMatrix(p.saturation);
    const names = ['rr', 'rg', 'rb', 'gr', 'gg', 'gb', 'br', 'bg', 'bb'];
    out.push(`colorchannelmixer=${names.map((n, i) => `${n}=${num(m[i])}`).join(':')}`);
  }
  // The look after the colour settings (lookFilter.ts), still in RGB.
  if (look) out.push(look);
  // The grade after the look (gradeFilter.ts): curves, wheels, HSL secondary.
  out.push(...grade);
  out.push(`scale=in_color_matrix=bt709:out_color_matrix=bt709:out_range=tv:${EXACT},format=yuv420p`);
  return out;
}

/**
 * How far a punch-in is in, as an expression of the piece's own clock `t` (picture.ts punchAmount). `rate`: source
 * seconds per second of `t` (a clip at another speed; services/export/timing.ts), 1 for a plain piece.
 */
function amountExpr(z: EditZoom, srcStart: number, rate = 1): string {
  const e = easeOf(z);
  if (e <= 0) return '1';
  const u = rate === 1
    ? `clip(min((${num(srcStart)}+t-${num(z.start)})/${num(e)},(${num(z.end)}-${num(srcStart)}-t)/${num(e)}),0,1)`
    : `clip(min((${num(srcStart)}+${num(rate)}*t-${num(z.start)})/${num(e)},(${num(z.end)}-${num(srcStart)}-${num(rate)}*t)/${num(e)}),0,1)`;
  return `(${u}*${u}*(3-2*${u}))`;
}

/**
 * Keep in frame (utils/keepInFrame.ts keysAt) over a piece as an expression of its clock `t`: a number when the
 * focus holds still there, else the smoothstep between the keyframes the piece crosses. `local`: seconds into the
 * person's own file where the piece starts; `rate`: file seconds per second of `t`.
 */
export function followExpr(keys: ReadonlyArray<FollowKey>, axis: 1 | 2, local: number, frames: number, rate = 1, fps: number = FPS): string | null {
  if (keys.length === 0) return null;
  const end = local + (rate * Math.max(0, frames - 1)) / fps;
  const first = Math.max(0, keyBefore(keys, Math.min(local, end)));
  const last = Math.min(keys.length - 1, Math.max(first, keyBefore(keys, Math.max(local, end)) + 1));
  const span = keys.slice(first, last + 1);
  if (span.every((k) => k[axis] === span[0][axis])) return num(span[0][axis]);
  const s = rate === 1 ? `(${num(local)}+t)` : `(${num(local)}+${num(rate)}*t)`;
  let expr = num(span[span.length - 1][axis]);
  for (let j = span.length - 2; j >= 0; j--) {
    const [t0, ...v0] = span[j];
    const [t1, ...v1] = span[j + 1];
    const a = v0[axis - 1];
    const b = v1[axis - 1];
    const seg = a === b ? num(a) : `(st(1,clip((${s}-${num(t0)})/${num(Math.max(1e-6, t1 - t0))},0,1));${num(a)}+${num(b - a)}*ld(1)*ld(1)*(3-2*ld(1)))`;
    expr = j === span.length - 2 ? seg : `if(lt(${s},${num(t1)}),${seg},${expr})`;
  }
  return expr;
}

/**
 * Zoom and focus for the piece: numbers when they hold still, expressions of `t` when a punch-in moves or Keep in
 * frame glides. `offset`: where the piece's source starts on the source axis (Keep in frame counts in file seconds).
 */
export function viewExprs(t: PictureTile, srcStart: number, frames: number, rate = 1, fps: number = FPS, offset = 0): { zoom: string; fx: string; fy: string; moving: boolean } {
  const keys = focusKeys(t.picture);
  const local = srcStart - offset;
  const own = { zoom: t.picture?.zoom ?? 1, fx: followExpr(keys, 1, local, frames, rate, fps) ?? num(t.picture?.fx ?? 0.5), fy: followExpr(keys, 2, local, frames, rate, fps) ?? num(t.picture?.fy ?? 0.5) };
  const z = t.punch;
  if (!z) return { zoom: num(own.zoom), fx: own.fx, fy: own.fy, moving: false };
  const at = (k: number) => amountAt(z, srcStart + (rate * k) / fps);
  const still = at(0) === at(Math.max(0, frames - 1)) && (easeOf(z) <= 0 || frames <= 1 || at(0) === 1 || at(0) === 0);
  const a = still ? num(at(0)) : amountExpr(z, srcStart, rate);
  const lerp = (from: string, to: number | undefined) => (to === undefined || from === num(to) ? from : `(${from}+(${num(to)}-${from})*${a})`);
  return { zoom: `(${num(own.zoom)}*(1+${num(z.scale - 1)}*${a}))`, fx: lerp(own.fx, z.fx), fy: lerp(own.fy, z.fy), moving: !still };
}

/** picture.ts punchAmount (repeated here to stay free of the frontend's clamps): 0..1 at a source time. */
function amountAt(z: EditZoom, t: number): number {
  if (t < z.start - 1e-6 || t >= z.end - 1e-6) return 0;
  const e = easeOf(z);
  if (e <= 0) return 1;
  const v = Math.min(1, Math.max(0, Math.min((t - z.start) / e, (z.end - t) / e)));
  return v * v * (3 - 2 * v);
}

/**
 * The filter statements that take `[from]` (the tile's frames on the 30 fps grid, starting at 0)
 * to `[to]`, exactly the tile's size. `id` keeps this tile's helper labels unique in the graph.
 */
export function pictureFilters(t: PictureTile, from: string, to: string, srcStart: number, frames: number, id: string, rate = 1, fps: number = FPS, offset = 0): string[] {
  // Effects (gradeFilter.ts) work on the finished tile: the framed, coloured picture goes to a label of its own first.
  if (hasEffects(t.picture)) return [...framedFilters(t, from, `${id}fx`, srcStart, frames, id, rate, fps, offset), ...effectStatements(t.picture?.effects, t.h, `${id}fx`, to, `${id}x`)];
  return framedFilters(t, from, to, srcStart, frames, id, rate, fps, offset);
}

function framedFilters(t: PictureTile, from: string, to: string, srcStart: number, frames: number, id: string, rate: number, fps: number, offset: number): string[] {
  const p = t.picture;
  const v = viewExprs(t, srcStart, frames, rate, fps, offset);
  const tw = t.w;
  const th = t.h;
  const k = `${t.kind === 'screen' ? 'min' : 'max'}(${tw}/iw,${th}/ih)*${v.zoom}`;
  const evalFrame = v.moving ? ':eval=frame' : '';
  const pre = [...orient(p), ...ownCrop(p)];
  const color = colorFilters(p);
  const cover = t.kind !== 'screen';
  const scale = cover
    ? `scale=w='max(${tw},2*trunc(iw*${k}/2+0.5))':h='max(${th},2*trunc(ih*${k}/2+0.5))'${evalFrame}`
    : `scale=w='max(2,2*trunc(iw*${k}/2+0.5))':h='max(2,2*trunc(ih*${k}/2+0.5))'${evalFrame}`;
  if (!v.moving && cover) {
    const win = `crop=w=${tw}:h=${th}:x='clip(${v.fx}*iw-${tw}/2,0,iw-${tw})':y='clip(${v.fy}*ih-${th}/2,0,ih-${th})':exact=1`;
    return [`[${from}]${[...pre, scale, win, ...color, 'setsar=1'].join(',')}[${to}]`];
  }
  if (!v.moving) {
    const win = `crop=w='min(iw,${tw})':h='min(ih,${th})':x='if(gt(iw,${tw}),clip(${v.fx}*iw-${tw}/2,0,iw-${tw}),0)':y='if(gt(ih,${th}),clip(${v.fy}*ih-${th}/2,0,ih-${th}),0)':exact=1`;
    return [`[${from}]${[...pre, scale, win, ...color, `pad=${tw}:${th}:(ow-iw)/2:(oh-ih)/2:color=${TILE_COLOR}`, 'setsar=1'].join(',')}[${to}]`];
  }
  // A picture whose size changes during the piece: crop sizes and positions are fixed when a filter starts, so it is
  // laid on a tile-sized box instead, where overlay follows its size frame by frame. A camera always covers the
  // box, so its colour is done on the tile (cheaper); a screen's before, to leave the tile colour around it alone.
  // The overlay works in 4:4:4 so it places the picture to the pixel (in 4:2:0 it moves in steps of two).
  const x = `if(lte(w,W),(W-w)/2,-clip(${v.fx}*w-W/2,0,w-W))`;
  const y = `if(lte(h,H),(H-h)/2,-clip(${v.fy}*h-H/2,0,h-H))`;
  return [
    `color=c=${TILE_COLOR}:s=${tw}x${th}:r=${fps},trim=end_frame=${frames}[${id}bg]`,
    `[${from}]${[...pre, scale, ...(cover ? [] : color), 'setsar=1'].join(',')}[${id}pic]`,
    `[${id}bg][${id}pic]overlay=x='${x}':y='${y}':eval=frame:format=yuv444:eof_action=repeat,format=yuv420p${cover && color.length ? `,${color.join(',')}` : ''},setsar=1[${to}]`,
  ];
}
