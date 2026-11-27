import { spawn, type ChildProcess } from 'child_process';
import path from 'path';
import readline from 'readline';
import { env } from '../../config/env';
import type { StoredSample } from '../../models/FootageJob';
import { logger } from '../../utils/logger';
import { inputOptions } from '../export/planChunks';
import { lookSize, sampleOf } from '../footage/subject';
import { skinSample } from './skinBlobs';
import { ffArgs } from '../../utils/ffmpegInput';

/**
 * Where the faces are in one stretch of a clip's source, AUTO_FRAME_FPS times a second, SOURCE
 * seconds. ffmpeg seeks to the stretch and decodes it small; then, in order:
 *  - 'faces': YuNet (OpenCV's DNN face detector, the model Keep in frame already ships in
 *    assets/subject) through SUBJECT_PYTHON, when that Python has OpenCV;
 *  - 'skin': the Node fallback (skinBlobs.ts), skin regions and motion from raw RGB frames.
 * Nothing is downloaded; a stretch of a minute takes a couple of seconds either way.
 */

export const AUTO_FRAME_FPS = 4;
export type FrameEngine = 'stored-faces' | 'faces' | 'skin';
/** The longer side of the frames the fallback looks at, pixels (small: it is a per-pixel loop in Node). */
const SKIN_SIZE = 160;
const RUN_LIMIT_MS = 180_000;
const SCRIPT = path.resolve(__dirname, '../../../assets/subject/detect.py');
const MODEL = path.resolve(__dirname, '../../../assets/subject/face_detection_yunet_2023mar.onnx');

export interface WindowInput {
  /** A local path or a signed link. */
  input: string;
  startSec: number;
  endSec: number;
  /** The picture's size as shown. */
  width: number;
  height: number;
}

const even = (n: number): number => Math.max(2, Math.round(n / 2) * 2);
const r3 = (n: number): number => Math.round(n * 1000) / 1000;

function skinSize(width: number, height: number): { w: number; h: number } {
  if (!(width > 0 && height > 0)) return { w: SKIN_SIZE, h: even((SKIN_SIZE * 9) / 16) };
  return width >= height ? { w: SKIN_SIZE, h: even((SKIN_SIZE * height) / width) } : { w: even((SKIN_SIZE * width) / height), h: SKIN_SIZE };
}

/** ffmpeg decoding the stretch as raw frames on stdout. */
function decode(m: WindowInput, size: { w: number; h: number }, pixFmt: 'rgb24' | 'bgr24'): ChildProcess {
  const args = [
    '-hide_banner', '-nostdin', '-nostats', '-loglevel', 'error', ...inputOptions(m.input),
    '-ss', Math.max(0, m.startSec).toFixed(3), '-i', m.input, '-t', Math.max(0.1, m.endSec - m.startSec).toFixed(3),
    '-map', '0:v:0', '-an', '-vf', `fps=${AUTO_FRAME_FPS},scale=${size.w}:${size.h}`, '-f', 'rawvideo', '-pix_fmt', pixFmt, 'pipe:1',
  ];
  return spawn('ffmpeg', ffArgs('ffmpeg', args), { stdio: ['ignore', 'pipe', 'pipe'] });
}

/** Resolves when a process exits 0; rejects with its last words otherwise, or when it runs too long. */
function finished(child: ChildProcess, what: string): Promise<void> {
  let err = '';
  child.stderr?.on('data', (d: Buffer) => { err = (err + d.toString()).slice(-2000); });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => child.kill('SIGKILL'), RUN_LIMIT_MS);
    child.once('error', (e) => { clearTimeout(timer); reject(new Error(`${what}: ${e.message}`)); });
    child.once('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`${what} failed (exit ${code}): ${err.trim().split('\n').slice(-2).join(' | ')}`));
    });
  });
}

/** The Node fallback: skin regions and motion per frame. */
export async function skinWindow(m: WindowInput): Promise<StoredSample[]> {
  const size = skinSize(m.width, m.height);
  const ff = decode(m, size, 'rgb24');
  const frameBytes = size.w * size.h * 3;
  const out: StoredSample[] = [];
  let buf: Buffer = Buffer.alloc(0);
  let prev: Uint8Array | null = null;
  ff.stdout?.on('data', (chunk: Buffer) => {
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
    while (buf.length >= frameBytes) {
      const frame = new Uint8Array(buf.subarray(0, frameBytes));
      buf = buf.subarray(frameBytes);
      const { sample, luma } = skinSample(frame, size.w, size.h, r3(m.startSec + out.length / AUTO_FRAME_FPS), prev);
      prev = luma;
      out.push([sample.t, sample.faces, sample.motion ?? null]);
    }
  });
  await finished(ff, 'ffmpeg');
  return out;
}

/** YuNet through SUBJECT_PYTHON (assets/subject/detect.py); rejects when that Python has no OpenCV. */
export async function yunetWindow(m: WindowInput): Promise<StoredSample[]> {
  const size = lookSize(m.width, m.height);
  const ff = decode(m, size, 'bgr24');
  const py = spawn(env.SUBJECT_PYTHON, ['-I', SCRIPT, String(size.w), String(size.h), String(AUTO_FRAME_FPS), MODEL], { stdio: ['pipe', 'pipe', 'pipe'] });
  ff.stdout?.pipe(py.stdin);
  py.stdin.on('error', () => undefined);
  const out: StoredSample[] = [];
  readline.createInterface({ input: py.stdout }).on('line', (line) => {
    const s = sampleOf(line);
    if (s) out.push([r3(m.startSec + s[0]), s[1], s[2]]);
  });
  try {
    await Promise.all([finished(ff, 'ffmpeg'), finished(py, 'face finder')]);
  } catch (error) {
    ff.kill('SIGKILL');
    py.kill('SIGKILL');
    throw error;
  }
  return out;
}

/** The faces of a stretch: YuNet when it can run and finds someone, else the skin fallback. */
export async function sampleWindow(m: WindowInput, allowYunet = true): Promise<{ engine: FrameEngine; samples: StoredSample[] }> {
  if (allowYunet) {
    try {
      const samples = await yunetWindow(m);
      // No face anywhere (turned away, a drawn subject): the skin and motion fallback gets its go.
      if (samples.some((s) => s[1].length > 0)) return { engine: 'faces', samples };
    } catch (error) {
      logger.info('Auto-frame: face finder unavailable, using the skin fallback', { error: (error as Error).message });
    }
  }
  return { engine: 'skin', samples: await skinWindow(m) };
}
