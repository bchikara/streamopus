import type { OverlayKey } from '../../utils/keyframes';
import { tileKeysActive, tileValuesAt } from '../../utils/tileKeys';

/**
 * Keyframes on a person's tile (utils/tileKeys.ts) in the export: how the finished tile is laid on the canvas.
 * Without keyframes it is the plain overlay at the layout's place (the graph is exactly what it was). With them:
 *
 *   tile -> yuva444p -> opacity (lut, or geq when it changes) -> square pad + rotate (when turned)
 *        -> scale about its centre (eval=frame when it changes) -> overlay at the moving centre
 *
 * Every value is the preview's keyValuesAt written as an expression of the piece's clock `t`: SOURCE time is
 * `srcStart + rate * t` (a clip at another speed or reversed; rate 0 for a freeze frame). A value that holds still
 * over the piece is a plain number.
 */

/** The fields of a plan Tile this file reads (planTimeline.ts Tile). */
export interface MotionTile { kind: string; x: number; y: number; w: number; h: number; keys?: OverlayKey[] }
type Field = 'x' | 'y' | 's' | 'r' | 'o';

const num = (n: number) => (Math.round(n * 1e6) / 1e6).toString();
const FPS = 30;

function easeExpr(kind: OverlayKey['ease'], p: string): string {
  if (kind === 'in') return `${p}*${p}`;
  if (kind === 'out') return `(1-(1-${p})*(1-${p}))`;
  if (kind === 'inOut') return `if(lt(${p},0.5),2*${p}*${p},1-2*(1-${p})*(1-${p}))`;
  return p;
}

/** The keyframes that matter between two source times: the last at or before the first and the first at or after the last. */
function spanOf(keys: ReadonlyArray<OverlayKey>, lo: number, hi: number): OverlayKey[] {
  let first = 0;
  while (first < keys.length - 1 && keys[first + 1].t <= lo) first++;
  let last = keys.length - 1;
  while (last > first && keys[last - 1].t >= hi) last--;
  return keys.slice(first, last + 1);
}

/**
 * One field as an expression of `clock` (an ffmpeg variable: `t` in most filters, `T` in geq), or a number when it
 * holds still over the piece (`frames` frames from `srcStart`, `rate` source seconds per second).
 */
export function keyExpr(keys: ReadonlyArray<OverlayKey>, field: Field, srcStart: number, rate: number, frames: number, fps: number = FPS, clock = 't'): string {
  const end = srcStart + (rate * Math.max(0, frames - 1)) / fps;
  const span = spanOf(keys, Math.min(srcStart, end), Math.max(srcStart, end));
  const samples = Array.from({ length: Math.max(1, frames) }, (_, k) => tileValuesAt(keys, srcStart + (rate * k) / fps)[field]);
  if (span.length === 1 || samples.every((v) => Math.abs(v - samples[0]) < 1e-9)) return num(samples[0]);
  const s = rate === 1 ? `(${num(srcStart)}+${clock})` : `(${num(srcStart)}+${num(rate)}*${clock})`;
  let expr = num(span[span.length - 1][field]);
  for (let j = span.length - 2; j >= 0; j--) {
    const a = span[j];
    const b = span[j + 1];
    const seg = a[field] === b[field] ? num(a[field]) : `(st(1,clip((${s}-${num(a.t)})/${num(Math.max(1e-6, b.t - a.t))},0,1));${num(a[field])}+${num(b[field] - a[field])}*${easeExpr(a.ease, 'ld(1)')})`;
    expr = j === span.length - 2 ? seg : `if(lt(${s},${num(b.t)}),${seg},${expr})`;
  }
  return expr;
}

const isNumber = (e: string) => /^-?[\d.]+(e-?\d+)?$/.test(e);
const even = (n: number) => Math.max(2, Math.ceil(n / 2) * 2);

/**
 * The statements laying `[tile]` over `[base]` as `[next]`. `canvas`: the canvas size (keyframe offsets are % of it).
 * `id` keeps this tile's helper labels unique.
 */
export function tileOverlay(t: MotionTile, base: string, tile: string, next: string, canvas: { w: number; h: number }, srcStart: number, rate: number, frames: number, id: string, fps: number = FPS): string[] {
  const keys = t.kind === 'voice' ? undefined : t.keys;
  if (!keys || !tileKeysActive(keys)) return [`[${base}][${tile}]overlay=x=${t.x}:y=${t.y}:eof_action=repeat[${next}]`];
  const e = (f: Field, clock = 't') => keyExpr(keys, f, srcStart, rate, frames, fps, clock);
  const chain: string[] = ['format=yuva444p'];
  const o = e('o');
  if (!isNumber(o)) chain.push(`geq=lum='lum(X,Y)':cb='cb(X,Y)':cr='cr(X,Y)':a='alpha(X,Y)*clip(${e('o', 'T')},0,1)'`);
  else if (Number(o) < 1) chain.push(`lut=a='val*${num(Math.max(0, Number(o)))}'`);
  const r = e('r');
  let side = { w: t.w, h: t.h };
  if (!(isNumber(r) && Number(r) === 0)) {
    const d = even(Math.hypot(t.w, t.h));
    chain.push(`pad=${d}:${d}:(ow-iw)/2:(oh-ih)/2:color=black@0`, `rotate=a='(${r})*PI/180':c=none`);
    side = { w: d, h: d };
  }
  const s = e('s');
  if (!isNumber(s)) chain.push(`scale=w='max(2,2*trunc(${side.w}*(${s})/2+0.5))':h='max(2,2*trunc(${side.h}*(${s})/2+0.5))':eval=frame`);
  else if (Number(s) !== 1) chain.push(`scale=${even(side.w * Number(s))}:${even(side.h * Number(s))}`);
  const cx = `(${num(t.x + t.w / 2)}+(${e('x')})*${num(canvas.w / 100)})`;
  const cy = `(${num(t.y + t.h / 2)}+(${e('y')})*${num(canvas.h / 100)})`;
  return [
    `[${tile}]${chain.join(',')}[${id}m]`,
    `[${base}][${id}m]overlay=x='${cx}-w/2':y='${cy}-h/2':eval=frame:format=yuv444:eof_action=repeat,format=yuv420p[${next}]`,
  ];
}
