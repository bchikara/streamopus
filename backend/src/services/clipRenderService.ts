import fs from 'fs';
import path from 'path';
import os from 'os';
import { execFile, spawn } from 'child_process';
import { promisify } from 'util';
import { v4 as uuidv4 } from 'uuid';
import { logger } from '../utils/logger';
import { ASPECTS, type AspectId } from '../utils/platformFormats';
import type { CropKey } from '../utils/clipFollow';
import type { ZoomMoment } from '../utils/clipZoom';
import { logoFilter, musicGraph, zoomFilter } from './clipExtrasGraph';
import type { FrameKey } from '../utils/autoFrame';
import { frameCropOffsets } from './clipAutoFrame/filter';
import { ffArgs } from '../utils/ffmpegInput';
import { attemptKillOptions, attemptSignal } from './jobAttempt';
import { colourArgs, colourFilter, colourMovflags, probeColour, withColour, type VideoColour } from './media/colourTags';

// No shell: paths and file names are arguments, never parsed as commands.
const execFileAsync = promisify(execFile);

/**
 * Cuts a short-form clip out of a source recording.
 *
 * Reference: Opus Clip / Descript's clip export — the cut is re-encoded, not
 * stream-copied, because a keyframe-aligned copy would slide the start by up to
 * a GOP (~2s at our capture settings). A clip that begins a beat late loses the
 * hook the detector selected it for, so paying the encode is the point.
 *
 * Framing is the person's fixed crop (`cropBias`), or, with Follow the speaker,
 * crop keyframes (utils/clipFollow.ts) computed from who talks when and where
 * they sit. The keys become one ffmpeg expression for the crop's x, the same
 * smoothstep curve the review preview plays, so the preview is the file.
 *
 * Animated captions (Submagic / Opus Clip style) are an ASS file made for the
 * output size and burned by libass at the end of the same filter chain, so a
 * captioned clip is still one encode.
 */

export const RENDERER_VERSION = 'clip-render-1';

/** Shape made when none is asked for: 1080x1920 (Shorts / Reels / TikTok). */
const DEFAULT_ASPECT: AspectId = '9:16';

/** Encode settings: veryfast keeps even a 10-minute clip within its timeout (renderTimeoutMs). */
const VIDEO_CRF = 20;
const VIDEO_PRESET = 'veryfast';
const AUDIO_BITRATE = '128k';

export interface RenderClipParams {
  /** Local path to the source media, already pulled out of R2. */
  sourcePath: string;
  startSec: number;
  endSec: number;
  /**
   * Horizontal position of the crop window, 0 = flush left, 0.5 = centered,
   * 1 = flush right. Anything outside [0,1] is clamped.
   */
  cropBias?: number;
  /** Output shape (utils/platformFormats): 9:16 1080x1920, 1:1 1080x1080, 4:5 1080x1350, 16:9 1920x1080. */
  aspect?: AspectId;
  /** Follow the speaker: [CLIP seconds, crop position] (utils/clipFollow clipKeys); replaces cropBias when it moves. */
  followKeys?: ReadonlyArray<CropKey>;
  /** Auto-frame faces: [CLIP seconds, crop x, crop y] (utils/autoFrame clipFrameKeys); replaces cropBias and followKeys when given. */
  frameKeys?: ReadonlyArray<FrameKey>;
  /** Share of this cut done, 0..1, a few times a second. */
  onProgress?: (fraction: number) => void;
  /** An ASS file (utils/clipCaptions buildAss) burned in after the crop, in the same pass. */
  captionsPath?: string;
  /** The trial's "Made with Cue" label (utils/clipBadge.ts), an ASS file in the captions' folder, burned last. */
  badgePath?: string;
  /** Hook, end card, auto-zoom and music (utils/clipExtras.ts); absent: the plain cut, the same graph as before extras existed. */
  extras?: RenderExtras;
  /** The source's colour tags (media/colourTags.ts), kept on the clip; renderClip reads them when not given. */
  colour?: VideoColour;
}

