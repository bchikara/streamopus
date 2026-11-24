import fs from 'fs';
import path from 'path';
import os from 'os';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { v4 as uuidv4 } from 'uuid';
import { logger } from '../utils/logger';
import { ASPECTS, type AspectId } from '../utils/platformFormats';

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
 * Framing is a deliberate center crop, NOT speaker-aware. We have no face or
 * active-speaker data, and a wrong auto-crop that confidently frames the empty
 * half of a two-person recording is worse than a predictable one the user can
 * see and correct. `cropBias` lets the sheet nudge the window; auto-framing is
 * its own slice once we have the signal to do it honestly.
 */

export const RENDERER_VERSION = 'clip-render-1';

/** Shape made when none is asked for: 1080x1920 (Shorts / Reels / TikTok). */
const DEFAULT_ASPECT: AspectId = '9:16';

/** Encode settings: veryfast keeps a 60s clip well under the job timeout. */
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
export function buildCropFilter(cropBias = 0.5, aspect: AspectId = DEFAULT_ASPECT): string {
  const bias = Math.min(Math.max(cropBias, 0), 1);
  const { width, height } = ASPECTS[aspect];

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
  const x = `(iw-${cropW})*${bias.toFixed(4)}`;
  const y = `(ih-${cropH})/2`;

  return [
    `crop=${cropW}:${cropH}:${x}:${y}`,
    `scale=${width}:${height}:force_original_aspect_ratio=increase`,
    `crop=${width}:${height}`,
    // Odd dimensions are fatal for yuv420p; this is cheap insurance.
    'setsar=1',
  ].join(',');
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
    const { stdout } = await execFileAsync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', filePath]);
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
async function assertUsableOutput(outputPath: string, requestedSec: number): Promise<void> {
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

/**
 * Cuts [startSec, endSec) out of `sourcePath` and writes an MP4 in the asked shape.
 *
 * `-ss` before `-i` seeks the input (fast), and because we re-encode, the cut
 * still lands on the exact frame rather than the previous keyframe.
 */
export async function renderClip(params: RenderClipParams): Promise<RenderedClip> {
  const { sourcePath, startSec, endSec, cropBias } = params;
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

  const filter = buildCropFilter(cropBias, aspect);
  const args = [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-ss', startSec.toFixed(3),
    '-i', sourcePath,
    '-t', durationSec.toFixed(3),
    '-vf', filter,
    '-c:v', 'libx264', '-crf', String(VIDEO_CRF), '-preset', String(VIDEO_PRESET), '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', String(AUDIO_BITRATE),
    // faststart puts the moov atom first so the clip streams without a full
    // download — it plays in a browser preview immediately.
    '-movflags', '+faststart',
    outputPath,
  ];

  const startedAt = Date.now();
  try {
    await execFileAsync('ffmpeg', args, { maxBuffer: 10 * 1024 * 1024, timeout: 300000 });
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
    size,
    elapsedMs: Date.now() - startedAt,
  });

  return { outputPath, durationSec, size, width: ASPECTS[aspect].width, height: ASPECTS[aspect].height, aspect };
}
