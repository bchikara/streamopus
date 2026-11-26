import fs from 'fs';
import os from 'os';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';
import { logger } from '../utils/logger';
import { MAX_VOICES } from '../utils/audiogram';
import { buildQuoteGraph, geometryFor, quoteAss, type QuoteWords, type WordTimes } from '../utils/quoteGraph';
import type { QuoteStyle } from '../utils/quoteCard';
import { assertUsableOutput, renderTimeoutMs, runFfmpeg } from './clipRenderService';

/**
 * Draws quote cards with ffmpeg and libass (utils/quoteGraph): a PNG in one
 * frame, or a short MP4 of the line with its sound and each word lighting up
 * as it is said. Same ffmpeg runner, time limits and output checks as clips
 * and audiograms.
 */

export const QUOTE_RENDERER_VERSION = 'quote-1';
const STILL_TIMEOUT_MS = 30_000;

export interface QuoteRenderInput {
  style: QuoteStyle;
  words: QuoteWords;
  /** Local picture (speaker photo or show cover) and logo, or null. */
  picturePath?: string | null;
  logoPath?: string | null;
}

export interface QuoteVideoInput extends QuoteRenderInput {
  voicePaths: string[];
  startSec: number;
  endSec: number;
  /** When each spoken word of the line is said, seconds from `startSec`. */
  times: WordTimes;
  onProgress?: (fraction: number) => void;
}

export interface RenderedQuote { outputPath: string; size: number; width: number; height: number; durationSec?: number }

export const quoteWorkDir = (): string => {
  const dir = path.join(os.tmpdir(), 'cue-quotes');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};

const usable = (p?: string | null): string | null => (p && fs.existsSync(p) ? p : null);

function writeAss(text: string): string {
  const file = path.join(quoteWorkDir(), `quote_${uuidv4()}.ass`);
  fs.writeFileSync(file, text, 'utf8');
  return file;
}

/** Inputs after the sounds: the picture, then the logo, each a single still frame. */
function pictureInputs(first: number, picture: string | null, logo: string | null): { args: string[]; pictureInput: number | null; logoInput: number | null } {
  const args: string[] = [];
  let next = first;
  const pictureInput = picture ? next++ : null;
  if (picture) args.push('-i', picture);
  const logoInput = logo ? next++ : null;
  if (logo) args.push('-i', logo);
  return { args, pictureInput, logoInput };
}

/** The ffmpeg arguments for a PNG; `scale` (0..1] makes a smaller preview of the same card. */
export function quotePngArgs(i: QuoteRenderInput, assFile: string, outputPath: string, scale = 1): string[] {
  const picture = usable(i.picturePath);
  const logo = usable(i.logoPath);
  const g = geometryFor(i.style, { picture: Boolean(picture), logo: Boolean(logo) });
  const inputs = pictureInputs(0, i.style.picture !== 'none' ? picture : null, i.style.logo ? logo : null);
  let graph = buildQuoteGraph({ geometry: g, style: i.style, durationSec: 1, voices: 0, pictureInput: inputs.pictureInput, logoInput: inputs.logoInput, assFile: path.basename(assFile), still: true });
  if (scale < 1) graph = graph.replace(/\[vout\]$/, `,scale=${Math.round(g.width * scale)}:-2:flags=lanczos[vout]`);
  return ['-hide_banner', '-loglevel', 'error', '-y', ...inputs.args, '-filter_complex', graph, '-map', '[vout]', '-frames:v', '1', '-update', '1', outputPath];
}

