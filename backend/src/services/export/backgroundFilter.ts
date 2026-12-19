import { EDGE, blurSigma, hexRgb, keyYuv, spillType, type PictureBackground } from '../../utils/background';
import type { Picture } from '../../utils/picture';
import { pictureFilters, type PictureTile } from './pictureFilter';

/**
 * A camera's background removed and replaced (utils/background.ts), as ffmpeg filters for one tile of one piece
 * (planChunks.ts). The tile's frames are split: one copy is the picture (colour and framing, pictureFilter.ts),
 * the other becomes the mask, which goes through the very same framing (rotate, crop, zoom, punch-in) so it
 * lands on the picture to the pixel. Then:
 *
 *   picture + mask -> alphamerge -> laid on the background (blur of the picture, a colour, an image)
 *                                   or left see-through (canvas: the tile is laid on the edit's canvas)
 *
 * Mask, green screen: chromakey on the frames in 4:4:4 (key colour given as BT.709 YUV), alphaextract; the
 * picture copy has despill. Mask, AI: the levels the segmenter made for exactly these frames (backgroundMasks.ts),
 * a 256x256 grey FFV1 file, stretched to the picture by bilinear filtering (the preview's texture filtering) and
 * turned into opacity by the smoothstep edgeAlpha. Colours and the image go to BT.709 like the picture, so a
 * colour shows as the same value the preview shows.
 */

/** Files a tile's background needs, found by the export before the chunk is drawn. */
export interface BackgroundFiles { /** AI masks for this tile's frames (grey 256x256, FFV1). */ mask?: string; /** The image, a path or link ffmpeg reads. */ image?: string }
export interface BackgroundTile extends PictureTile { bgFiles?: BackgroundFiles }

const FPS = 30;
const num = (n: number) => (Math.round(n * 1e6) / 1e6).toString();
const EXACT = 'flags=accurate_rnd+full_chroma_int';
const hex = (h: string) => `0x${h.slice(1).toUpperCase()}`;

/** The background a tile draws, when it has one (cameras only). */
export const backgroundOf = (t: PictureTile): PictureBackground | undefined => (t.kind === 'camera' ? t.picture?.bg : undefined);

/** The picture's framing alone (the mask is framed with it; it has no colour). */
export function geometryOf(p: Picture | undefined): Picture | undefined {
  if (!p) return undefined;
  const { rotate, flipH, flipV, crop, zoom, fx, fy } = p;
  return { rotate, flipH, flipV, crop, zoom, fx, fy };
}

/** edgeAlpha as an ffmpeg lut expression on 0..255 levels. */
export function edgeExpr(): string {
  const u = `clip((val/255-${num(EDGE.lo)})/${num(EDGE.hi - EDGE.lo)},0,1)`;
  return `255*${u}*${u}*(3-2*${u})+0.5`;
}

