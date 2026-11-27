import { spawn, execFile, type ChildProcess } from 'child_process';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import { ffArgs } from '../../utils/ffmpegInput';

const execFileAsync = promisify(execFile);

/**
 * Runs ffmpeg for an export: no shell, stopped by an abort signal, progress
 * read from `-progress pipe:1`, and a watchdog for a command that stops
 * moving (a storage read that hangs). Every running process is written to a
 * small file in the export's work folder, so a new worker that picks the
 * export up after a crash can stop what the dead one left running.
 */

export class CancelledError extends Error {
  constructor() { super('The export was cancelled'); this.name = 'CancelledError'; }
}

export interface RunOptions {
  signal: AbortSignal;
  /** Folder whose pids file lists this process while it runs. */
  workDir?: string;
  /** Seconds of output written so far. */
  onTime?: (sec: number) => void;
  /** Frames written so far. */
  onFrame?: (frame: number) => void;
  /** Stop the command when it reports nothing new for this long. */
  stallMs?: number;
  /** Keep stdout as data (decoded sound) instead of reading progress from it. */
  rawStdout?: boolean;
}
export interface Running { child: ChildProcess; done: Promise<{ stderr: string }> }

const STDERR_KEEP = 64 * 1024;
const DEFAULT_STALL_MS = 180_000;
const PIDS_FILE = 'pids';

const children = new Set<ChildProcess>();

function notePid(workDir: string | undefined, pid: number | undefined, add: boolean): void {
  if (!workDir || !pid) return;
  try {
    const file = path.join(workDir, PIDS_FILE);
    const have = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean) : [];
    const next = add ? [...have, String(pid)] : have.filter((p) => p !== String(pid));
    fs.writeFileSync(file, next.join('\n'));
  } catch { /* the folder is being removed */ }
}

/** Stops ffmpeg processes a previous worker left running in this work folder. Only processes that really are ffmpeg are touched. */
export async function killLeftovers(workDir: string): Promise<number> {
  const file = path.join(workDir, PIDS_FILE);
  if (!fs.existsSync(file)) return 0;
  let killed = 0;
  for (const pid of fs.readFileSync(file, 'utf8').split('\n').map(Number).filter((n) => Number.isInteger(n) && n > 1)) {
    try {
      const { stdout } = await execFileAsync('ps', ['-p', String(pid), '-o', 'comm=']);
      if (!/ffmpeg/.test(stdout)) continue;
      process.kill(pid, 'SIGKILL');
      killed++;
    } catch { /* already gone */ }
  }
  fs.rmSync(file, { force: true });
  return killed;
}

/** Stops every ffmpeg this process started (used when the process itself is going away). */
export function killAllChildren(): void {
  for (const c of children) { try { c.kill('SIGKILL'); } catch { /* gone */ } }
}

function readProgress(child: ChildProcess, opts: RunOptions, moved: () => void): void {
  let buffered = '';
  child.stdout?.on('data', (data: Buffer) => {
    buffered += data.toString();
    const lines = buffered.split('\n');
    buffered = lines.pop() ?? '';
    for (const line of lines) {
      const [key, value] = line.split('=');
      if (key === 'out_time_us' && Number(value) >= 0) { opts.onTime?.(Number(value) / 1e6); moved(); }
      if (key === 'frame') { opts.onFrame?.(Number(value)); moved(); }
    }
  });
}

/** Starts ffmpeg. `done` resolves when it exits 0, and rejects with the end of its error output otherwise (CancelledError when aborted). */
export function startFfmpeg(args: string[], opts: RunOptions): Running {
  if (opts.signal.aborted) return { child: null as unknown as ChildProcess, done: Promise.reject(new CancelledError()) };
  const child = spawn('ffmpeg', ffArgs('ffmpeg', args), { stdio: ['ignore', 'pipe', 'pipe'] });
  children.add(child);
  notePid(opts.workDir, child.pid, true);
  let stderr = '';
  let stalled = false;
  let last = Date.now();
  const stallMs = opts.stallMs ?? DEFAULT_STALL_MS;
  const watchdog = setInterval(() => {
    if (Date.now() - last > stallMs) { stalled = true; child.kill('SIGKILL'); }
  }, 5000);
  const abort = () => child.kill('SIGKILL');
  opts.signal.addEventListener('abort', abort, { once: true });
  child.stderr?.on('data', (d: Buffer) => { stderr = (stderr + d.toString()).slice(-STDERR_KEEP); last = Date.now(); });
  if (opts.rawStdout) child.stdout?.on('data', () => { last = Date.now(); });
  else readProgress(child, opts, () => { last = Date.now(); });

  const done = new Promise<{ stderr: string }>((resolve, reject) => {
    const finish = (code: number | null, error?: Error) => {
      clearInterval(watchdog);
      opts.signal.removeEventListener('abort', abort);
      children.delete(child);
      notePid(opts.workDir, child.pid, false);
      if (opts.signal.aborted) reject(new CancelledError());
      else if (stalled) reject(new Error(`ffmpeg stopped responding for ${Math.round(stallMs / 1000)}s`));
      else if (error || code !== 0) reject(new Error(`ffmpeg failed (${error?.message ?? `exit ${code}`}): ${stderr.trim().split('\n').slice(-6).join(' | ')}`));
      else resolve({ stderr });
    };
    child.once('error', (e) => finish(null, e));
    child.once('close', (code) => finish(code));
  });
  return { child, done };
}

