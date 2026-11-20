import dns from 'dns/promises';
import fs from 'fs';
import net from 'net';
import path from 'path';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import { env } from '../../config/env';
import { Track } from '../../models/Track';
import { safeExt } from '../r2Service';
import { CancelledError, probeMedia, type MediaProbe } from './ffmpegRun';
import { downloadTo, inputLink, storedSize } from './storage';

/**
 * Gets an export's source files ready for ffmpeg. A small file is copied to
 * the work folder (hundreds of cuts open each file hundreds of times, and a
 * local file opens instantly); a large one is read straight from storage
 * through a signed link, in ranges, so a multi-gigabyte recording is never
 * downloaded whole. A file that is missing or unreadable ends the export at
 * once with a plain reason, before any rendering is done.
 */

/** An export that cannot be made, with the words the person is shown. */
export class ExportError extends Error {
  constructor(public readonly userMessage: string, detail?: string) { super(detail ?? userMessage); this.name = 'ExportError'; }
}

export type InputRole = 'picture' | 'sound' | 'screen';
export interface PreparedInput { trackId: string; input: string; local: boolean; sizeBytes: number; probe: MediaProbe }

const MISSING: Record<InputRole, string> = {
  picture: 'One person\'s video file is missing, so this export could not be made.',
  sound: 'One person\'s sound file is missing, so this export could not be made.',
  screen: 'A shared screen\'s file is missing, so this export could not be made.',
};
const UNREADABLE: Record<InputRole, string> = {
  picture: 'One person\'s video file could not be read, so this export could not be made.',
  sound: 'One person\'s sound file could not be read, so this export could not be made.',
  screen: 'A shared screen\'s file could not be read, so this export could not be made.',
};
const SOUND_FAILED = 'One added sound could not be read, so this export could not be made.';
const MAX_SOUND_BYTES = 300 * 1024 * 1024;

async function prepareOne(trackId: string, role: InputRole, key: string | undefined, workDir: string, signal: AbortSignal): Promise<PreparedInput> {
  const size = key ? await storedSize(key) : null;
  if (!key || size === null || size === 0) throw new ExportError(MISSING[role], `Track ${trackId} has no stored file`);
  const local = size <= env.EXPORT_LOCAL_INPUT_MAX_MB * 1024 * 1024;
  let input: string;
  if (local) {
    input = path.join(workDir, `in_${trackId}.${safeExt(key, 'bin')}`);
    if (!fs.existsSync(input) || fs.statSync(input).size !== size) await downloadTo(key, input, signal);
  } else input = await inputLink(key);
  try {
    const probe = await probeMedia(input);
    if (role === 'sound' ? !probe.audio : !probe.video) throw new Error(`no ${role} stream`);
    return { trackId, input, local, sizeBytes: size, probe };
  } catch (error) {
    throw new ExportError(UNREADABLE[role], `Track ${trackId}: ${(error as Error).message}`);
  }
}

/** Every source file the plan reads, checked and ready. The same track asked for twice (sound inside the picture file) is prepared once. */
export async function prepareInputs(wanted: Array<{ trackId: string; role: InputRole }>, workDir: string, signal: AbortSignal, onProgress?: (fraction: number) => void): Promise<Map<string, PreparedInput>> {
  const roles = new Map<string, InputRole>();
  for (const w of wanted) if (!roles.has(w.trackId) || w.role !== 'sound') roles.set(w.trackId, w.role);
  const tracks = await Track.find({ _id: { $in: [...roles.keys()] } }).select('s3Key').lean<Array<{ _id: unknown; s3Key?: string }>>();
  const keys = new Map(tracks.map((t) => [String(t._id), t.s3Key]));
  const out = new Map<string, PreparedInput>();
  let done = 0;
  for (const [trackId, role] of roles) {
    if (signal.aborted) throw new CancelledError();
    try {
      out.set(trackId, await prepareOne(trackId, role, keys.get(trackId), workDir, signal));
    } catch (error) {
      if (signal.aborted) throw new CancelledError();
      throw error;
    }
    onProgress?.(++done / roles.size);
  }
  // A picture file that is also someone's sound must really hold sound.
  for (const w of wanted) if (w.role === 'sound' && !out.get(w.trackId)?.probe.audio) throw new ExportError(UNREADABLE.sound, `Track ${w.trackId} has no sound stream`);
  return out;
}

function privateAddress(address: string): boolean {
  if (net.isIPv6(address)) {
    const a = address.toLowerCase();
    return a === '::1' || a === '::' || a.startsWith('fc') || a.startsWith('fd') || a.startsWith('fe80') || a.startsWith('::ffff:');
  }
  const [a, b] = address.split('.').map(Number);
  return a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || a >= 224 || (a === 100 && b >= 64 && b <= 127);
}

/** Downloads an outside https sound. Addresses inside the network are refused, redirects are not followed, and the size is capped. */
async function fetchOutside(url: string, filePath: string, signal: AbortSignal): Promise<void> {
  const { hostname } = new URL(url);
  const found = net.isIP(hostname) ? [{ address: hostname }] : await dns.lookup(hostname, { all: true });
  if (found.length === 0 || found.some((f) => privateAddress(f.address))) throw new Error('address not allowed');
  const res = await fetch(url, { redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(120_000)]) });
  if (!res.ok || !res.body) throw new Error(`status ${res.status}`);
  if (Number(res.headers.get('content-length') ?? 0) > MAX_SOUND_BYTES) throw new Error('too large');
  let bytes = 0;
  const body = Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]);
  body.on('data', (chunk: Buffer) => { bytes += chunk.length; if (bytes > MAX_SOUND_BYTES) body.destroy(new Error('too large')); });
  await pipeline(body, fs.createWriteStream(filePath));
}

/** Copies each added sound into the work folder and checks it holds sound. `src` is Cue's own asset address or an https one (utils/editSchema.ts). */
export async function prepareSounds<T extends { src: string }>(sounds: T[], workDir: string, signal: AbortSignal): Promise<Array<T & { path: string }>> {
  const paths = new Map<string, string>();
  const out: Array<T & { path: string }> = [];
  for (const sound of sounds) {
    let filePath = paths.get(sound.src);
    if (!filePath) {
      filePath = path.join(workDir, `sound_${paths.size}`);
      try {
        const own = /^\/api\/setups\/assets\/([\w.-]+)$/.exec(sound.src);
        if (own) await downloadTo(`uploads/setup-assets/${own[1]}`, filePath, signal);
        else await fetchOutside(sound.src, filePath, signal);
        if (!(await probeMedia(filePath)).audio) throw new Error('no sound stream');
      } catch (error) {
        if (signal.aborted) throw new CancelledError();
        throw new ExportError(SOUND_FAILED, `Sound ${sound.src.slice(0, 80)}: ${(error as Error).message}`);
      }
      paths.set(sound.src, filePath);
    }
    out.push({ ...sound, path: filePath });
  }
  return out;
}
