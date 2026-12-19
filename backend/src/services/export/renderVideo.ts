import fs from 'fs';
import path from 'path';
import { logger } from '../../utils/logger';
import { CancelledError, probeMedia, runFfmpeg } from './ffmpegRun';
import { chunkArgs, concatList, type Chunk, type Encoder } from './planChunks';
import { FPS, type Canvas } from './planTimeline';
import { audioCodecArgs, containerArgs, containerOf, DEFAULT_CODEC, type Codec } from './codecs';

/**
 * The picture of an export: each chunk is rendered to its own file and
 * checked (it must hold exactly the planned number of frames), then the
 * chunks are joined and the sound is added without encoding again.
 *
 * A chunk file only gets its final name after it passed the check, so a file
 * with a final name is always whole: an export that was interrupted skips
 * those and renders the rest.
 */

export interface RenderContext { signal: AbortSignal; workDir: string }
export interface VideoJob {
  /** File name prefix inside the work folder, one per picture being made. */
  name: string;
  chunks: Chunk[];
  canvas: Canvas;
  inputFor: (trackId: string) => string;
  /** Each track's picture height (its probe), for the colour matrix of a file that names none (planChunks.ts untaggedMatrix). */
  heightOf?: (trackId: string) => number | undefined;
  concurrency: number;
  /** Another encoder setting than the export's (a still frame is made near-lossless). */
  encoder?: Encoder;
  /** The chunk's added layers, drawn just before the chunk is rendered (renderOverlays.ts); `onFrames` counts frames drawn. */
  overlay?: {
    prepare: (chunk: Chunk, onFrames: (frames: number) => void) => Promise<{ list: string; rect: { x: number; y: number }; files: string[] } | null>;
    drop: (made: { list: string; files: string[] } | null) => void;
  };
  /** Removed backgrounds (backgroundMasks.ts): the chunk with its tiles' mask and image files, made just before it is drawn. */
  background?: { prepare: (chunk: Chunk) => Promise<{ chunk: Chunk; files: string[] }>; drop: (files: string[]) => void };
}

const chunkPath = (ctx: RenderContext, job: VideoJob, c: Chunk) => path.join(ctx.workDir, `${job.name}_${String(c.index).padStart(5, '0')}.${containerOf(job.encoder?.codec)}`);

async function renderChunk(job: VideoJob, chunk: Chunk, ctx: RenderContext, onFrame: (frames: number) => void): Promise<void> {
  const out = chunkPath(ctx, job, chunk);
  if (fs.existsSync(out)) { onFrame(chunk.frames); return; }
  const part = `${out}.part`;
  for (let attempt = 1; ; attempt++) {
    let layer: Awaited<ReturnType<NonNullable<VideoJob['overlay']>['prepare']>> = null;
    let bg: { chunk: Chunk; files: string[] } | null = null;
    try {
      // With added layers, drawing them is the first half of the chunk's progress and ffmpeg the second.
      const half = job.overlay ? 0.5 : 0;
      if (job.overlay) layer = await job.overlay.prepare(chunk, (n) => onFrame(Math.floor(n * half)));
      const overlay = layer ? { list: layer.list, x: layer.rect.x, y: layer.rect.y } : undefined;
      bg = job.background ? await job.background.prepare(chunk) : null;
      await runFfmpeg(chunkArgs(bg?.chunk ?? chunk, job.canvas, job.inputFor, part, job.encoder, overlay, job.heightOf), { ...ctx, onFrame: (f) => onFrame(Math.min(chunk.frames, Math.floor(chunk.frames * half + f * (1 - half)))) });
      job.overlay?.drop(layer);
      if (bg) job.background?.drop(bg.files);
      const probe = await probeMedia(part, true);
      if (probe.video?.frames !== chunk.frames) throw new Error(`Chunk ${chunk.index} holds ${probe.video?.frames} frames, planned ${chunk.frames}`);
      fs.renameSync(part, out);
      onFrame(chunk.frames);
      return;
    } catch (error) {
      fs.rmSync(part, { force: true });
      job.overlay?.drop(layer);
      if (bg) job.background?.drop(bg.files);
      if (error instanceof CancelledError || attempt >= 2) throw error;
      logger.warn('Export chunk failed, trying once more', { chunk: chunk.index, error: (error as Error).message });
      onFrame(0);
    }
  }
}

