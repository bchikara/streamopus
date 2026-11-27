import { spawn } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { SEG_SIZE, steadyMask } from '../../utils/background';
import type { EditDoc } from '../../utils/editSchema';
import { backgroundOf, type BackgroundFiles } from './backgroundFilter';
import { CancelledError } from './ffmpegRun';
import { inputOptions, layerRead, type Chunk, type Piece } from './planChunks';
import type { Tile } from './planTimeline';
import { SEG_BATCH, Segmenter } from './segmenter';
import { downloadTo } from './storage';
import { ffArgs } from '../../utils/ffmpegInput';

/**
 * The files a chunk's removed backgrounds need (backgroundFilter.ts), made just before the chunk is drawn:
 * - AI: the tile's frames are read exactly as the chunk reads them (planChunks.ts layerRead: same seek, frame
 *   grid, speed and freeze), stretched to 256x256 in BT.709, segmented (segmenter.ts), steadied frame by frame
 *   in order (utils/background.ts steadyMask) and stored lossless (FFV1), one mask per frame the tile shows.
 * - Image: the stored image, copied from storage once per export.
 * A chunk's masks are deleted once it is drawn; a retried chunk makes them again.
 */

const ASSET = /^\/api\/setups\/assets\/([\w.-]+)$/;
const FRAME = SEG_SIZE * SEG_SIZE;

export interface BackgroundCtx { workDir: string; signal: AbortSignal; inputFor: (trackId: string) => string }

/** True when an edit removes someone's background (the export then prepares masks per chunk). */
export const docHasBackground = (doc: EditDoc): boolean => Object.values(doc.people).some((p) => p.camera?.bg || Object.values(p.bySource ?? {}).some((s) => s.camera?.bg));

type Layer = Parameters<typeof layerRead>[0];

/** Reads a tile's frames at 256x256 RGBA and writes their steadied masks to `out` (FFV1 in Matroska). Returns the frames made. */
async function makeMask(seg: Segmenter, layer: Layer, input: string, out: string, signal: AbortSignal, fps = 30): Promise<number> {
  const r = layerRead(layer, fps);
  const scale = `scale=${SEG_SIZE}:${SEG_SIZE}:in_color_matrix=bt709:flags=bilinear+accurate_rnd+full_chroma_int,format=rgba`;
  const read = spawn('ffmpeg', ffArgs('ffmpeg', ['-hide_banner', '-nostdin', '-loglevel', 'error', ...inputOptions(input), '-ss', r.seek.toFixed(6), '-t', r.dur.toFixed(6), '-i', input,
    '-filter_complex', `[0:v:0]${r.chain},${scale}[o]`, '-map', '[o]', '-f', 'rawvideo', 'pipe:1']), { stdio: ['ignore', 'pipe', 'pipe'] });
  const write = spawn('ffmpeg', ffArgs('ffmpeg', ['-hide_banner', '-nostdin', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'gray', '-s', `${SEG_SIZE}x${SEG_SIZE}`, '-framerate', String(fps), '-i', 'pipe:0',
    '-c:v', 'ffv1', '-f', 'matroska', out]), { stdio: ['pipe', 'ignore', 'pipe'] });
  const stop = () => { read.kill('SIGKILL'); write.kill('SIGKILL'); };
  signal.addEventListener('abort', stop, { once: true });
  const wrote = new Promise<void>((resolve, reject) => { write.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`mask encode exited ${code}`)))); write.on('error', reject); });
  let pending = Buffer.alloc(0);
  let prev: Uint8Array | null = null;
  let frames = 0;
  const flush = async (all: boolean) => {
    const n = Math.floor(pending.length / (FRAME * 4));
    if (n === 0 || (!all && n < SEG_BATCH)) return;
    const masks = await seg.segment(pending.subarray(0, n * FRAME * 4));
    pending = pending.subarray(n * FRAME * 4);
    for (let f = 0; f < n; f++) {
      prev = steadyMask(prev, new Uint8Array(masks.subarray(f * FRAME, (f + 1) * FRAME)));
      if (!write.stdin.write(prev)) await new Promise((res) => write.stdin.once('drain', res));
    }
    frames += n;
  };
  try {
    for await (const chunk of read.stdout) {
      pending = Buffer.concat([pending, chunk as Buffer]);
      await flush(false);
    }
    await flush(true);
    write.stdin.end();
    await wrote;
  } finally {
    signal.removeEventListener('abort', stop);
    if (signal.aborted) throw new CancelledError();
  }
  return frames;
}