export const runFfmpeg = (args: string[], opts: RunOptions): Promise<{ stderr: string }> => startFfmpeg(args, opts).done;

export interface MediaProbe {
  durationSec: number;
  video?: { codec: string; width: number; height: number; frames: number; fps: number };
  /** `leadSec`: how long after the start of the file its sound starts (a picture file whose sound begins a little late). */
  audio?: { codec: string; channels: number; sampleRate: number; durationSec: number; leadSec: number };
}
interface ProbeStream { codec_type?: string; codec_name?: string; width?: number; height?: number; nb_frames?: string; r_frame_rate?: string; channels?: number; sample_rate?: string; duration?: string; start_time?: string; tags?: { DURATION?: string } }

/** A stream's length: its own field, or Matroska/WebM's DURATION tag ("00:00:04.018000000"), which is where WebM keeps it. */
function streamSec(s: ProbeStream | undefined): number {
  const own = Number(s?.duration);
  if (own > 0) return own;
  const m = /^(\d+):(\d+):([\d.]+)$/.exec(s?.tags?.DURATION ?? '');
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : 0;
}

/** Frames of the first picture stream counted packet by packet (WebM states no frame count; one VP9 packet is one frame). */
async function countFrames(input: string): Promise<number> {
  const { stdout } = await execFileAsync('ffprobe', ffArgs('ffprobe', ['-v', 'quiet', '-count_packets', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_packets', '-of', 'csv=p=0', input]), { timeout: 120_000 });
  return Number(stdout.trim()) || 0;
}

/**
 * What a file (local path or storage address) holds. Throws when it cannot be read. `made`: a file the export wrote
 * itself (a chunk or the finished file): a WebM one has its frames counted and its sound's length read from its tags.
 */
export async function probeMedia(input: string, made = false): Promise<MediaProbe> {
  const { stdout } = await execFileAsync('ffprobe', ffArgs('ffprobe', [
    '-v', 'error', '-show_entries', 'format=duration,start_time:stream=codec_type,codec_name,width,height,nb_frames,r_frame_rate,channels,sample_rate,duration,start_time:stream_tags=DURATION', '-of', 'json', input,
  ]), { maxBuffer: 8 * 1024 * 1024, timeout: 120_000 });
  const parsed = JSON.parse(stdout) as { format?: { duration?: string; start_time?: string }; streams?: ProbeStream[] };
  const v = (parsed.streams ?? []).find((s) => s.codec_type === 'video');
  const a = (parsed.streams ?? []).find((s) => s.codec_type === 'audio');
  const [num, den] = (v?.r_frame_rate ?? '0/1').split('/').map(Number);
  const lead = Number(a?.start_time) - Number(parsed.format?.start_time);
  const frames = v ? Number(v.nb_frames) || (made && v.tags?.DURATION ? await countFrames(input) : 0) : 0;
  return {
    durationSec: Number(parsed.format?.duration) || 0,
    ...(v ? { video: { codec: String(v.codec_name), width: Number(v.width), height: Number(v.height), frames, fps: den ? num / den : 0 } } : {}),
    ...(a ? { audio: { codec: String(a.codec_name), channels: Number(a.channels) || 1, sampleRate: Number(a.sample_rate) || 0, durationSec: made ? streamSec(a) : Number(a.duration) || 0, leadSec: Number.isFinite(lead) && lead > 0 ? lead : 0 } } : {}),
  };
}
