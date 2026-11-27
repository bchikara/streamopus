import { execFile, spawn } from 'child_process';
import { randomUUID } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { Readable } from 'stream';
import { promisify } from 'util';
import { deleteObject, uploadDirect } from './r2Service';
import { ffArgs } from '../utils/ffmpegInput';

/**
 * Checking and storing a sound uploaded for the editor. The type is decided
 * by the file's content, never its name or the browser's word for it: the
 * first bytes must be one of the accepted containers (`sniffAudio`), and
 * ffprobe must then find sound in it and no picture other than an MP3's
 * cover art, so a video or anything else renamed to .mp3 is refused.
 */

const execFileAsync = promisify(execFile);

export const MAX_SOUND_BYTES = 50 * 1024 * 1024;
/** Longer than any music bed or episode-length voiceover; a ceiling for storage and the waveform. */
export const MAX_SOUND_SEC = 3 * 3600;
export const PEAKS_PER_SEC = 20;
export const SOUND_KEY_PREFIX = 'uploads/setup-assets/';

export type SoundFormat = 'mp3' | 'wav' | 'm4a' | 'ogg' | 'aac';
export const SOUND_MIME: Record<SoundFormat, string> = { mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', ogg: 'audio/ogg', aac: 'audio/aac' };
/** What ffprobe must call each container, so the first bytes and the decoder agree. */
const PROBE_NAMES: Record<SoundFormat, RegExp> = { mp3: /\bmp3\b/, wav: /\bwav\b/, m4a: /\b(mov|mp4|m4a)\b/, ogg: /\bogg\b/, aac: /\baac\b/ };
const M4A_BRANDS = /^(M4A |M4B |mp42|mp41|isom|iso2|dash|M4P )$/;

const ascii = (b: Buffer, from: number, to: number) => b.subarray(from, to).toString('latin1');

/** The container a file's first bytes say it is, or null. Pure (checked by __checks__/sound-files.check.ts). */
export function sniffAudio(head: Buffer): SoundFormat | null {
  if (head.length < 12) return null;
  if (ascii(head, 0, 4) === 'RIFF' && ascii(head, 8, 12) === 'WAVE') return 'wav';
  if (ascii(head, 0, 4) === 'OggS') return 'ogg';
  if (ascii(head, 4, 8) === 'ftyp') return M4A_BRANDS.test(ascii(head, 8, 12)) ? 'm4a' : null;
  if (ascii(head, 0, 3) === 'ID3') return 'mp3';
  if (head[0] === 0xff && (head[1] & 0xf6) === 0xf0) return 'aac';
  // MPEG audio frame sync: 11 set bits, a version that is not reserved and a layer that is not reserved.
  if (head[0] === 0xff && (head[1] & 0xe0) === 0xe0 && (head[1] & 0x18) !== 0x08 && (head[1] & 0x06) !== 0) return 'mp3';
  return null;
}

interface ProbeOut { format?: { format_name?: string; duration?: string }; streams?: Array<{ codec_type?: string; disposition?: { attached_pic?: number } }> }

/** Reads a file's container and streams. Null when ffprobe cannot read it. */
async function probe(file: string): Promise<ProbeOut | null> {
  try {
    const { stdout } = await execFileAsync('ffprobe', ffArgs('ffprobe', ['-v', 'error', '-show_entries', 'format=format_name,duration:stream=codec_type:stream_disposition=attached_pic', '-of', 'json', file]), { timeout: 60_000, maxBuffer: 4 * 1024 * 1024 });
    return JSON.parse(stdout) as ProbeOut;
  } catch {
    return null;
  }
}

/** Loudest sample per 50 ms (0..255) of the whole file, read at 8 kHz mono. */
function readPeaks(file: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const per = 8000 / PEAKS_PER_SEC;
    const child = spawn('ffmpeg', ffArgs('ffmpeg', ['-v', 'error', '-i', file, '-vn', '-ac', '1', '-ar', '8000', '-f', 's16le', '-']), { stdio: ['ignore', 'pipe', 'ignore'] });
    const out: number[] = [];
    let carry: Buffer = Buffer.alloc(0);
    let max = 0;
    let n = 0;
    child.stdout.on('data', (chunk: Buffer) => {
      const data = carry.length ? Buffer.concat([carry, chunk]) : chunk;
      const whole = data.length - (data.length % 2);
      for (let i = 0; i < whole; i += 2) {
        max = Math.max(max, Math.abs(data.readInt16LE(i)));
        if (++n === per) { out.push(Math.min(255, Math.round((max / 32768) * 255))); max = 0; n = 0; }
      }
      carry = data.subarray(whole);
    });
    const timer = setTimeout(() => child.kill('SIGKILL'), 120_000);
    child.once('error', (e) => { clearTimeout(timer); reject(e); });
    child.once('close', (code) => { clearTimeout(timer); if (code !== 0) { reject(new Error(`ffmpeg exit ${code}`)); return; } if (n > 0) out.push(Math.min(255, Math.round((max / 32768) * 255))); resolve(Buffer.from(out)); });
  });
}

