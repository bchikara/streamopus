import fs from 'fs';
import os from 'os';
import path from 'path';
import { run } from './probe';
import { ffArgs } from '../../utils/ffmpegInput';

/**
 * Pictures added to a show for the editor (image clips): read by their content, never their name, then
 * made into one file every browser and ffmpeg draw the same way. A phone photo's EXIF turn is applied to
 * the pixels (browsers turn by EXIF, ffmpeg does not, so leaving it would draw the photo sideways in one
 * of them), HEIC is decoded (browsers other than Safari cannot show it), and the long side is held to
 * MAX_SIDE. The result is a JPEG, or a PNG when the picture was a PNG or WebP (they may be see-through),
 * plus a small JPEG for the media bin.
 */

export type StillKind = 'jpg' | 'png' | 'webp' | 'heic' | 'avif';
export const MAX_STILL_BYTES = 40 * 1024 * 1024;
export const MAX_SIDE = 4096;
const THUMB_W = 320;
export const NOT_STILL = 'Use a JPG, PNG, WebP or HEIC picture.';

const ascii = (b: Buffer, from: number, to: number) => b.subarray(from, to).toString('latin1');
const HEIF_BRANDS = /^(heic|heix|hevc|hevx|heim|heis|mif1|msf1)$/;

/** What a file's first bytes say it is, when it is a picture the editor takes. Pure. */
export function sniffStill(head: Buffer): StillKind | null {
  if (head.length < 12) return null;
  if (head[0] === 0x89 && ascii(head, 1, 4) === 'PNG') return 'png';
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'jpg';
  if (ascii(head, 0, 4) === 'RIFF' && ascii(head, 8, 12) === 'WEBP') return 'webp';
  if (ascii(head, 4, 8) === 'ftyp') {
    const brand = ascii(head, 8, 12);
    if (brand === 'avif' || brand === 'avis') return 'avif';
    if (HEIF_BRANDS.test(brand)) return 'heic';
  }
  return null;
}

/**
 * The EXIF orientation of a JPEG (1 to 8; 1 = upright), read from its APP1 segment. Pure. 1 when there is
 * none or it cannot be read.
 */
export function exifOrientation(b: Buffer): number {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return 1;
  let at = 2;
  while (at + 4 <= b.length && b[at] === 0xff) {
    const marker = b[at + 1];
    const len = b.readUInt16BE(at + 2);
    if (marker === 0xda || len < 2) break;
    if (marker === 0xe1 && ascii(b, at + 4, at + 10) === 'Exif\0\0') return orientationIn(b.subarray(at + 10, at + 2 + len));
    at += 2 + len;
  }
  return 1;
}

function orientationIn(tiff: Buffer): number {
  if (tiff.length < 8) return 1;
  const le = ascii(tiff, 0, 2) === 'II';
  const u16 = (o: number) => (le ? tiff.readUInt16LE(o) : tiff.readUInt16BE(o));
  const u32 = (o: number) => (le ? tiff.readUInt32LE(o) : tiff.readUInt32BE(o));
  const ifd = u32(4);
  if (ifd + 2 > tiff.length) return 1;
  const count = u16(ifd);
  for (let i = 0; i < count; i++) {
    const e = ifd + 2 + i * 12;
    if (e + 12 > tiff.length) break;
    if (u16(e) === 0x0112) { const v = u16(e + 8); return v >= 1 && v <= 8 ? v : 1; }
  }
  return 1;
}

/** ffmpeg filters that turn stored pixels upright for an EXIF orientation. Pure. */
export function uprightFilter(orientation: number): string {
  switch (orientation) {
    case 2: return 'hflip';
    case 3: return 'hflip,vflip';
    case 4: return 'vflip';
    case 5: return 'transpose=0';
    case 6: return 'transpose=1';
    case 7: return 'transpose=3';
    case 8: return 'transpose=2';
    default: return '';
  }
}

export interface Still { bytes: Buffer; ext: 'jpg' | 'png'; mime: string; thumb: Buffer; width: number; height: number }
export type StillResult = { ok: true; still: Still } | { ok: false; status: number; message: string };

async function size(file: string): Promise<{ w: number; h: number } | null> {
  const r = await run('ffprobe', ffArgs('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file]), 30_000);
  const [w, h] = r.out.trim().split('\n')[0]?.split(',').map(Number) ?? [];
  return w > 0 && h > 0 ? { w, h } : null;
}

/** HEIC through ffmpeg (7.1+ joins the tiles of a phone photo); else libheif's heif-convert when the server has it. */
async function decodeHeic(input: string, dir: string): Promise<string | null> {
  const out = path.join(dir, 'heic.png');
  const a = await run('ffmpeg', ffArgs('ffmpeg', ['-v', 'error', '-y', '-i', input, '-frames:v', '1', out]), 120_000);
  if (a.code === 0 && fs.existsSync(out) && (await size(out))) return out;
  const b = await run('heif-convert', [input, out], 120_000);
  return b.code === 0 && fs.existsSync(out) ? out : null;
}

/** Checks a picture by its content and makes the stored file and its bin thumbnail. Never throws. */
export async function prepareStill(buffer: Buffer): Promise<StillResult> {
  if (buffer.length > MAX_STILL_BYTES) return { ok: false, status: 413, message: 'Pictures can be up to 40 MB.' };
  const kind = sniffStill(buffer.subarray(0, 64));
  if (!kind) return { ok: false, status: 415, message: NOT_STILL };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-still-'));
  try {
    let input = path.join(dir, `in.${kind}`);
    fs.writeFileSync(input, buffer);
    if (kind === 'heic') {
      const decoded = await decodeHeic(input, dir);
      if (!decoded) return { ok: false, status: 415, message: 'This HEIC photo could not be read here. On iPhone set Camera, Formats to Most Compatible, or export it as JPG.' };
      input = decoded;
    }
    const before = await size(input);
    if (!before) return { ok: false, status: 415, message: NOT_STILL };
    const ext: 'jpg' | 'png' = kind === 'png' || kind === 'webp' ? 'png' : 'jpg';
    const turn = kind === 'jpg' ? uprightFilter(exifOrientation(buffer)) : '';
    const fit = `scale=w='min(${MAX_SIDE},iw)':h='min(${MAX_SIDE},ih)':force_original_aspect_ratio=decrease:force_divisible_by=2`;
    const out = path.join(dir, `out.${ext}`);
    const thumb = path.join(dir, 'thumb.jpg');
    const chain = [turn, fit].filter(Boolean).join(',');
    // ffmpeg 8 turns a JPEG by its EXIF itself and older ones do not: its own turn is switched off and ours applied, the same on every version.
    const made = await run('ffmpeg', ffArgs('ffmpeg', ['-v', 'error', '-y', '-noautorotate', '-i', input, '-frames:v', '1', '-vf', chain, ...(ext === 'jpg' ? ['-q:v', '2'] : []), out]), 120_000);
    if (made.code !== 0 || !fs.existsSync(out)) return { ok: false, status: 415, message: NOT_STILL };
    await run('ffmpeg', ffArgs('ffmpeg', ['-v', 'error', '-y', '-i', out, '-frames:v', '1', '-vf', `scale=${THUMB_W}:-2`, '-q:v', '4', thumb]), 60_000);
    const dims = await size(out);
    if (!dims || !fs.existsSync(thumb)) return { ok: false, status: 415, message: NOT_STILL };
    return { ok: true, still: { bytes: fs.readFileSync(out), ext, mime: ext === 'png' ? 'image/png' : 'image/jpeg', thumb: fs.readFileSync(thumb), width: dims.w, height: dims.h } };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
