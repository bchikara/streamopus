import fs from 'fs';
import os from 'os';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';
import { logger } from '../utils/logger';
import { ASPECTS } from '../utils/platformFormats';
import { buildAudiogramGraph, labelsAss, MAX_VOICES, type AudiogramAspect, type AudiogramStyle } from '../utils/audiogram';
import { assertUsableOutput, renderTimeoutMs, runFfmpeg, type RenderedClip } from './clipRenderService';

/**
 * Makes one shape of an audiogram (utils/audiogram) from the take's sound:
 * every voice mixed, a background colour or picture, the waveform, the title
 * and speaker, and the clip's animated captions, in one ffmpeg encode. Same
 * time limits, progress and output checks as a video clip
 * (services/clipRenderService), so the queue treats both alike.
 */

export const AUDIOGRAM_RENDERER_VERSION = 'audiogram-1';

export interface RenderAudiogramParams {
  /** Local sound files (a video file's sound is used too), all starting at the take's start. */
  voicePaths: string[];
  /** A local picture for the background, or null for the plain colour. */
  imagePath?: string | null;
  startSec: number;
  endSec: number;
  aspect: AudiogramAspect;
  style: AudiogramStyle;
  /** An ASS file (utils/clipCaptions buildAss) in the render folder. */
  captionsPath?: string | null;
  onProgress?: (fraction: number) => void;
}

const workDir = (): string => {
  const dir = path.join(os.tmpdir(), 'cue-clips');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};

/** Writes the title and speaker file for this shape; null when both are empty. */
function writeLabels(style: AudiogramStyle, aspect: AudiogramAspect, durationSec: number): string | null {
  const ass = labelsAss(style, aspect, durationSec);
  if (!ass) return null;
  const file = path.join(workDir(), `labels_${uuidv4()}_${aspect.replace(':', 'x')}.ass`);
  fs.writeFileSync(file, ass, 'utf8');
  return file;
}

/** The ffmpeg arguments: each voice cut to the range, the picture looped for its length, then the graph. */
export function audiogramArgs(p: RenderAudiogramParams, outputPath: string, files: { labels: string | null; captions: string | null }): string[] {
  const durationSec = p.endSec - p.startSec;
  const voices = p.voicePaths.slice(0, MAX_VOICES);
  const inputs: string[] = [];
  for (const v of voices) inputs.push('-ss', p.startSec.toFixed(3), '-t', durationSec.toFixed(3), '-i', v);
  if (p.imagePath) inputs.push('-loop', '1', '-framerate', '30', '-t', durationSec.toFixed(3), '-i', p.imagePath);
  const graph = buildAudiogramGraph({
    aspect: p.aspect, durationSec, style: p.style, voices: voices.length, hasImage: Boolean(p.imagePath),
    labelsFile: files.labels ? path.basename(files.labels) : null,
    captionsFile: files.captions ? path.basename(files.captions) : null,
  });
  return [
    '-hide_banner', '-loglevel', 'error', '-y',
    ...inputs,
    '-filter_complex', graph,
    '-map', '[vout]', '-map', '[aout]',
    '-t', durationSec.toFixed(3),
    '-c:v', 'libx264', '-crf', '20', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-r', '30',
    '-c:a', 'aac', '-b:a', '128k',
    '-movflags', '+faststart',
    outputPath,
  ];
}

export async function renderAudiogram(p: RenderAudiogramParams): Promise<RenderedClip> {
  const durationSec = p.endSec - p.startSec;
  if (!(durationSec > 0)) throw new Error(`Audiogram length must be positive (got ${durationSec}s)`);
  if (!p.voicePaths.length) throw new Error('This take has no sound to make an audiogram from');
  for (const f of [...p.voicePaths, ...(p.imagePath ? [p.imagePath] : [])]) {
    if (!fs.existsSync(f)) throw new Error(`Audiogram input not found: ${path.basename(f)}`);
  }
  const dir = workDir();
  const outputPath = path.join(dir, `audiogram_${uuidv4()}_${p.aspect.replace(':', 'x')}.mp4`);
  const labels = writeLabels(p.style, p.aspect, durationSec);
  const captions = p.captionsPath && fs.existsSync(p.captionsPath) && path.dirname(p.captionsPath) === dir ? p.captionsPath : null;
  const startedAt = Date.now();
  try {
    await runFfmpeg(audiogramArgs(p, outputPath, { labels, captions }), durationSec, renderTimeoutMs(durationSec), p.onProgress, dir);
  } catch (error) {
    if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath);
    throw new Error(`ffmpeg audiogram render failed: ${(error as Error).message}`);
  } finally {
    if (labels) fs.rmSync(labels, { force: true });
  }
  await assertUsableOutput(outputPath, durationSec);
  const size = fs.statSync(outputPath).size;
  logger.info('Audiogram rendered', {
    durationSec: Number(durationSec.toFixed(2)), aspect: p.aspect, voices: p.voicePaths.length,
    image: Boolean(p.imagePath), captioned: Boolean(captions), size, elapsedMs: Date.now() - startedAt,
  });
  const { width, height } = ASPECTS[p.aspect];
  return { outputPath, durationSec, size, width, height, aspect: p.aspect };
}