/** The chromakey and despill filters for a green or blue screen. */
export function keyFilters(bg: PictureBackground): { key: string; despill: string[] } {
  const k = bg.key;
  if (!k) return { key: '', despill: [] };
  const [y, u, v] = keyYuv(k.color);
  const yuv = `0x${[y, u, v].map((x) => x.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
  const key = `format=yuv444p,chromakey=color=${yuv}:similarity=${num(k.similarity)}:blend=${num(k.smoothness)}:yuv=1,format=yuva444p,alphaextract`;
  if (k.spill <= 0) return { key, despill: [] };
  const type = spillType(k.color);
  return {
    key,
    despill: [
      `scale=in_color_matrix=bt709:out_color_matrix=bt709:out_range=pc:${EXACT},format=gbrp`,
      `despill=type=${type}:mix=0.5:expand=0:red=0:green=${type === 'green' ? num(-k.spill) : 0}:blue=${type === 'blue' ? num(-k.spill) : 0}:brightness=0`,
      `scale=in_color_matrix=bt709:out_color_matrix=bt709:out_range=tv:${EXACT},format=yuv420p`,
    ],
  };
}

/** A tile-sized colour, in BT.709 like the picture. */
function colourSource(color: string, w: number, h: number, frames: number, label: string, fps: number = FPS): string {
  const [r, g, b] = hexRgb(color);
  return `color=c=${hex(`#${[r, g, b].map((x) => x.toString(16).padStart(2, '0')).join('')}`)}:s=${w}x${h}:r=${fps},trim=end_frame=${frames},format=rgb24,scale=out_color_matrix=bt709:out_range=tv:${EXACT},format=yuv420p,setsar=1[${label}]`;
}

export interface BackgroundGraph { inputArgs: string[]; inputs: number; filters: string[] }

/**
 * The statements that take `[from]` (the tile's frames, file size, before framing) to `[to]`, the tile with its
 * background replaced (yuva420p for `canvas`, so the overlay onto the canvas shows through). `nextInput` is the
 * number the first extra input (mask file, image) gets; `maskHold` repeats edge frames the way the picture's
 * read does (planChunks.ts), since the mask file holds only the frames read.
 */
export function backgroundGraph(t: BackgroundTile, from: string, to: string, srcStart: number, frames: number, id: string, rate: number, nextInput: number, maskHold = '', fps: number = FPS, offset = 0): BackgroundGraph {
  const bg = backgroundOf(t) as PictureBackground;
  const inputArgs: string[] = [];
  const filters: string[] = [];
  let inputs = 0;
  const keyed = bg.method === 'key';
  const k = keyFilters(bg);
  filters.push(`[${from}]split=3[${id}a][${id}b][${id}c]`);
  // The mask at the file's size: keyed from the frames, or the segmenter's levels stretched onto them.
  if (keyed) filters.push(`[${id}b]${k.key}[${id}m0]`, `[${id}c]nullsink`);
  else {
    inputArgs.push('-i', t.bgFiles?.mask ?? 'missing-mask.mkv');
    filters.push(`[${nextInput + inputs}:v:0]setpts=PTS-STARTPTS,${maskHold}format=gray[${id}raw]`);
    filters.push(`[${id}raw][${id}b]scale2ref=w=iw:h=ih:flags=bilinear[${id}up][${id}ref]`, `[${id}ref]nullsink`, `[${id}c]nullsink`);
    filters.push(`[${id}up]lut=y='${edgeExpr()}'[${id}m0]`);
    inputs++;
  }
  // The picture: despilled for a green screen, then its own colour and framing; the mask: the same framing.
  filters.push(`[${id}a]${k.despill.length ? k.despill.join(',') : 'null'}[${id}p0]`);
  filters.push(...pictureFilters(t, `${id}p0`, `${id}pic`, srcStart, frames, `${id}q`, rate, fps, offset));
  filters.push(...pictureFilters({ ...t, picture: geometryOf(t.picture) }, `${id}m0`, `${id}m1`, srcStart, frames, `${id}r`, rate, fps, offset));
  filters.push(`[${id}m1]format=gray[${id}m]`);
  const fg = `${id}fg`;
  if (bg.mode === 'blur') {
    filters.push(`[${id}pic]split[${id}s0][${id}s1]`, `[${id}s1]gblur=sigma=${num(blurSigma(bg.blur ?? 0.5, t.h))}[${id}bl]`, `[${id}s0][${id}m]alphamerge[${fg}]`);
    filters.push(`[${id}bl][${fg}]overlay=format=yuv444:eof_action=repeat,format=yuv420p[${to}]`);
    return { inputArgs, inputs, filters };
  }
  filters.push(`[${id}pic][${id}m]alphamerge[${bg.mode === 'canvas' ? to : fg}]`);
  if (bg.mode === 'canvas') return { inputArgs, inputs, filters };
  if (bg.mode === 'image' && t.bgFiles?.image) {
    inputArgs.push('-loop', '1', '-framerate', String(fps), '-t', num(frames / fps + 1), '-i', t.bgFiles.image);
    filters.push(`[${nextInput + inputs}:v:0]scale=${t.w}:${t.h}:force_original_aspect_ratio=increase:out_color_matrix=bt709:out_range=tv:${EXACT},crop=${t.w}:${t.h},format=yuv420p,fps=${fps},trim=end_frame=${frames},setpts=PTS-STARTPTS,setsar=1[${id}bg]`);
    inputs++;
  } else filters.push(colourSource(bg.mode === 'image' ? '#121316' : bg.color ?? '#121316', t.w, t.h, frames, `${id}bg`, fps));
  filters.push(`[${id}bg][${fg}]overlay=format=yuv444:eof_action=repeat,format=yuv420p[${to}]`);
  return { inputArgs, inputs, filters };
}