/** The extras of one shape, ready to render (services/clipExtrasPrep.ts makes them). */
export interface RenderExtras {
  /** Punch-in zooms, CLIP seconds; empty: none. */
  zoom?: ReadonlyArray<ZoomMoment>;
  /** ASS of the hook title and end card (services/clipExtrasGraph cardsAss), in the captions' folder. */
  cardsPath?: string;
  /** The brand logo picture shown on the end card from `fromSec`. */
  logo?: { path: string; fromSec: number };
  /** A music bed: a local sound file, its level 0..1, ducked under the voice or not. */
  music?: { path: string; level: number; duck: boolean };
  /** The source has sound of its own (a voice to mix the music under). */
  voice?: boolean;
}

/** Fixed part of a render's time limit, and the encode time allowed per second of clip (slow CPUs, 1080x1920). */
const RENDER_BASE_MS = 120_000;
const RENDER_MS_PER_SEC = 4_000;

/** How long one shape of a clip this long may take to cut: 5 min at least, about 42 min for 10 min. */
export function renderTimeoutMs(lengthSec: number): number {
  return Math.max(300_000, RENDER_BASE_MS + Math.max(0, lengthSec) * RENDER_MS_PER_SEC);
}

/**
 * Shortest output we treat as a real cut. Below this the render produced
 * headers and little else.
 */
const MIN_USABLE_SEC = 0.5;

export interface RenderedClip {
  outputPath: string;
  durationSec: number;
  size: number;
  width: number;
  height: number;
  aspect: AspectId;
}

/**
 * Builds the crop+scale filter for a cut in one shape (9:16 by default).
 *
 * Two cases, and the second is the one that bites: a source NARROWER than the shape
 * (a portrait phone capture, or a screen share cropped oddly) has no horizontal
 * slack to crop, so cropping by width would fail. There we crop height instead
 * and accept the full width.
 */
export function buildCropFilter(
  cropBias = 0.5, aspect: AspectId = DEFAULT_ASPECT, followKeys: ReadonlyArray<CropKey> = [], frameKeys: ReadonlyArray<FrameKey> = [],
): string {
  const bias = Math.min(Math.max(cropBias, 0), 1);
  const { width, height } = ASPECTS[aspect];
  const moving = followExpression(followKeys);

  // ih*w/h is the widest window of the shape the source height allows. When that
  // exceeds the source width the input is already narrower than the shape, so the
  // min() falls back to full width and we crop vertically instead.
  //
  // The commas MUST be escaped: inside a filtergraph an unescaped comma ends
  // the current filter, so `min(iw,ih*9/16)` parses as a filter named
  // `min(iw` followed by garbage. ffmpeg fails with "No such filter".
  const cropW = `min(iw\\,ih*${width}/${height})`;
  const cropH = `min(ih\\,iw*${height}/${width})`;

  // Offset the window by the bias across whatever slack exists. With no slack
  // (iw - cropW == 0) this is 0 regardless of bias, which is correct.
  // Auto-frame faces moves the window on both axes (services/clipAutoFrame/filter.ts).
  const framed = frameKeys.length ? frameCropOffsets(frameKeys, cropW, cropH) : null;
  const x = framed?.x ?? `(iw-${cropW})*${moving ?? bias.toFixed(4)}`;
  const y = framed?.y ?? `(ih-${cropH})/2`;

  return [
    `crop=${cropW}:${cropH}:${x}:${y}`,
    `scale=${width}:${height}:force_original_aspect_ratio=increase`,
    `crop=${width}:${height}`,
    // Odd dimensions are fatal for yuv420p; this is cheap insurance.
    'setsar=1',
  ].join(',');
}

/** libass burn of a captions file in ffmpeg's working folder; the name is checked, never escaped. */
export function captionFilter(captionsPath: string): string {
  const name = path.basename(captionsPath);
  if (!/^[A-Za-z0-9._-]+\.ass$/.test(name)) throw new Error(`Captions file name not allowed: ${name}`);
  return `ass=${name}`;
}

