import { FPS, type Canvas, type Segment, type Tile } from './planTimeline';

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
export interface Piece { frames: number; srcStart: number; offset: number; tiles: Tile[] }
export interface Chunk { index: number; startFrame: number; frames: number; pieces: Piece[] }
export interface Encoder { crf: number; preset: string }
export const ENCODER: Encoder = { crf: 20, preset: 'veryfast' };

const pictures = (tiles: Tile[]) => tiles.filter((t) => t.trackId).length;

export function planChunks(segments: Segment[], maxFrames = CHUNK_FRAMES, maxInputs = CHUNK_INPUTS): Chunk[] {
  const chunks: Chunk[] = [];
  let current: Chunk | null = null;
  let inputs = 0;
  for (const seg of segments) {
    const need = pictures(seg.tiles);
    let done = 0;
    while (done < seg.frames) {
      if (!current || current.frames >= maxFrames || (current.pieces.length > 0 && inputs + need > maxInputs)) {
        current = { index: chunks.length, startFrame: seg.startFrame + done, frames: 0, pieces: [] };
        chunks.push(current);
        inputs = 0;
      }
      const frames = Math.min(seg.frames - done, maxFrames - current.frames);
      current.pieces.push({ frames, srcStart: seg.srcStart + done / FPS, offset: seg.offset ?? 0, tiles: seg.tiles });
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

/**
 * One piece: a background of exactly `frames` frames with each tile laid over
 * it. Each picture is read from a little before the cut, put on the 30 fps
 * grid, and trimmed by frame count, so the piece is exactly as long as
 * planned whatever the file's own frame timing is. A file that ends early
 * holds its last frame; the piece never gets shorter.
 */
function pieceGraph(piece: Piece, p: number, firstInput: number, canvas: Canvas, inputFor: (trackId: string) => string): PieceGraph {
  // Where the piece starts inside its own source's files.
  const local = Math.max(0, piece.srcStart - (piece.offset ?? 0));
  const pre = Math.min(PREROLL_FRAMES, Math.floor(local * FPS + 1e-6));
  const inputArgs: string[] = [];
  const filters: string[] = [];
  let base = `bg${p}`;
  filters.push(`color=c=${BACKGROUND}:s=${canvas.w}x${canvas.h}:r=${FPS},trim=end_frame=${piece.frames}[${base}]`);
  let n = 0;
  // Tiles are drawn in the order given, so a picture-in-picture inset lands on top of the large picture.
  piece.tiles.forEach((t, k) => {
    const next = `o${p}_${k}`;
    if (!t.trackId) {
      filters.push(`[${base}]drawbox=x=${t.x}:y=${t.y}:w=${t.w}:h=${t.h}:color=${TILE_COLOR}:t=fill[${next}]`);
      base = next;
      return;
    }
    const input = inputFor(t.trackId);
    inputArgs.push(...inputOptions(input), '-ss', sec(Math.max(0, local - pre / FPS)), '-t', sec((pre + piece.frames) / FPS + 1), '-i', input);
    filters.push(`[${firstInput + n}:v:0]fps=${FPS}:start_time=0,trim=start_frame=${pre}:end_frame=${pre + piece.frames},setpts=PTS-STARTPTS,${fitFilter(t)}[t${p}_${k}]`);
    filters.push(`[${base}][t${p}_${k}]overlay=x=${t.x}:y=${t.y}:eof_action=repeat[${next}]`);
    base = next;
    n++;
  });
  return { inputArgs, filters, out: base, inputs: n };
}

/** The chunk's added layers (renderOverlays.ts): a concat list of transparent PNGs, laid over the people at (x, y). */
export interface OverlayInput { list: string; x: number; y: number }

/** The ffmpeg arguments that render one chunk to `outPath` (picture only, exactly `chunk.frames` frames). */
export function chunkArgs(chunk: Chunk, canvas: Canvas, inputFor: (trackId: string) => string, outPath: string, encoder: Encoder = ENCODER, overlay?: OverlayInput): string[] {
  const args = ['-hide_banner', '-nostdin', '-loglevel', 'error', '-nostats', '-progress', 'pipe:1', '-y'];
  const filters: string[] = [];
  const outs: string[] = [];
  let inputs = 0;
  chunk.pieces.forEach((piece, p) => {
    const g = pieceGraph(piece, p, inputs, canvas, inputFor);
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
    filters.push(`[${inputs}:v:0]format=yuva420p,fps=${FPS}:start_time=0,trim=end_frame=${chunk.frames},setpts=PTS-STARTPTS[layer]`);
    filters.push(`[people][layer]overlay=x=${overlay.x}:y=${overlay.y}:eof_action=repeat,format=yuv420p[v]`);
  } else filters.push(`${outs.join('')}concat=n=${outs.length}:v=1:a=0,format=yuv420p[v]`);
  args.push(
    '-filter_complex', filters.join(';'), '-map', '[v]', '-an',
    '-c:v', 'libx264', '-preset', encoder.preset, '-crf', String(encoder.crf), '-pix_fmt', 'yuv420p',
    '-r', String(FPS), '-fps_mode', 'cfr', '-g', String(FPS * 2), '-video_track_timescale', '15360',
    '-frames:v', String(chunk.frames), '-f', 'mp4', outPath,
  );
  return args;
}

/** The concat-demuxer list that joins the chunk files in order. Each entry states its length, so the join never depends on what a container reports. */
export function concatList(files: Array<{ path: string; frames: number }>): string {
  return files.map((f) => `file '${f.path.replace(/'/g, "'\\''")}'\nduration ${sec(f.frames / FPS)}`).join('\n');
}