/** `buffer`: present when the upload was converted (a take recorded in the browser); store these bytes instead. */
export type CheckedSound = { ok: true; format: SoundFormat; duration: number; peaks: Buffer; buffer?: Buffer } | { ok: false; message: string };

const REFUSED = 'Use an MP3, WAV, M4A, AAC or OGG sound file.';

/**
 * What a browser's MediaRecorder writes for a sound-only take: WebM (Chrome,
 * Firefox, Edge; EBML magic) or MP4 with a brand the M4A list does not name
 * (Safari). Pure (checked by __checks__/sound-files.check.ts).
 */
export function sniffRecorded(head: Buffer): 'webm' | 'mp4' | null {
  if (head.length < 12) return null;
  if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return 'webm';
  if (ascii(head, 4, 8) === 'ftyp' && !M4A_BRANDS.test(ascii(head, 8, 12))) return 'mp4';
  return null;
}

/**
 * A voiceover recorded in the editor, made into an M4A (AAC 192 kbps, index at
 * the front). MediaRecorder files carry no length and no seek index, so they
 * would play and seek badly; converted, the take is stored and handled like
 * any uploaded M4A. Anything with a picture is refused first. Null when it is
 * not a sound ffmpeg can read.
 */
async function convertRecorded(buffer: Buffer, kind: 'webm' | 'mp4'): Promise<Buffer | null> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-take-'));
  const input = path.join(dir, `in.${kind}`);
  const output = path.join(dir, 'out.m4a');
  try {
    fs.writeFileSync(input, buffer);
    const streams = (await probe(input))?.streams ?? [];
    if (!streams.some((s) => s.codec_type === 'audio') || streams.some((s) => s.codec_type === 'video')) return null;
    await execFileAsync('ffmpeg', ffArgs('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-i', input, '-vn', '-map', '0:a:0', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', output]), { timeout: 300_000 });
    return fs.readFileSync(output);
  } catch {
    return null;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** Decides whether an uploaded file is a sound Cue can use, by its content. A take recorded in the browser is converted first. */
export async function checkSound(buffer: Buffer): Promise<CheckedSound> {
  const format = sniffAudio(buffer.subarray(0, 64));
  if (!format) {
    const recorded = sniffRecorded(buffer.subarray(0, 64));
    const converted = recorded ? await convertRecorded(buffer, recorded) : null;
    if (!converted) return { ok: false, message: REFUSED };
    const checked = await checkSound(converted);
    return checked.ok ? { ...checked, buffer: converted } : checked;
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-sound-'));
  const file = path.join(dir, `in.${format}`);
  try {
    fs.writeFileSync(file, buffer);
    const found = await probe(file);
    const streams = found?.streams ?? [];
    const pictures = streams.filter((s) => s.codec_type === 'video' && s.disposition?.attached_pic !== 1);
    if (!found || !PROBE_NAMES[format].test(found.format?.format_name ?? '') || !streams.some((s) => s.codec_type === 'audio') || pictures.length > 0) return { ok: false, message: REFUSED };
    const duration = Number(found.format?.duration);
    if (!Number.isFinite(duration) || duration < 0.05) return { ok: false, message: 'That sound file is empty.' };
    if (duration > MAX_SOUND_SEC) return { ok: false, message: 'Sounds can be up to 3 hours long.' };
    return { ok: true, format, duration: Math.round(duration * 1000) / 1000, peaks: await readPeaks(file) };
  } catch {
    return { ok: false, message: 'That sound file could not be read.' };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** Stores a checked sound; answers with its name in storage (`<uuid>.<ext>`). */
export async function storeSound(buffer: Buffer, format: SoundFormat): Promise<string> {
  const file = `${randomUUID()}.${format}`;
  await uploadDirect({ fileName: file, fileType: 'audio', mimeType: SOUND_MIME[format], stream: Readable.from(buffer), fileSize: buffer.length, customKey: `${SOUND_KEY_PREFIX}${file}` });
  return file;
}

export const removeStoredSound = (file: string): Promise<boolean> => deleteObject(`${SOUND_KEY_PREFIX}${file}`);
