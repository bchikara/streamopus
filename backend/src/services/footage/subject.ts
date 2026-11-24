import { spawn } from 'child_process';
import path from 'path';
import readline from 'readline';
import { env } from '../../config/env';
import type { StoredSample } from '../../models/FootageJob';
import { CancelledError, startFfmpeg } from '../export/ffmpegRun';
import { inputOptions } from '../export/planChunks';

/**
 * Where the person is in one camera file, SAMPLE_FPS times a second (Keep in frame). ffmpeg decodes the
 * file (turned upright, as it is shown) at that rate and a small size, and assets/subject/detect.py finds
 * faces in each frame with YuNet (OpenCV's DNN face detector) and the middle of what moves.
 *
 * Why this (2026-11-24): a face detector is what the reframe tools people know are built on (OpusClip,
 * Riverside Magic Clips; openshorts and MediaPipe in docs/editor research), and YuNet is small (227 KB,
 * MIT), fast on a CPU (a few ms a frame at 480 px), and finds faces turned well to the side. Running it
 * on the server once, in the background, keeps the editor light and gives the export the same numbers.
 * The browser's MediaPipe assets (frontend/public/mediapipe) are selfie segmentation only and would
 * need the editor open for the whole analysis; ffmpeg alone has no face finder.
 * Hosting: python3 with numpy and opencv-python-headless 4.8+ (env SUBJECT_PYTHON); without them the
 * job fails with a plain reason and Keep in frame says it is not available.
 */

export const SUBJECT_ENGINE = 'subject-1';
export const SAMPLE_FPS = 3;
/** The longer side of the frames looked at, pixels. */
const LOOK_SIZE = 480;
const SCRIPT = path.resolve(__dirname, '../../../assets/subject/detect.py');
const MODEL = path.resolve(__dirname, '../../../assets/subject/face_detection_yunet_2023mar.onnx');
export const NO_PYTHON = 'Keep in frame needs Python with OpenCV on the server (SUBJECT_PYTHON)';

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

/** The size frames are looked at: the longer side LOOK_SIZE, the shape of the picture as shown. */
export function lookSize(width: number, height: number): { w: number; h: number } {
  if (!(width > 0 && height > 0)) return { w: LOOK_SIZE, h: even((LOOK_SIZE * 9) / 16) };
  return width >= height ? { w: LOOK_SIZE, h: even((LOOK_SIZE * height) / width) } : { w: even((LOOK_SIZE * width) / height), h: LOOK_SIZE };
}

/** One line of detect.py as a stored sample, or null when it is not one. */
export function sampleOf(line: string): StoredSample | null {
  try {
    const v = JSON.parse(line) as { t?: unknown; f?: unknown; m?: unknown };
    if (typeof v.t !== 'number' || !Array.isArray(v.f)) return null;
    const faces = v.f.filter((f): f is [number, number, number, number] => Array.isArray(f) && f.length === 4 && f.every((n) => typeof n === 'number'));
    const m = Array.isArray(v.m) && v.m.length === 2 && v.m.every((n) => typeof n === 'number') ? (v.m as [number, number]) : null;
    return [v.t, faces, m];
  } catch {
    return null;
  }
}

export interface SubjectInput {
  input: string;
  /** The picture's size as shown (after its rotation). */
  width: number;
  height: number;
  durationSec: number;
  signal: AbortSignal;
  workDir?: string;
  onProgress?: (fraction: number) => void;
}

/** The samples of one file, from its start. */
export async function findSubject(m: SubjectInput): Promise<StoredSample[]> {
  const size = lookSize(m.width, m.height);
  const ff = startFfmpeg([
    '-hide_banner', '-nostdin', '-nostats', '-loglevel', 'error', ...inputOptions(m.input), '-i', m.input, '-map', '0:v:0', '-an',
    '-vf', `fps=${SAMPLE_FPS}:start_time=0,scale=${size.w}:${size.h}`, '-f', 'rawvideo', '-pix_fmt', 'bgr24', 'pipe:1',
  ], { signal: m.signal, rawStdout: true, ...(m.workDir ? { workDir: m.workDir } : {}) });
  const py = spawn(env.SUBJECT_PYTHON, ['-I', SCRIPT, String(size.w), String(size.h), String(SAMPLE_FPS), MODEL], { stdio: ['pipe', 'pipe', 'pipe'] });
  const kill = () => py.kill('SIGKILL');
  m.signal.addEventListener('abort', kill, { once: true });
  ff.child.stdout?.pipe(py.stdin);
  py.stdin.on('error', () => undefined);
  let err = '';
  py.stderr.on('data', (d: Buffer) => { err = (err + d.toString()).slice(-4000); });
  const samples: StoredSample[] = [];
  const lines = readline.createInterface({ input: py.stdout });
  lines.on('line', (line) => {
    const s = sampleOf(line);
    if (!s) return;
    samples.push(s);
    m.onProgress?.(Math.min(1, s[0] / Math.max(1, m.durationSec)));
  });
  const pyDone = new Promise<void>((resolve, reject) => {
    py.once('error', (e) => reject(new Error(`${NO_PYTHON}: ${e.message}`)));
    py.once('close', (code) => (code === 0 ? resolve() : reject(new Error(/No module named|ModuleNotFoundError/.test(err) ? NO_PYTHON : `subject finder failed (exit ${code}): ${err.trim().split('\n').slice(-3).join(' | ')}`))));
  });
  try {
    await Promise.all([ff.done, pyDone]);
  } catch (error) {
    ff.child?.kill('SIGKILL');
    kill();
    if (m.signal.aborted) throw new CancelledError();
    throw error;
  } finally {
    m.signal.removeEventListener('abort', kill);
  }
  return samples;
}