const n4 = (n: number): string => (Math.round(n * 10000) / 10000).toString();

/**
 * The crop position over time as an ffmpeg expression of `t` (clip seconds):
 * the first position plus, for every move, its size times smoothstep of how
 * far through the move `t` is. A flat sum rather than nested ifs, so a long
 * clip with many moves stays shallow. Commas escaped for the filtergraph.
 * Null when the keys never move (the fixed crop is used).
 */
export function followExpression(keys: ReadonlyArray<CropKey>): string | null {
  if (keys.length < 2) return null;
  const terms: string[] = [];
  for (let i = 0; i < keys.length - 1; i++) {
    const [t0, b0] = keys[i];
    const [t1, b1] = keys[i + 1];
    const delta = b1 - b0;
    if (Math.abs(delta) < 1e-4) continue;
    if (!(t1 > t0)) { terms.push(`${n4(delta)}*gte(t\\,${n4(t0)})`); continue; }
    const u = `clip((t-${n4(t0)})/${n4(t1 - t0)}\\,0\\,1)`;
    terms.push(`${n4(delta)}*${u}*${u}*(3-2*${u})`);
  }
  if (terms.length === 0) return null;
  const clamp01 = (e: string): string => `clip(${e}\\,0\\,1)`;
  return clamp01([n4(keys[0][1]), ...terms].join('+'));
}

/**
 * Runs ffmpeg with `-progress` so a long cut can report how far it is.
 * Kills it at `timeoutMs`, or when the job run it belongs to times out
 * (services/jobAttempt.ts); rejects with the last lines it printed.
 */
export function runFfmpeg(args: string[], durationSec: number, timeoutMs: number, onProgress?: (f: number) => void, cwd?: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const signal = attemptSignal();
    if (signal?.aborted) { reject(signal.reason instanceof Error ? signal.reason : new Error('cancelled')); return; }
    const child = spawn('ffmpeg', ffArgs('ffmpeg', ['-progress', 'pipe:1', '-nostats', ...args]), { stdio: ['ignore', 'pipe', 'pipe'], ...(cwd ? { cwd } : {}), ...attemptKillOptions() });
    let err = '';
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, timeoutMs);
    child.stderr.on('data', (d: Buffer) => { err = (err + d.toString()).slice(-4000); });
    child.stdout.on('data', (d: Buffer) => {
      const m = /out_time_(?:us|ms)=(\d+)/.exec(d.toString().split('\n').reverse().join('\n'));
      if (m && onProgress && durationSec > 0) onProgress(Math.min(1, Number(m[1]) / 1e6 / durationSec));
    });
    child.once('error', (e) => { clearTimeout(timer); reject(signal?.aborted && signal.reason instanceof Error ? signal.reason : e); });
    child.once('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else if (signal?.aborted) reject(signal.reason instanceof Error ? signal.reason : new Error('cancelled'));
      else reject(new Error(timedOut ? `timed out after ${Math.round(timeoutMs / 1000)}s` : `exit ${code}: ${err.trim().split('\n').slice(-3).join(' | ')}`));
    });
  });
}

/**
 * Duration of a rendered file in seconds, or null when ffprobe itself failed.
 *
 * null and 0 are deliberately different: 0 means "ffprobe read the file and it
 * holds no media", null means "we could not measure it". Collapsing them would
 * report an environment problem as an empty clip and send whoever debugs it
 * looking at the cut window instead of their ffmpeg install.
 */
async function probeDuration(filePath: string): Promise<number | null> {
  try {
    const { stdout } = await execFileAsync('ffprobe', ffArgs('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', filePath]));
    const parsed = parseFloat(stdout.trim());
    return Number.isFinite(parsed) ? parsed : 0;
  } catch (error) {
    logger.warn('Could not probe rendered clip duration', { filePath, error: (error as Error).message });
    return null;
  }
}

