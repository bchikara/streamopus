import { spawn } from 'child_process';
import { padSamples } from './syncPlan';
import { ffArgs } from '../../utils/ffmpegInput';
import { colourArgs, colourMovflags, withColour, type VideoColour } from '../media/colourTags';

/**
 * Writes one file of a multitrack import at its place on the take, the way a
 * studio take's late joiner is padded (services/takeStitchService.ts): sound
 * delayed by whole samples (exact), picture by black frames (to the nearest
 * frame), and, when its clock drifted, slowed or sped by a constant factor
 * (PluralEyes' "correct audio drift" writes a corrected copy the same way).
 */

export interface RenderSpec {
  /** Keep the picture (a camera); false writes the sound only. */
  picture: boolean;
  hasAudio: boolean;
  /** The source's sound: its rate, and its codec (PCM stays lossless). */
  sampleRate?: number;
  audioCodec?: string;
  padSec: number;
  /** Duration factor (1 = as recorded). */
  k: number;
  /** The picture's colour tags (media/colourTags.ts probeColour), kept on the re-encoded file. */
  colour?: VideoColour;
}

export interface RenderOut { args: string[]; ext: string; mimeType: string }

/**
 * Two integer rates whose `asetrate` steps change the length by `k`:
 * k = sr^2 / (x1 * x2). One integer rate alone is only good to about 10 ppm
 * (36 ms an hour); searching x1 near sr for an x2 that divides cleanly is good
 * to well under 0.1 ppm.
 */
export function rateSteps(sr: number, k: number): { x1: number; x2: number } {
  const target = (sr * sr) / k;
  let best = { x1: sr, x2: Math.round(target / sr), err: Infinity };
  for (let x1 = sr - 3000; x1 <= sr + 3000; x1++) {
    const x2 = Math.round(target / x1);
    const err = Math.abs((sr * sr) / (x1 * x2) - k);
    if (err < best.err) best = { x1, x2, err };
  }
  return { x1: best.x1, x2: best.x2 };
}

function audioChain(spec: RenderSpec, sr: number): string {
  const steps: string[] = [];
  if (spec.k !== 1) {
    const { x1, x2 } = rateSteps(sr, spec.k);
    steps.push(`asetrate=${x1}`, `aresample=${sr}`, `asetrate=${x2}`, `aresample=${sr}`);
  }
  const pad = padSamples(spec.padSec, sr);
  if (pad > 0) steps.push(`adelay=delays=${pad}S:all=1`);
  return steps.length ? steps.join(',') : 'anull';
}

function soundCodec(spec: RenderSpec): { args: string[]; ext: string; mimeType: string } {
  const codec = spec.audioCodec ?? '';
  if (codec.startsWith('pcm_') || codec === 'flac' || codec === 'alac') {
    return { args: ['-c:a', codec === 'pcm_s24le' || codec === 'pcm_s32le' ? 'pcm_s24le' : 'pcm_s16le'], ext: 'wav', mimeType: 'audio/wav' };
  }
  return { args: ['-c:a', 'aac', '-b:a', '192k'], ext: 'm4a', mimeType: 'audio/mp4' };
}

/** ffmpeg arguments that write `input` at its place to `outBase` + the returned extension. */
export function renderArgs(input: string, outBase: string, spec: RenderSpec): RenderOut {
  const sr = spec.sampleRate && spec.sampleRate > 0 ? spec.sampleRate : 48000;
  const args = ['-hide_banner', '-loglevel', 'error', '-y', '-i', input];
  const filters: string[] = [];
  if (spec.picture) {
    const stretch = spec.k !== 1 ? `setpts=(PTS-STARTPTS)*${spec.k}` : 'setpts=PTS-STARTPTS';
    const pad = spec.padSec > 0 ? `,tpad=start_duration=${spec.padSec}:color=black` : '';
    filters.push(`[0:v:0]${withColour(`${stretch}${pad}`, spec.colour)}[v]`);
  }
  if (spec.hasAudio) filters.push(`[0:a:0]${audioChain(spec, sr)}[a]`);
  if (filters.length) args.push('-filter_complex', filters.join(';'));
  if (spec.picture) {
    args.push('-map', '[v]', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', ...colourArgs(spec.colour));
    if (spec.hasAudio) args.push('-map', '[a]', '-c:a', 'aac', '-b:a', '192k', '-ar', String(sr));
    const out = `${outBase}.mp4`;
    args.push('-movflags', colourMovflags(spec.colour), out);
    return { args, ext: 'mp4', mimeType: 'video/mp4' };
  }
  const sound = soundCodec(spec);
  args.push('-map', '[a]', ...sound.args, '-ar', String(sr));
  if (sound.ext === 'm4a') args.push('-movflags', '+faststart');
  args.push(`${outBase}.${sound.ext}`);
  return { args, ext: sound.ext, mimeType: sound.mimeType };
}

/** Runs ffmpeg; rejects with what it said. */
export function runFfmpeg(args: string[], timeoutMs = 6 * 60 * 60 * 1000): Promise<void> {
  return new Promise((resolve, reject) => {
    const ff = spawn('ffmpeg', ffArgs('ffmpeg', args), { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    const timer = setTimeout(() => ff.kill('SIGKILL'), timeoutMs);
    ff.stderr.on('data', (d: Buffer) => { if (err.length < 4000) err += d.toString(); });
    ff.on('error', (e) => { clearTimeout(timer); reject(e); });
    ff.on('close', (code) => { clearTimeout(timer); if (code === 0) resolve(); else reject(new Error(`ffmpeg failed: ${err.trim().slice(0, 300)}`)); });
  });
}