/** One PNG of the card. The caller removes the file once it is stored or sent. */
export async function renderQuotePng(i: QuoteRenderInput, scale = 1): Promise<RenderedQuote> {
  const picture = usable(i.picturePath);
  const logo = usable(i.logoPath);
  const g = geometryFor(i.style, { picture: Boolean(picture), logo: Boolean(logo) });
  const ass = writeAss(quoteAss({ style: i.style, words: i.words, geometry: g, durationSec: 1 }));
  const outputPath = path.join(quoteWorkDir(), `quote_${uuidv4()}.png`);
  try {
    await runFfmpeg(quotePngArgs(i, ass, outputPath, scale), 0, STILL_TIMEOUT_MS, undefined, quoteWorkDir());
  } catch (error) {
    fs.rmSync(outputPath, { force: true });
    throw new Error(`ffmpeg quote card failed: ${(error as Error).message}`);
  } finally {
    fs.rmSync(ass, { force: true });
  }
  if (!fs.existsSync(outputPath) || fs.statSync(outputPath).size === 0) throw new Error('ffmpeg wrote no quote card');
  const scaled = scale < 1 ? { width: Math.round(g.width * scale), height: Math.round((g.height * scale) / 2) * 2 } : { width: g.width, height: g.height };
  return { outputPath, size: fs.statSync(outputPath).size, ...scaled };
}

/** The ffmpeg arguments for the video card: the sounds cut to the line, then the pictures, then the graph. */
export function quoteVideoArgs(i: QuoteVideoInput, assFile: string, outputPath: string): string[] {
  const durationSec = i.endSec - i.startSec;
  const voices = i.voicePaths.slice(0, MAX_VOICES);
  const picture = usable(i.picturePath);
  const logo = usable(i.logoPath);
  const g = geometryFor(i.style, { picture: Boolean(picture), logo: Boolean(logo) });
  const sound: string[] = [];
  for (const v of voices) sound.push('-ss', i.startSec.toFixed(3), '-t', durationSec.toFixed(3), '-i', v);
  const inputs = pictureInputs(voices.length, i.style.picture !== 'none' ? picture : null, i.style.logo ? logo : null);
  const graph = buildQuoteGraph({ geometry: g, style: i.style, durationSec, voices: voices.length, pictureInput: inputs.pictureInput, logoInput: inputs.logoInput, assFile: path.basename(assFile), still: false });
  return [
    '-hide_banner', '-loglevel', 'error', '-y', ...sound, ...inputs.args,
    '-filter_complex', graph, '-map', '[vout]', ...(voices.length ? ['-map', '[aout]'] : []),
    '-t', durationSec.toFixed(3),
    '-c:v', 'libx264', '-crf', '20', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-r', String(30),
    ...(voices.length ? ['-c:a', 'aac', '-b:a', '128k'] : []),
    '-movflags', '+faststart', outputPath,
  ];
}

/** The video card: the line's sound under the card, words lighting up as they are said. */
export async function renderQuoteVideo(i: QuoteVideoInput): Promise<RenderedQuote> {
  const durationSec = i.endSec - i.startSec;
  if (!(durationSec > 0)) throw new Error(`Quote video length must be positive (got ${durationSec}s)`);
  if (!i.voicePaths.length) throw new Error('This take has no sound for the quote video');
  const picture = usable(i.picturePath);
  const logo = usable(i.logoPath);
  const g = geometryFor(i.style, { picture: Boolean(picture), logo: Boolean(logo) });
  const ass = writeAss(quoteAss({ style: i.style, words: i.words, geometry: g, durationSec, times: i.times }));
  const outputPath = path.join(quoteWorkDir(), `quote_${uuidv4()}.mp4`);
  const startedAt = Date.now();
  try {
    await runFfmpeg(quoteVideoArgs(i, ass, outputPath), durationSec, renderTimeoutMs(durationSec), i.onProgress, quoteWorkDir());
  } catch (error) {
    fs.rmSync(outputPath, { force: true });
    throw new Error(`ffmpeg quote video failed: ${(error as Error).message}`);
  } finally {
    fs.rmSync(ass, { force: true });
  }
  await assertUsableOutput(outputPath, durationSec);
  const size = fs.statSync(outputPath).size;
  logger.info('Quote video rendered', { durationSec: Number(durationSec.toFixed(2)), size: i.style.size, layout: i.style.layout, bytes: size, elapsedMs: Date.now() - startedAt });
  return { outputPath, size, width: g.width, height: g.height, durationSec };
}