/**
 * Confirms ffmpeg actually produced the media we asked for.
 *
 * Exists because ffmpeg's exit code is not enough: a cut starting past the end
 * of the source exits 0 having written a valid MP4 with no frames, and that
 * file would otherwise be uploaded and offered to the user as a ready clip.
 * Throws (after removing the file) rather than returning a flag, so no caller
 * can forget to check.
 */
export async function assertUsableOutput(outputPath: string, requestedSec: number): Promise<void> {
  if (!fs.existsSync(outputPath)) {
    throw new Error('ffmpeg reported success but produced no file');
  }
  if (fs.statSync(outputPath).size === 0) {
    fs.unlinkSync(outputPath);
    throw new Error('ffmpeg produced an empty file');
  }

  const actualDuration = await probeDuration(outputPath);
  if (actualDuration === null) return; // unmeasurable, not provably bad

  if (actualDuration < Math.min(MIN_USABLE_SEC, requestedSec * 0.5)) {
    fs.unlinkSync(outputPath);
    throw new Error(
      `Rendered clip is empty (${actualDuration.toFixed(2)}s of a requested ${requestedSec.toFixed(2)}s) — ` +
      'the cut window is probably past the end of the source',
    );
  }
}

export interface RenderPlan {
  args: string[];
  /** ffmpeg's working folder: where the ASS files are, so they are named, never escaped. */
  cwd?: string;
  captioned: boolean;
  /** Which extras made it into the graph, for the log. */
  extras: string[];
}

/** The ASS files to burn (they must share a folder) and the folder ffmpeg runs in. */
function assFiles(params: RenderClipParams): { files: string[]; cwd?: string } {
  const files = [params.captionsPath, params.extras?.cardsPath, params.badgePath].filter((f): f is string => Boolean(f && fs.existsSync(f)));
  if (!files.length) return { files };
  const cwd = path.dirname(files[0]);
  if (files.some((f) => path.dirname(f) !== cwd)) throw new Error('Captions and cards must be in one folder');
  return { files, cwd };
}

/** The picture's filter chain: crop (fixed, following or auto-framed), then zoom, captions, hook and end card. */
function videoChain(params: RenderClipParams, aspect: AspectId, ass: string[]): string {
  const keys = params.followKeys ?? [];
  const frames = params.frameKeys ?? [];
  const parts = [buildCropFilter(params.cropBias, aspect, keys, frames)];
  // Zoom works on the framed picture: after an auto-frame crop the face is already centred, so it zooms on the middle.
  const anchor = frames.length ? '0.5000' : followExpression(keys) ?? Math.min(Math.max(params.cropBias ?? 0.5, 0), 1).toFixed(4);
  const zoom = params.extras?.zoom?.length ? zoomFilter(params.extras.zoom, ASPECTS[aspect], anchor) : null;
  if (zoom) parts.push(zoom);
  for (const file of ass) parts.push(captionFilter(file));
  return parts.join(',');
}

/**
 * The ffmpeg arguments of one cut. With no extras this is exactly the plain
 * cut (`-vf` crop and captions), byte for byte what it was before extras
 * existed; a logo or music needs a second input, so those use one
 * `-filter_complex` graph with the picture and the sound mapped from it.
 */