/** Renders every chunk that is not on disk yet, a few at a time. Returns the chunk files in order. */
export async function renderChunks(job: VideoJob, ctx: RenderContext, onProgress?: (fraction: number) => void): Promise<Array<{ path: string; frames: number }>> {
  const total = job.chunks.reduce((sum, c) => sum + c.frames, 0);
  const done = new Map<number, number>();
  const report = () => onProgress?.([...done.values()].reduce((a, b) => a + b, 0) / Math.max(1, total));
  let next = 0;
  let failure: unknown;
  const worker = async () => {
    while (next < job.chunks.length && !failure) {
      const chunk = job.chunks[next++];
      try {
        await renderChunk(job, chunk, ctx, (frames) => { done.set(chunk.index, frames); report(); });
      } catch (error) {
        failure = failure ?? error;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(job.concurrency, job.chunks.length)) }, worker));
  if (failure) throw failure;
  return job.chunks.map((c) => ({ path: chunkPath(ctx, job, c), frames: c.frames }));
}

/**
 * Joins the chunk files, with the sound when there is one, into `outPath`. The picture is never encoded again (the
 * chunks are all one codec in the finished file's container); the AAC mix is copied into MP4 and made PCM for
 * ProRes or Opus for WebM (codecs.ts audioCodecArgs).
 */
export async function joinVideo(files: Array<{ path: string; frames: number }>, audioPath: string | null, outPath: string, ctx: RenderContext, onProgress?: (fraction: number) => void, fps: number = FPS, codec: Codec = DEFAULT_CODEC): Promise<void> {
  const listPath = `${outPath}.txt`;
  fs.writeFileSync(listPath, concatList(files, fps));
  const seconds = files.reduce((sum, f) => sum + f.frames, 0) / fps;
  const args = ['-hide_banner', '-nostdin', '-loglevel', 'error', '-nostats', '-progress', 'pipe:1', '-y', '-f', 'concat', '-safe', '0', '-i', listPath];
  if (audioPath) args.push('-i', audioPath, '-map', '0:v:0', '-map', '1:a:0');
  else args.push('-map', '0:v:0');
  args.push('-c:v', 'copy', ...(audioPath ? audioCodecArgs(codec) : []), ...(codec === 'hevc' ? ['-tag:v', 'hvc1'] : []), ...containerArgs(containerOf(codec), true), outPath);
  try {
    await runFfmpeg(args, { ...ctx, onTime: (sec) => onProgress?.(Math.min(1, sec / Math.max(0.001, seconds))) });
  } finally {
    fs.rmSync(listPath, { force: true });
  }
}

export interface Checked { frames: number; durationSec: number; audioSec?: number; width: number; height: number }

/**
 * Proof that the finished file is what was planned: every frame is there,
 * and the sound is as long as the picture. ffmpeg's exit code alone is not
 * trusted (services/takeStitchService.ts explains why). Throws otherwise.
 */
export async function assertVideo(outPath: string, totalFrames: number, canvas: Canvas, withAudio: boolean, fps: number = FPS): Promise<Checked> {
  // One frame of slack, and never less than one AAC block (21.3 ms): at 50 and 60 fps a frame is shorter than a block.
  const FRAME_SEC = Math.max(1 / fps, 1024 / 48000 + 0.001);
  const probe = await probeMedia(outPath, true);
  const v = probe.video;
  if (!v) throw new Error('The export has no picture');
  if (v.frames !== totalFrames) throw new Error(`The export holds ${v.frames} frames, planned ${totalFrames}`);
  if (v.width !== canvas.w || v.height !== canvas.h) throw new Error(`The export is ${v.width}x${v.height}, planned ${canvas.w}x${canvas.h}`);
  const planned = totalFrames / fps;
  if (withAudio) {
    const a = probe.audio;
    // AAC is stored in blocks of 1024 samples, so the sound may run up to one block (21 ms) past the last frame, never a whole frame.
    if (!a || a.durationSec < planned - 0.002 || a.durationSec > planned + FRAME_SEC) throw new Error(`The export's sound is ${a?.durationSec}s, its picture ${planned}s`);
  }
  if (probe.durationSec < planned - 0.002 || probe.durationSec > planned + FRAME_SEC) throw new Error(`The export is ${probe.durationSec}s long, planned ${planned}s`);
  return { frames: v.frames, durationSec: probe.durationSec, ...(probe.audio ? { audioSec: probe.audio.durationSec } : {}), width: v.width, height: v.height };
}
