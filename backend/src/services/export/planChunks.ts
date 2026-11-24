import { FPS, type Canvas, type Segment, type Tile } from './planTimeline';
import type { TransitionPiece, TransitionSide } from './planTransitions';
import { hasPicture, pictureFilters } from './pictureFilter';

/**
 * The second half of the export planner: the frame-exact timeline is cut into
 * chunks, and each chunk becomes one ffmpeg command that writes a picture-only
 * MP4. Pure, no I/O (checked by __checks__/export-plan.check.ts).
 *
 * Why chunks: a two-hour edit with hundreds of cuts would otherwise be one
 * filtergraph with over a thousand inputs. A chunk is at most two minutes of
 * the edit and a handful of inputs, so every command is small, memory stays
 * flat, a failed or interrupted export continues from its last finished
 * chunk, and the chunks are joined at the end without encoding again.
 */

/** Edited frames per chunk at most (two minutes). */
export const CHUNK_FRAMES = 120 * FPS;
/** Files one ffmpeg command opens at most. */
export const CHUNK_INPUTS = 24;
/** Frames decoded before the cut and thrown away, so a cut never starts on a decoder's first, unsettled frames. */
const PREROLL_FRAMES = 15;
export const BACKGROUND = '0x121316';
export const TILE_COLOR = '0x2B2E33';

/** `srcStart` is on the source axis; the files are read from `srcStart - offset` (planTimeline.ts Segment). */
export interface Piece { frames: number; srcStart: number; offset: number; tiles: Tile[]; /** A transition, drawn whole from its two sides (planTransitions.ts). */ transition?: TransitionPiece }
/** `fps`: the frame rate the chunk is rendered at; absent for 30 (FPS). */
export interface Chunk { index: number; startFrame: number; frames: number; pieces: Piece[]; fps?: number }
export interface Encoder { crf: number; preset: string }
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
      const frames = Math.min(seg.frames - done, most - current.frames);
      current.pieces.push({ frames, srcStart: seg.srcStart + done / fps, offset: seg.offset ?? 0, tiles: seg.tiles, ...(seg.transition ? { transition: seg.transition } : {}) });
      current.frames += frames;
      inputs += need;
      done += frames;
    }
  }
  return chunks;
}

const sec = (n: number) => n.toFixed(6);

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

/** What one picture stream draws: `frames` frames from `srcStart`, the first `holdBefore` and last `holdAfter` holding the edge frame. */
type Layer = Pick<TransitionSide, 'frames' | 'srcStart' | 'offset' | 'tiles'> & Partial<Pick<TransitionSide, 'holdBefore' | 'holdAfter'>>;

/**
 * One picture stream: a background of exactly `frames` frames with each tile
 * laid over it. Each picture is read from a little before where it starts, put
 * on the 30 fps grid, and trimmed by frame count, so the stream is exactly as
 * long as planned whatever the file's own frame timing is. A file that ends
 * early holds its last frame; the stream never gets shorter.
 */
