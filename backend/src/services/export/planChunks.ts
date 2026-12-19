import { FPS, type Canvas, type Segment, type Tile } from './planTimeline';
import type { TransitionPiece, TransitionSide } from './planTransitions';
import { backgroundGraph, backgroundOf } from './backgroundFilter';
import { hasPicture, pictureFilters } from './pictureFilter';
import { tileOverlay } from './tileMotion';
import { maskedTile } from './maskFilter';
import { isPlain, rateOf, srcAtFrame, timingKeys, type Timing } from './timing';
import { stillFilters } from './stillGraph';
import { containerArgs, containerOf, pixFmtOf, videoCodecArgs, type Encoder } from './codecs';

/**
 * The second half of the export planner: the frame-exact timeline is cut into
 * chunks, and each chunk becomes one ffmpeg command that writes a picture-only
 * file in the export's container (MP4 for H.264 and HEVC, MOV for ProRes, WebM for VP9). Pure, no I/O (checked by __checks__/export-plan.check.ts).
 *
 * Why chunks: a two-hour edit with hundreds of cuts would otherwise be one
 * filtergraph with over a thousand inputs. A chunk is at most two minutes of
 * the edit and a handful of inputs, so every command is small, memory stays
 * flat, a failed or interrupted export continues from its last finished
 * chunk, and the chunks are joined at the end without encoding again.
 *
 * Speed, reverse and freeze frames (timing.ts): a piece at another speed reads that much more (or less)
 * footage and puts it back on the 30 fps grid; a reversed piece is read forwards and turned round after it
 * is scaled to its tile (ffmpeg's reverse keeps every frame in memory, so reversed pieces are at most
 * REVERSE_FRAMES long); a freeze frame reads one frame and repeats it.
 */

/** Edited frames per chunk at most (two minutes). */
export const CHUNK_FRAMES = 120 * FPS;
/** Files one ffmpeg command opens at most. */
export const CHUNK_INPUTS = 24;
/** Frames decoded before the cut and thrown away, so a cut never starts on a decoder's first, unsettled frames. */
const PREROLL_FRAMES = 15;
export const BACKGROUND = '0x121316';
export const TILE_COLOR = '0x2B2E33';
/** The longest reversed piece (two seconds): ffmpeg's reverse holds the piece's frames in memory, at tile size. */
export const REVERSE_FRAMES = 2 * FPS;

/** `srcStart` is on the source axis; the files are read from `srcStart - offset` (planTimeline.ts Segment). */
export interface Piece extends Timing { frames: number; srcStart: number; offset: number; tiles: Tile[]; /** A transition, drawn whole from its two sides (planTransitions.ts). */ transition?: TransitionPiece }
/** `fps`: the frame rate the chunk is rendered at; absent for 30 (FPS). */
export interface Chunk { index: number; startFrame: number; frames: number; pieces: Piece[]; fps?: number }
export type { Encoder } from './codecs';
export const ENCODER: Encoder = { crf: 20, preset: 'veryfast' };

const pictures = (tiles: Tile[]) => tiles.filter((t) => t.trackId).length;

export function planChunks(segments: Segment[], maxFrames?: number, maxInputs = CHUNK_INPUTS, fps: number = FPS): Chunk[] {
  const chunks: Chunk[] = [];
  const most = maxFrames ?? (fps === FPS ? CHUNK_FRAMES : 120 * fps);
  let current: Chunk | null = null;
  let inputs = 0;
  for (const seg of segments) {
    const need = pictures(seg.tiles);
    let done = 0;
    while (done < seg.frames) {
      // A transition is never split: it goes whole into a chunk with room for it.
      const whole = seg.transition ? seg.frames : 1;
      if (!current || current.frames + whole > most || (current.pieces.length > 0 && inputs + need > maxInputs)) {
        current = { index: chunks.length, startFrame: seg.startFrame + done, frames: 0, pieces: [], ...(fps !== FPS ? { fps } : {}) };
        chunks.push(current);
        inputs = 0;
      }
      const frames = Math.min(seg.frames - done, most - current.frames, seg.reverse && !seg.transition ? REVERSE_FRAMES : Infinity);
      current.pieces.push({ frames, srcStart: srcAtFrame(seg, done, fps), offset: seg.offset ?? 0, tiles: seg.tiles, ...(seg.transition ? { transition: seg.transition } : {}), ...timingKeys(seg) });
      current.frames += frames;
      inputs += need;
      done += frames;
    }
  }
  return chunks;
}