export class BackgroundJob {
  private seg: Promise<Segmenter> | null = null;
  private readonly images = new Map<string, Promise<string>>();

  constructor(private readonly ctx: BackgroundCtx) {}

  private segmenter(): Promise<Segmenter> {
    if (!this.seg) { this.seg = Segmenter.open(this.ctx.signal); this.seg.catch(() => { this.seg = null; }); }
    return this.seg;
  }

  private image(src: string | undefined): Promise<string> | undefined {
    const m = src ? ASSET.exec(src) : null;
    if (!m) return undefined;
    let ready = this.images.get(m[1]);
    if (!ready) {
      const local = path.join(this.ctx.workDir, `bg_${m[1]}`);
      ready = fs.existsSync(local) ? Promise.resolve(local) : downloadTo(`uploads/setup-assets/${m[1]}`, local, this.ctx.signal).then(() => local);
      ready.catch(() => this.images.delete(m[1]));
      this.images.set(m[1], ready);
    }
    return ready;
  }

  private async tiles(layer: Layer, tiles: Tile[], made: string[], fps = 30): Promise<Tile[]> {
    const out: Tile[] = [];
    for (const t of tiles) {
      const bg = backgroundOf(t);
      if (!bg || !t.trackId) { out.push(t); continue; }
      const files: BackgroundFiles = {};
      const image = bg.mode === 'image' ? await this.image(bg.image)?.catch(() => undefined) : undefined;
      if (image) files.image = image;
      if (bg.method !== 'key') {
        const input = this.ctx.inputFor(t.trackId);
        const r = layerRead(layer, fps);
        const name = crypto.createHash('sha1').update(`${t.trackId}|${r.seek}|${r.dur}|${r.chain}`).digest('hex').slice(0, 16);
        const file = path.join(this.ctx.workDir, `mask_${name}.mkv`);
        if (!fs.existsSync(file)) {
          const part = `${file}.part.mkv`;
          await makeMask(await this.segmenter(), layer, input, part, this.ctx.signal, fps);
          fs.renameSync(part, file);
        }
        made.push(file);
        files.mask = file;
      }
      out.push({ ...t, bgFiles: files });
    }
    return out;
  }

  /** The chunk with each removed background's files on its tiles, and the files made for it. */
  async prepare(chunk: Chunk): Promise<{ chunk: Chunk; files: string[] }> {
    const made: string[] = [];
    const pieces: Piece[] = [];
    for (const p of chunk.pieces) {
      if (p.transition) {
        const a = { ...p.transition.a, tiles: await this.tiles(p.transition.a, p.transition.a.tiles, made, chunk.fps ?? 30) };
        const b = { ...p.transition.b, tiles: await this.tiles(p.transition.b, p.transition.b.tiles, made, chunk.fps ?? 30) };
        pieces.push({ ...p, transition: { ...p.transition, a, b } });
      } else pieces.push({ ...p, tiles: await this.tiles(p, p.tiles, made, chunk.fps ?? 30) });
    }
    return { chunk: { ...chunk, pieces }, files: made };
  }

  drop(files: string[]): void {
    for (const f of files) fs.rmSync(f, { force: true });
  }

  async close(): Promise<void> {
    const s = this.seg;
    this.seg = null;
    if (s) await (await s.catch(() => null))?.close();
  }
}