function layerGraph(layer: Layer, tag: string, firstInput: number, canvas: Canvas, inputFor: (trackId: string) => string, fps: number): PieceGraph {
  const before = layer.holdBefore ?? 0;
  const after = layer.holdAfter ?? 0;
  const shown = Math.max(1, layer.frames - before - after);
  // Where the stream starts inside its own source's files.
  const local = Math.max(0, layer.srcStart + before / fps - (layer.offset ?? 0));
  const pre = Math.min(PREROLL_FRAMES, Math.floor(local * fps + 1e-6));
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
    const input = inputFor(t.trackId);
    inputArgs.push(...inputOptions(input), '-ss', sec(Math.max(0, local - pre / fps)), '-t', sec((pre + shown) / fps + 1), '-i', input);
    const read = `[${firstInput + n}:v:0]fps=${fps}:start_time=0,trim=start_frame=${pre}:end_frame=${pre + shown},setpts=PTS-STARTPTS,${hold}`;
    // Colour, framing or a punch-in (pictureFilter.ts); otherwise the plain fill or fit.
    if (hasPicture(t)) filters.push(`${read}null[p${tag}_${k}]`, ...pictureFilters(t, `p${tag}_${k}`, `t${tag}_${k}`, layer.srcStart, layer.frames, `q${tag}_${k}`, fps));
    else filters.push(`${read}${fitFilter(t)}[t${tag}_${k}]`);
    filters.push(`[${base}][t${tag}_${k}]overlay=x=${t.x}:y=${t.y}:eof_action=repeat[${next}]`);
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
function transitionGraph(t: TransitionPiece, p: number, firstInput: number, canvas: Canvas, inputFor: (trackId: string) => string, fps: number, frames: number): PieceGraph {
  const a = layerGraph(t.a, `${p}a`, firstInput, canvas, inputFor, fps);
  const b = layerGraph(t.b, `${p}b`, firstInput + a.inputs, canvas, inputFor, fps);
  const filters = [...a.filters, ...b.filters];
  // A transition cut by the edge of an exported range (planRange.ts): drawn whole, then only its frames in the range kept.
  const skip = t.skip ?? 0;
  const part = skip > 0 || frames < 2 * t.halfFrames;
  const out = part ? `x${p}w` : `x${p}`;
  const xfade = XFADE[t.kind];
  if (xfade) filters.push(`[${a.out}][${b.out}]xfade=transition=${xfade}:duration=${sec((2 * t.halfFrames) / fps)}:offset=0[${out}]`);
  else {
    const color = t.kind === 'white' ? 'white' : 'black';
    filters.push(`[${a.out}]fade=t=out:start_frame=0:nb_frames=${t.halfFrames}:color=${color}[${out}a]`);
    filters.push(`[${b.out}]fade=t=in:start_frame=0:nb_frames=${t.halfFrames}:color=${color}[${out}b]`);
    filters.push(`[${out}a][${out}b]concat=n=2:v=1:a=0[${out}]`);
  }
  if (part) filters.push(`[${out}]trim=start_frame=${skip}:end_frame=${skip + frames},setpts=PTS-STARTPTS[x${p}]`);
  return { inputArgs: [...a.inputArgs, ...b.inputArgs], filters, out: `x${p}`, inputs: a.inputs + b.inputs };
}

function pieceGraph(piece: Piece, p: number, firstInput: number, canvas: Canvas, inputFor: (trackId: string) => string, fps: number): PieceGraph {
  return piece.transition ? transitionGraph(piece.transition, p, firstInput, canvas, inputFor, fps, piece.frames) : layerGraph(piece, String(p), firstInput, canvas, inputFor, fps);
}

/** The chunk's added layers (renderOverlays.ts): a concat list of transparent PNGs, laid over the people at (x, y). */
export interface OverlayInput { list: string; x: number; y: number }

/** The ffmpeg arguments that render one chunk to `outPath` (picture only, exactly `chunk.frames` frames). */
export function chunkArgs(chunk: Chunk, canvas: Canvas, inputFor: (trackId: string) => string, outPath: string, encoder: Encoder = ENCODER, overlay?: OverlayInput): string[] {
  const args = ['-hide_banner', '-nostdin', '-loglevel', 'error', '-nostats', '-progress', 'pipe:1', '-y'];
  const filters: string[] = [];
  const outs: string[] = [];
  let inputs = 0;
  const fps = chunk.fps ?? FPS;
  chunk.pieces.forEach((piece, p) => {
    const g = pieceGraph(piece, p, inputs, canvas, inputFor, fps);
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
    filters.push(`[people][layer]overlay=x=${overlay.x}:y=${overlay.y}:eof_action=repeat,format=yuv420p[v]`);
  } else filters.push(`${outs.join('')}concat=n=${outs.length}:v=1:a=0,format=yuv420p[v]`);
  args.push(
    '-filter_complex', filters.join(';'), '-map', '[v]', '-an',
    '-c:v', 'libx264', '-preset', encoder.preset, '-crf', String(encoder.crf), '-pix_fmt', 'yuv420p',
    '-r', String(fps), '-fps_mode', 'cfr', '-g', String(fps * 2), '-video_track_timescale', '15360',
    '-frames:v', String(chunk.frames), '-f', 'mp4', outPath,
  );
  return args;
}

/** The concat-demuxer list that joins the chunk files in order. Each entry states its length, so the join never depends on what a container reports. */
export function concatList(files: Array<{ path: string; frames: number }>, fps: number = FPS): string {
  return files.map((f) => `file '${f.path.replace(/'/g, "'\\''")}'\nduration ${sec(f.frames / fps)}`).join('\n');
}