const sec = (n: number) => n.toFixed(6);

/**
 * The colour matrix a picture file that names none is read with: the editor's preview rule (Chrome,
 * media/ffmpeg/ffmpeg_common.cc): BT.601 under 720 lines, else BT.709; BT.709 when the height is not known.
 * ffmpeg alone takes every such file as BT.601, so every RGB picture laid over an untagged HD camera (the added
 * layers, image tiles, the canvas colours) was converted with that matrix while players read the file as BT.709:
 * an added layer came out about 10 levels warmer than the preview. A file that names its matrix keeps it, and the
 * people's own numbers are never converted by this (it is the decoder's default, `-colorspace` before `-i`).
 */
export const untaggedMatrix = (height?: number): string => (height !== undefined && height > 0 && height < 720 ? 'smpte170m' : 'bt709');

/** Where each track's file is, and the arguments that go before its `-i`. */
interface Reader { input: (trackId: string) => string; args: (trackId: string) => string[] }

/** Options for reading a file from storage over https: give up on a read that hangs, and pick a dropped connection up again. */
export const inputOptions = (input: string): string[] => (/^https?:\/\//.test(input)
  ? ['-rw_timeout', '30000000', '-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '4']
  : []);

/** A camera is cropped to fill its tile; a shared screen is shown whole on the tile colour (the preview's object-fit rules). */
function fitFilter(t: Tile): string {
  if (t.kind === 'screen') return `scale=${t.w}:${t.h}:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=${t.w}:${t.h}:(ow-iw)/2:(oh-ih)/2:color=${TILE_COLOR},setsar=1`;
  return `scale=${t.w}:${t.h}:force_original_aspect_ratio=increase,crop=${t.w}:${t.h},setsar=1`;
}

interface PieceGraph { inputArgs: string[]; filters: string[]; out: string; inputs: number }

/**
 * An image clip's tile (stillGraph.ts): the picture read once and framed per frame; `at` is the edit's frame the
 * layer starts on. Answers false for any other tile.
 */
function stillTile(t: Tile, k: number, tag: string, input: string, inputIndex: number, frames: number, at: number, g: PieceGraph, base: string, next: string, fps: number = FPS): boolean {
  if (!t.image) return false;
  g.inputArgs.push(...inputOptions(input), '-i', input);
  g.filters.push(...stillFilters(t.image, `${inputIndex}:v:0`, `t${tag}_${k}`, `s${tag}_${k}`, frames, at, { w: t.w, h: t.h }, BACKGROUND, fps));
  g.filters.push(`[${base}][t${tag}_${k}]overlay=x=${t.x}:y=${t.y}:eof_action=repeat[${next}]`);
  return true;
}

/** What one picture stream draws: `frames` frames from `srcStart`, the first `holdBefore` and last `holdAfter` holding the edge frame. */
type Layer = Pick<TransitionSide, 'frames' | 'srcStart' | 'offset' | 'tiles'> & Partial<Pick<TransitionSide, 'holdBefore' | 'holdAfter'>> & Timing;

/**
 * How one tile reads its file for a layer with a timing (timing.ts): from where (`local`, seconds into the
 * file), how many source frames, the filter that puts them back on the grid at the layer's speed, whether to
 * turn them round, and the source moment and rate the picture settings see (a reversed piece is scaled and
 * framed before it is turned round, so they see it forwards).
 */
interface TimedRead { local: number; need: number; retime: string; turn: string; pic: { srcStart: number; rate: number } }

export function timedRead(layer: Layer, shown: number, fps: number = FPS): TimedRead {
  const before = layer.holdBefore ?? 0;
  const rate = rateOf(layer);
  const offset = layer.offset ?? 0;
  const first = srcAtFrame(layer, before, fps);
  if (rate === 0) return { local: Math.max(0, first - offset), need: 1, retime: '', turn: '', pic: { srcStart: first, rate: 0 } };
  const per = Math.abs(rate);
  // Going backwards the footage is read forwards from the lowest moment shown and turned round afterwards.
  const low = rate > 0 ? first : first - ((shown - 1) * per) / fps;
  // One spare frame, so the frame-rate step has a frame to end on.
  const need = Math.ceil((shown - 1) * per + 1e-6) + 2;
  // Output frame j shows source frame floor(j * speed): each source frame is kept when some output frame shows it and
  // placed on the first output frame that does; the frame-rate step then repeats it until the next (slow motion).
  const k = per.toFixed(6);
  const retime = per === 1 ? '' : `select='lt(ceil(n/${k}-1e-6),ceil((n+1)/${k}-1e-6))',setpts='ceil(T*${fps}/${k}-1e-6)/${fps}/TB',fps=${fps},`;
  return { local: Math.max(0, low - offset), need, retime, turn: rate < 0 ? ',reverse' : '', pic: { srcStart: low, rate: per } };
}

/**
 * Where a layer reads its pictures and the chain (after the input's own `[i:v:0]`) that gives the frames it shows,
 * before framing; every tile reads the same stretch of its own file. The background masks (backgroundMasks.ts)
 * read the same frames through it.
 */
export function layerRead(layer: Layer, fps: number = FPS): { seek: number; dur: number; chain: string } {
  const before = layer.holdBefore ?? 0;
  const after = layer.holdAfter ?? 0;
  if (isPlain(layer)) {
    const shown = Math.max(1, layer.frames - before - after);
    const wanted = layer.srcStart + before / fps - (layer.offset ?? 0);
    // A camera moved later by its sync offset (shiftedLayer) has not started yet: black until its first frame.
    const lead = wanted < 0 ? Math.min(shown, Math.round(-wanted * fps)) : 0;
    if (lead >= shown) return { seek: 0, dur: 2 / fps + 1, chain: `fps=${fps}:start_time=0,trim=end_frame=1,setpts=PTS-STARTPTS,tpad=stop=${shown - 1}:stop_mode=clone,drawbox=x=0:y=0:w=iw:h=ih:color=black:t=fill` };
    if (lead > 0) return { seek: 0, dur: (shown - lead) / fps + 1, chain: `fps=${fps}:start_time=0,trim=end_frame=${shown - lead},setpts=PTS-STARTPTS,tpad=start=${lead}:color=black` };
    const local = Math.max(0, wanted);
    const pre = Math.min(PREROLL_FRAMES, Math.floor(local * fps + 1e-6));
    return { seek: Math.max(0, local - pre / fps), dur: (pre + shown) / fps + 1, chain: `fps=${fps}:start_time=0,trim=start_frame=${pre}:end_frame=${pre + shown},setpts=PTS-STARTPTS` };
  }
  const still = rateOf(layer) === 0;
  const shown = still ? layer.frames : Math.max(1, layer.frames - before - after);
  const r = timedRead(layer, shown, fps);
  const pre = Math.min(PREROLL_FRAMES, Math.floor(r.local * fps + 1e-6));
  const take = still
    ? `trim=start_frame=${pre}:end_frame=${pre + 1},setpts=PTS-STARTPTS,tpad=stop=${layer.frames - 1}:stop_mode=clone`
    : `trim=start_frame=${pre}:end_frame=${pre + r.need},setpts=PTS-STARTPTS,${r.retime}trim=end_frame=${shown},setpts=PTS-STARTPTS`;
  return { seek: Math.max(0, r.local - pre / fps), dur: (pre + r.need) / fps + 1, chain: `fps=${fps}:start_time=0,${take}` };
}

/** The layer as one tile reads it: a camera with a sync offset (planTimeline.ts shifted) reads its file that much earlier. */
export const shiftedLayer = <L extends Layer>(layer: L, t: Tile): L => (t.shift ? { ...layer, offset: (layer.offset ?? 0) + t.shift } : layer);

/**
 * layerGraph for a layer played at another speed, backwards or held (timing.ts). Each tile: read from a little
 * before, put on the export's frame grid, take the source frames needed, retime them to the layer's speed and back onto
 * the grid, cut to the frames shown, scale and frame them, turn a reversed piece round, then hold the edge
 * frames. A freeze frame reads its one frame and repeats it for the whole layer.
 */
function timedLayerGraph(layer: Layer, tag: string, firstInput: number, canvas: Canvas, inputFor: Reader, fps: number = FPS, at = 0): PieceGraph {
  const before = layer.holdBefore ?? 0;
  const after = layer.holdAfter ?? 0;
  const still = rateOf(layer) === 0;
  const shown = still ? layer.frames : Math.max(1, layer.frames - before - after);
  const r = timedRead(layer, shown, fps);
  const read = layerRead(layer, fps);
  const hold = !still && (before > 0 || after > 0) ? `,tpad=start=${before}:stop=${Math.max(0, layer.frames - before - shown)}:start_mode=clone:stop_mode=clone` : '';
  const inputArgs: string[] = [];
  const filters: string[] = [`color=c=${BACKGROUND}:s=${canvas.w}x${canvas.h}:r=${fps},trim=end_frame=${layer.frames}[bg${tag}]`];
  let base = `bg${tag}`;
  let n = 0;
  layer.tiles.forEach((t, k) => {
    const next = `o${tag}_${k}`;
    if (!t.trackId) {
      filters.push(`[${base}]drawbox=x=${t.x}:y=${t.y}:w=${t.w}:h=${t.h}:color=${TILE_COLOR}:t=fill[${next}]`);
      base = next;
      return;
    }
    const input = inputFor.input(t.trackId);
    if (stillTile(t, k, tag, input, firstInput + n, layer.frames, at, { inputArgs, filters, out: '', inputs: 0 }, base, next, fps)) { base = next; n++; return; }
    const from = t.shift ? layerRead(shiftedLayer(layer, t), fps) : read;
    inputArgs.push(...inputFor.args(t.trackId), '-ss', sec(from.seek), '-t', sec(from.dur), '-i', input);
    filters.push(`[${firstInput + n}:v:0]${from.chain}[r${tag}_${k}]`);
    const framed = `f${tag}_${k}`;
    if (backgroundOf(t)) {
      // Background removed (backgroundFilter.ts): its mask file and image are extra inputs after this tile's own.
      const g = backgroundGraph(t, `r${tag}_${k}`, framed, r.pic.srcStart, shown, `g${tag}_${k}`, r.pic.rate, firstInput + n + 1, '', fps, layer.offset ?? 0);
      inputArgs.push(...g.inputArgs);
      filters.push(...g.filters);
      n += g.inputs;
    } else if (hasPicture(t)) filters.push(...pictureFilters(t, `r${tag}_${k}`, framed, r.pic.srcStart, shown, `q${tag}_${k}`, r.pic.rate, fps, layer.offset ?? 0));
    else filters.push(`[r${tag}_${k}]${fitFilter(t)}[${framed}]`);
    filters.push(`[${framed}]null${r.turn}${hold}[t${tag}_${k}]`);
    filters.push(...tileOverlay(t, base, maskedTile(t, filters, `t${tag}_${k}`, `sm${tag}_${k}`, fps), next, canvas, layer.srcStart, rateOf(layer), layer.frames, `k${tag}_${k}`, fps));
    base = next;
    n++;
  });
  return { inputArgs, filters, out: base, inputs: n };
}

/**
 * One picture stream: a background of exactly `frames` frames with each tile
 * laid over it. Each picture is read from a little before where it starts, put
 * on the 30 fps grid, and trimmed by frame count, so the stream is exactly as
 * long as planned whatever the file's own frame timing is. A file that ends
 * early holds its last frame; the stream never gets shorter.
 */
function layerGraph(layer: Layer, tag: string, firstInput: number, canvas: Canvas, inputFor: Reader, fps: number, at = 0): PieceGraph {
  if (!isPlain(layer)) return timedLayerGraph(layer, tag, firstInput, canvas, inputFor, fps, at);
  const before = layer.holdBefore ?? 0;
  const after = layer.holdAfter ?? 0;
  const shown = Math.max(1, layer.frames - before - after);
  // Where the stream starts inside its own source's files.
  const r = layerRead(layer, fps);
  const hold = before > 0 || after > 0 ? `tpad=start=${before}:stop=${Math.max(0, layer.frames - before - shown)}:start_mode=clone:stop_mode=clone,` : '';
  const inputArgs: string[] = [];
  const filters: string[] = [];
  let base = `bg${tag}`;
  filters.push(`color=c=${BACKGROUND}:s=${canvas.w}x${canvas.h}:r=${fps},trim=end_frame=${layer.frames}[${base}]`);
  let n = 0;
  // Tiles are drawn in the order given, so a picture-in-picture inset lands on top of the large picture.
  layer.tiles.forEach((t, k) => {
    const next = `o${tag}_${k}`;
    if (!t.trackId) {
      filters.push(`[${base}]drawbox=x=${t.x}:y=${t.y}:w=${t.w}:h=${t.h}:color=${TILE_COLOR}:t=fill[${next}]`);
      base = next;
      return;
    }
    const input = inputFor.input(t.trackId);
    if (stillTile(t, k, tag, input, firstInput + n, layer.frames, at, { inputArgs, filters, out: '', inputs: 0 }, base, next, fps)) { base = next; n++; return; }
    const from = t.shift ? layerRead(shiftedLayer(layer, t), fps) : r;
    inputArgs.push(...inputFor.args(t.trackId), '-ss', sec(from.seek), '-t', sec(from.dur), '-i', input);
    const read = `[${firstInput + n}:v:0]${from.chain},${hold}`;
    // Background removed (backgroundFilter.ts; its mask file and image are extra inputs after this tile's own);
    // colour, framing or a punch-in (pictureFilter.ts); otherwise the plain fill or fit.
    if (backgroundOf(t)) {
      const g = backgroundGraph(t, `p${tag}_${k}`, `t${tag}_${k}`, layer.srcStart, layer.frames, `g${tag}_${k}`, 1, firstInput + n + 1, hold, fps, layer.offset ?? 0);
      filters.push(`${read}null[p${tag}_${k}]`, ...g.filters);
      inputArgs.push(...g.inputArgs);
      n += g.inputs;
    } else if (hasPicture(t)) filters.push(`${read}null[p${tag}_${k}]`, ...pictureFilters(t, `p${tag}_${k}`, `t${tag}_${k}`, layer.srcStart, layer.frames, `q${tag}_${k}`, 1, fps, layer.offset ?? 0));
    else filters.push(`${read}${fitFilter(t)}[t${tag}_${k}]`);
    filters.push(...tileOverlay(t, base, maskedTile(t, filters, `t${tag}_${k}`, `sm${tag}_${k}`, fps), next, canvas, layer.srcStart, 1, layer.frames, `k${tag}_${k}`, fps));
    base = next;
    n++;
  });
  return { inputArgs, filters, out: base, inputs: n };
}

/** ffmpeg xfade's name for each transition that shows both sides (its progress is the preview's `mix`, lib/edit/transitions.ts). */
const XFADE: Record<string, string> = { dissolve: 'fade', push: 'slideleft', wipe: 'wipeleft' };

/**
 * A transition: its two sides drawn as whole canvases, then blended. Dissolve, push and wipe are ffmpeg xfade over
 * the whole window; a dip fades side A out to the colour over its frames and side B in from it (ffmpeg fade's factor
 * per frame is the preview's `level`).
 */
function transitionGraph(t: TransitionPiece, p: number, firstInput: number, canvas: Canvas, inputFor: Reader, fps: number, frames: number, at = 0): PieceGraph {
  const a = layerGraph(t.a, `${p}a`, firstInput, canvas, inputFor, fps, at);
  // Side B of a dip follows side A; for the others both sides cover the whole window.
  const b = layerGraph(t.b, `${p}b`, firstInput + a.inputs, canvas, inputFor, fps, XFADE[t.kind] ? at : at + t.halfFrames);
  const filters = [...a.filters, ...b.filters];
  // A transition cut by the edge of an exported range (planRange.ts): drawn whole, then only its frames in the range kept.
  const skip = t.skip ?? 0;
  const part = skip > 0 || frames < 2 * t.halfFrames;
  const out = part ? `x${p}w` : `x${p}`;
  const xfade = XFADE[t.kind];
  if (xfade === 'fade') {
    // A dissolve mixes the sides as pictures, the way the preview does (TransitionLayer.tsx draws each side, then mixes
    // them on a canvas): each side to RGB first, then mixed, then back. Mixing the YUV numbers is the same for a legal
    // picture, but not for one with values outside the legal range (a camera's super-whites, Chrome's test camera), where
    // the player clips each side before it could be mixed.
    filters.push(`[${a.out}]format=gbrp[${out}ra]`, `[${b.out}]format=gbrp[${out}rb]`);
    filters.push(`[${out}ra][${out}rb]xfade=transition=fade:duration=${sec((2 * t.halfFrames) / fps)}:offset=0,format=yuv420p[${out}]`);
  } else if (xfade) filters.push(`[${a.out}][${b.out}]xfade=transition=${xfade}:duration=${sec((2 * t.halfFrames) / fps)}:offset=0[${out}]`);
  else {
    const color = t.kind === 'white' ? 'white' : 'black';
    filters.push(`[${a.out}]fade=t=out:start_frame=0:nb_frames=${t.halfFrames}:color=${color}[${out}a]`);
    filters.push(`[${b.out}]fade=t=in:start_frame=0:nb_frames=${t.halfFrames}:color=${color}[${out}b]`);
    filters.push(`[${out}a][${out}b]concat=n=2:v=1:a=0[${out}]`);
  }
  if (part) filters.push(`[${out}]trim=start_frame=${skip}:end_frame=${skip + frames},setpts=PTS-STARTPTS[x${p}]`);
  return { inputArgs: [...a.inputArgs, ...b.inputArgs], filters, out: `x${p}`, inputs: a.inputs + b.inputs };
}

/** `at`: the edit's frame the piece starts on (image clips frame each frame by it). */
function pieceGraph(piece: Piece, p: number, firstInput: number, canvas: Canvas, inputFor: Reader, fps: number, at = 0): PieceGraph {
  return piece.transition ? transitionGraph(piece.transition, p, firstInput, canvas, inputFor, fps, piece.frames, at) : layerGraph(piece, String(p), firstInput, canvas, inputFor, fps, at);
}

/** The chunk's added layers (renderOverlays.ts): a concat list of transparent PNGs, laid over the people at (x, y). */
export interface OverlayInput { list: string; x: number; y: number }

/**
 * The ffmpeg arguments that render one chunk to `outPath` (picture only, exactly `chunk.frames` frames).
 * `heightOf`: each track's picture height, for the matrix of a file that names none (untaggedMatrix).
 */
export function chunkArgs(chunk: Chunk, canvas: Canvas, pathOf: (trackId: string) => string, outPath: string, encoder: Encoder = ENCODER, overlay?: OverlayInput, heightOf?: (trackId: string) => number | undefined): string[] {
  const inputFor: Reader = { input: pathOf, args: (id) => [...inputOptions(pathOf(id)), '-colorspace', untaggedMatrix(heightOf?.(id))] };
  const args = ['-hide_banner', '-nostdin', '-loglevel', 'error', '-nostats', '-progress', 'pipe:1', '-y'];
  const filters: string[] = [];
  const outs: string[] = [];
  let inputs = 0;
  const fps = chunk.fps ?? FPS;
  const pix = pixFmtOf(encoder.codec, encoder.quality);
  let at = chunk.startFrame;
  chunk.pieces.forEach((piece, p) => {
    const g = pieceGraph(piece, p, inputs, canvas, inputFor, fps, at);
    at += piece.frames;
    args.push(...g.inputArgs);
    filters.push(...g.filters);
    outs.push(`[${g.out}]`);
    inputs += g.inputs;
  });
  if (overlay) {
    // Each PNG is held for its frames by the list; put on the 30 fps grid and cut to the chunk's length, it lands on exactly the planned frames.
    // It is converted to the blend's pixel format once per image, before the frame rate repeats it: converting after
    // took 18 s for a 3600-frame chunk with a full-canvas layer against 7 s (5.8 s with no layer at all).
    args.push('-f', 'concat', '-safe', '0', '-i', overlay.list);
    filters.push(`${outs.join('')}concat=n=${outs.length}:v=1:a=0[people]`);
    filters.push(`[${inputs}:v:0]format=yuva420p,fps=${fps}:start_time=0,trim=end_frame=${chunk.frames},setpts=PTS-STARTPTS[layer]`);
    filters.push(`[people][layer]overlay=x=${overlay.x}:y=${overlay.y}:eof_action=repeat,format=${pix}[v]`);
  } else filters.push(`${outs.join('')}concat=n=${outs.length}:v=1:a=0,format=${pix}[v]`);
  // The chunk is in the finished file's own container (codecs.ts), so the join copies it as it is.
  args.push(
    '-filter_complex', filters.join(';'), '-map', '[v]', '-an', ...videoCodecArgs(encoder, fps),
    '-r', String(fps), '-fps_mode', 'cfr', '-frames:v', String(chunk.frames), ...containerArgs(containerOf(encoder.codec)), outPath,
  );
  return args;
}

/** The concat-demuxer list that joins the chunk files in order. Each entry states its length, so the join never depends on what a container reports. */
export function concatList(files: Array<{ path: string; frames: number }>, fps: number = FPS): string {
  return files.map((f) => `file '${f.path.replace(/'/g, "'\\''")}'\nduration ${sec(f.frames / fps)}`).join('\n');
}