export function buildRenderArgs(params: RenderClipParams, aspect: AspectId, outputPath: string): RenderPlan {
  const durationSec = params.endSec - params.startSec;
  const ex = params.extras;
  const { files, cwd } = assFiles(params);
  const tag = colourFilter(params.colour);
  const chain = videoChain(params, aspect, files);
  const head = ['-hide_banner', '-loglevel', 'error', '-y', '-ss', params.startSec.toFixed(3), '-i', params.sourcePath];
  const tail = [
    '-c:v', 'libx264', '-crf', String(VIDEO_CRF), '-preset', String(VIDEO_PRESET), '-pix_fmt', 'yuv420p', ...colourArgs(params.colour),
    '-c:a', 'aac', '-b:a', String(AUDIO_BITRATE),
    // faststart puts the moov atom first so the clip streams without a full
    // download — it plays in a browser preview immediately.
    '-movflags', colourMovflags(params.colour),
    outputPath,
  ];
  const used = [ex?.zoom?.length ? 'zoom' : '', ex?.cardsPath && files.includes(ex.cardsPath) ? 'cards' : '', ex?.logo ? 'logo' : '', ex?.music ? 'music' : ''].filter(Boolean);
  const captioned = Boolean(params.captionsPath && files.includes(params.captionsPath));
  if (!ex?.logo && !ex?.music) {
    return { args: [...head, '-t', durationSec.toFixed(3), '-vf', withColour(chain, params.colour), ...tail], cwd, captioned, extras: used };
  }
  const inputs: string[] = [];
  let next = 1;
  const musicInput = ex.music ? next++ : -1;
  if (ex.music) inputs.push('-stream_loop', '-1', '-i', ex.music.path);
  const logoInput = ex.logo ? next++ : -1;
  if (ex.logo) inputs.push('-loop', '1', '-i', ex.logo.path);
  const graph = [ex.logo
    ? `[0:v]${chain}[base];${logoFilter(logoInput, 'base', tag ? 'vlogo' : 'vout', ASPECTS[aspect], ex.logo.fromSec)}${tag ? `;[vlogo]${tag}[vout]` : ''}`
    : `[0:v]${withColour(chain, params.colour)}[vout]`];
  if (ex.music) graph.push(musicGraph({ musicInput, level: ex.music.level, duck: ex.music.duck, lengthSec: durationSec, voice: ex.voice !== false }));
  const args = [
    ...head, ...inputs, '-t', durationSec.toFixed(3),
    '-filter_complex', graph.join(';'), '-map', '[vout]', '-map', ex.music ? '[aout]' : '0:a?',
    ...tail,
  ];
  return { args, cwd, captioned, extras: used };
}

/**
 * Cuts [startSec, endSec) out of `sourcePath` and writes an MP4 in the asked shape.
 *
 * `-ss` before `-i` seeks the input (fast), and because we re-encode, the cut
 * still lands on the exact frame rather than the previous keyframe.
 */
export async function renderClip(params: RenderClipParams): Promise<RenderedClip> {
  const { sourcePath, startSec, endSec } = params;
  const aspect = params.aspect ?? DEFAULT_ASPECT;

  if (!fs.existsSync(sourcePath)) {
    throw new Error(`Clip source not found: ${sourcePath}`);
  }
  const durationSec = endSec - startSec;
  if (!(durationSec > 0)) {
    throw new Error(`Clip duration must be positive (got ${durationSec}s)`);
  }

  const outDir = path.join(os.tmpdir(), 'cue-clips');
  fs.mkdirSync(outDir, { recursive: true });
  const outputPath = path.join(outDir, `clip_${uuidv4()}_${aspect.replace(':', 'x')}.mp4`);

  const colour = params.colour ?? await probeColour(sourcePath);
  const plan = buildRenderArgs({ ...params, ...(colour ? { colour } : {}) }, aspect, outputPath);
  const startedAt = Date.now();
  try {
    await runFfmpeg(plan.args, durationSec, renderTimeoutMs(durationSec), params.onProgress, plan.cwd);
  } catch (error) {
    // Don't leave a half-written file behind to be mistaken for a good render.
    if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath);
    throw new Error(`ffmpeg clip render failed: ${(error as Error).message}`);
  }

  await assertUsableOutput(outputPath, durationSec);
  const size = fs.statSync(outputPath).size;

  logger.info('Clip rendered', {
    durationSec: Number(durationSec.toFixed(2)),
    aspect,
    followed: Boolean(params.followKeys && params.followKeys.length > 1),
    autoFramed: Boolean(params.frameKeys?.length),
    captioned: Boolean(plan.captioned),
    extras: plan.extras,
    size,
    elapsedMs: Date.now() - startedAt,
  });

  return { outputPath, durationSec, size, width: ASPECTS[aspect].width, height: ASPECTS[aspect].height, aspect };
}
