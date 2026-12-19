import { spawnSync } from 'child_process';
import path from 'path';
import { runFfmpeg } from '../export/ffmpegRun';
import { inputOptions } from '../export/planChunks';
import { colourArgs, colourMovflags, probeColour, withColour } from '../media/colourTags';
import type { SteadyStrength } from '../../utils/keepInFrame';
import { ffArgs } from '../../utils/ffmpegInput';

/**
 * Steady picture: a steadied copy of one camera file, made with ffmpeg's libvidstab in two passes
 * (vidstabdetect measures how each frame moved, vidstabtransform moves it back along a smoothed path).
 *
 * Why vidstab (checked 2026-11-24 on the dev machine's ffmpeg 8.0, built with --enable-libvidstab;
 * ffmpeg's own `deshake` is the fallback only when vidstab is missing): on a test clip shaken by up to
 * 16 px a frame, the frame-to-frame movement (phase correlation, middle of the picture) went from 16.1 px
 * on average to 1.5 px with `light` and 1.2 px with `strong`; deshake left 6.1 px.
 * Research (Premiere's Warp Stabilizer, Final Cut's InertiaCam/SmoothCam, CapCut's Least cropping /
 * Recommended / Most stable): users complain that strong stabilisation crops in too far and that warping
 * stabilisers make faces wobble ("jello"). So: translation and rotation only (no warp, so nothing
 * wobbles), one fixed zoom just large enough to hide the moving edges (optzoom=1, never a zoom that
 * pumps), and two strengths by how long the smoothed path looks ahead and back:
 * - light: half a second. Takes out hand shake and keeps intended moves (a pan follows at once).
 * - strong: a second and a half. Nearly a tripod for a handheld talking head; crops a little more.
 * A light sharpen after it puts back the softness of resampling.
 */

export const STEADY_ENGINE = 'steady-1';
const BASE = ['-hide_banner', '-nostdin', '-nostats', '-y'];

export const STEADY_RULES: Record<SteadyStrength, { shakiness: number; smoothSec: number }> = {
  light: { shakiness: 5, smoothSec: 0.5 },
  strong: { shakiness: 8, smoothSec: 1.5 },
};

/** Frames the smoothed path looks each way, from the strength and the file's frame rate. */
export const smoothingFrames = (strength: SteadyStrength, fps: number): number => Math.max(5, Math.round(STEADY_RULES[strength].smoothSec * (fps > 0 && fps < 240 ? fps : 30)));

/** Pass one: how each frame moved, written to `trf`. */
export const detectFilter = (strength: SteadyStrength, trf: string): string => `vidstabdetect=shakiness=${STEADY_RULES[strength].shakiness}:accuracy=15:stepsize=6:result='${trf}'`;

/** Pass two: each frame moved back along the smoothed path, at one fixed zoom, then lightly sharpened. */
export const transformFilter = (strength: SteadyStrength, trf: string, fps: number): string =>
  `vidstabtransform=input='${trf}':smoothing=${smoothingFrames(strength, fps)}:optzoom=1:interpol=bicubic,unsharp=5:5:0.5:3:3:0.3,format=yuv420p`;

let vidstab: boolean | null = null;
/** True when this ffmpeg has libvidstab (asked once). */
export function hasVidstab(): boolean {
  if (vidstab === null) vidstab = /vidstabtransform/.test(spawnSync('ffmpeg', ffArgs('ffmpeg', ['-hide_banner', '-filters']), { encoding: 'utf8' }).stdout ?? '');
  return vidstab;
}

/** One pass with ffmpeg's own deshake, for an ffmpeg without libvidstab (weaker: about a third of the shake stays). */
export const deshakeFilter = (strength: SteadyStrength): string => `deshake=rx=${strength === 'strong' ? 64 : 32}:ry=${strength === 'strong' ? 64 : 32}:edge=mirror,format=yuv420p`;

export interface SteadyInput {
  /** Local path or a storage link. */
  input: string;
  strength: SteadyStrength;
  fps: number;
  durationSec: number;
  /** Folder for the motion file and the finished copy (no ':' or quotes in it). */
  outDir: string;
  signal: AbortSignal;
  workDir?: string;
  onProgress?: (fraction: number) => void;
}

/**
 * Makes the steadied copy: every frame of the original at its own time (no frame added or dropped, so it
 * cuts exactly like the original), H.264 that browsers play, with the file's sound when it has one.
 */
export async function makeSteadyCopy(m: SteadyInput): Promise<string> {
  const seconds = Math.max(1, m.durationSec);
  const step = (from: number, to: number) => (sec: number) => m.onProgress?.(from + (to - from) * Math.min(1, sec / seconds));
  const opts = { signal: m.signal, ...(m.workDir ? { workDir: m.workDir } : {}) };
  const input = [...inputOptions(m.input), '-i', m.input];
  const trf = path.join(m.outDir, `motion-${m.strength}.trf`);
  const out = path.join(m.outDir, `steady-${m.strength}.mp4`);
  const two = hasVidstab();
  // The copy keeps the original's colour tags, completed (media/colourTags.ts).
  const colour = await probeColour(m.input, inputOptions(m.input));
  if (two) await runFfmpeg([...BASE, '-loglevel', 'error', '-progress', 'pipe:1', ...input, '-map', '0:v:0', '-vf', detectFilter(m.strength, trf), '-f', 'null', '-'], { ...opts, onTime: step(0, 0.35) });
  await runFfmpeg([
    ...BASE, '-loglevel', 'error', '-progress', 'pipe:1', ...input, '-map', '0:v:0', '-map', '0:a:0?',
    '-vf', withColour(two ? transformFilter(m.strength, trf, m.fps) : deshakeFilter(m.strength), colour), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-fps_mode', 'passthrough', ...colourArgs(colour),
    '-c:a', 'aac', '-b:a', '160k', '-movflags', colourMovflags(colour), out,
  ], { ...opts, onTime: step(two ? 0.35 : 0, 1) });
  return out;
}
