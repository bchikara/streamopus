import fs from 'fs';
import os from 'os';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';
import mongoose from 'mongoose';
import { Track } from '../models/Track';
import { ASPECTS, type AspectId } from '../utils/platformFormats';
import { splitGraph, splitPair, stretchesOf, type SplitPair } from '../utils/splitScreen';
import type { Talk } from '../utils/clipFollow';
import { assertUsableOutput, captionFilter, renderTimeoutMs, runFfmpeg, type RenderedClip } from './clipRenderService';
import { R2FileManager } from './r2Service';
import { logger } from '../utils/logger';

/**
 * The two-speaker split screen of a vertical clip (utils/splitScreen.ts):
 * each person from their own camera file, stacked, the take's composite
 * giving the sound (everyone's voices, as mixed in the studio). Only for the
 * tall shape (9:16), only when both people really talk in the cut, only when
 * each has a ready camera file, and only for clips without auto-zoom, a
 * music bed or an end-card logo (those need the single-picture graph). Anything else keeps the
 * existing framing (Follow the speaker / Auto-frame faces / fixed crop).
 */

export const SPLIT_ASPECTS: readonly AspectId[] = ['9:16'];

export interface SplitSource { pair: SplitPair; talks: ReadonlyArray<Talk>; cameras: Record<string, string> }

/** Whether this shape of this cut is made as a split, and from whom. */
export function splitFor(aspect: AspectId, cut: { startSec: number; endSec: number; follow: boolean; autoFrame: boolean; extras: { zoom?: boolean; music?: unknown } }, talks: ReadonlyArray<Talk> | undefined, cameras: Record<string, string> | undefined): SplitSource | null {
  if (!SPLIT_ASPECTS.includes(aspect) || !cut.follow || cut.autoFrame || cut.extras.zoom || cut.extras.music || !talks?.length || !cameras) return null;
  const pair = splitPair(talks, cut.startSec, cut.endSec);
  if (!pair || !cameras[pair.top] || !cameras[pair.bottom]) return null;
  return { pair, talks, cameras };
}

/** Downloads each person's camera file once per job; null when one cannot be had (the clip is then made the usual way). */
export async function cameraFiles(src: SplitSource, made: { paths: string[] }, have: Map<string, string>): Promise<{ top: string; bottom: string } | null> {
  const get = async (person: string): Promise<string | null> => {
    const trackId = src.cameras[person];
    if (have.has(trackId)) return have.get(trackId) ?? null;
    const t = mongoose.Types.ObjectId.isValid(trackId) ? await Track.findById(trackId).select('s3Key status type').lean<{ s3Key?: string; status?: string; type?: string }>() : null;
    if (!t?.s3Key || t.status !== 'ready' || t.type !== 'video') return null;
    const local = await R2FileManager.downloadFromR2(t.s3Key);
    made.paths.push(local);
    have.set(trackId, local);
    return local;
  };
  try {
    const top = await get(src.pair.top);
    const bottom = await get(src.pair.bottom);
    return top && bottom ? { top, bottom } : null;
  } catch (error) {
    logger.warn('Split screen: a camera file could not be read', { error: (error as Error).message });
    return null;
  }
}

export interface SplitRenderParams {
  programPath: string; topPath: string; bottomPath: string; src: SplitSource;
  startSec: number; endSec: number; aspect: AspectId;
  /** ASS files in one folder (captions, hook and end card), burned on the stacked picture. */
  assPaths: string[];
  onProgress?: (f: number) => void;
}

/** The ffmpeg arguments of one split cut (pure, so the checks pin it). */
export function splitArgs(p: SplitRenderParams, outputPath: string): { args: string[]; cwd?: string } {
  const { width, height } = ASPECTS[p.aspect];
  const dur = p.endSec - p.startSec;
  const talks = { top: stretchesOf(p.src.talks, p.src.pair.top, p.startSec, p.endSec), bottom: stretchesOf(p.src.talks, p.src.pair.bottom, p.startSec, p.endSec) };
  const cwd = p.assPaths.length ? path.dirname(p.assPaths[0]) : undefined;
  const { graph } = splitGraph(width, height, talks, p.assPaths.map(captionFilter));
  const at = p.startSec.toFixed(3);
  return {
    cwd,
    args: [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-ss', at, '-i', p.programPath, '-ss', at, '-i', p.topPath, '-ss', at, '-i', p.bottomPath,
      '-t', dur.toFixed(3), '-filter_complex', graph, '-map', '[vout]', '-map', '0:a?',
      '-c:v', 'libx264', '-crf', '20', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart',
      outputPath,
    ],
  };
}

export async function renderSplit(p: SplitRenderParams): Promise<RenderedClip> {
  const dur = p.endSec - p.startSec;
  const outDir = path.join(os.tmpdir(), 'cue-clips');
  fs.mkdirSync(outDir, { recursive: true });
  const outputPath = path.join(outDir, `clip_${uuidv4()}_split.mp4`);
  const { args, cwd } = splitArgs(p, outputPath);
  try {
    await runFfmpeg(args, dur, renderTimeoutMs(dur), p.onProgress, cwd);
  } catch (error) {
    if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath);
    throw new Error(`ffmpeg split render failed: ${(error as Error).message}`);
  }
  await assertUsableOutput(outputPath, dur);
  const { width, height } = ASPECTS[p.aspect];
  logger.info('Clip rendered as a split screen', { durationSec: Number(dur.toFixed(2)), aspect: p.aspect });
  return { outputPath, durationSec: dur, size: fs.statSync(outputPath).size, width, height, aspect: p.aspect };
}
