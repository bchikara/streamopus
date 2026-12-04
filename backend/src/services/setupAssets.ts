import { execFile } from 'child_process';
import { randomUUID } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { Readable } from 'stream';
import { promisify } from 'util';
import { uploadDirect } from './r2Service';
import { checkSound, SOUND_MIME, type SoundFormat } from './soundFiles';
import { pdfPageTexts } from './slideNotes';
import { ffArgs } from '../utils/ffmpegInput';

/**
 * Files used as scene layers (controllers/setupAssetController.ts). The type
 * is decided by the content, never the name or the browser's word for it,
 * because the stream renderer draws whatever is stored: a text file named
 * .png would be a broken picture on air. Videos must use a codec every
 * browser and the stream's headless Chrome can play (H.264, VP8, VP9, AV1);
 * a QuickTime file with H.264 inside is rewrapped as MP4 without re-encoding.
 * PDFs are turned into one picture per page for a slideshow.
 */

const run = promisify(execFile);
export const KEY_PREFIX = 'uploads/setup-assets/';
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 100 * 1024 * 1024;
export const MAX_PDF_BYTES = 50 * 1024 * 1024;
export const MAX_SLIDES = 60;

export type ImageType = 'png' | 'jpg' | 'gif' | 'webp' | 'svg';
export type Sniffed = { kind: 'image'; ext: ImageType } | { kind: 'video'; ext: 'mp4' | 'webm' | 'mov' } | { kind: 'sound' } | { kind: 'pdf' } | { kind: 'office' } | null;
const IMAGE_MIME: Record<ImageType, string> = { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml' };

const ascii = (b: Buffer, from: number, to: number) => b.subarray(from, to).toString('latin1');

/** What a file's first bytes say it is. Pure (checked by __checks__/setup-assets.check.ts). */
export function sniffAsset(head: Buffer): Sniffed {
  if (head.length < 12) return null;
  if (head[0] === 0x89 && ascii(head, 1, 4) === 'PNG') return { kind: 'image', ext: 'png' };
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return { kind: 'image', ext: 'jpg' };
  if (ascii(head, 0, 4) === 'GIF8') return { kind: 'image', ext: 'gif' };
  if (ascii(head, 0, 4) === 'RIFF' && ascii(head, 8, 12) === 'WEBP') return { kind: 'image', ext: 'webp' };
  if (ascii(head, 0, 5) === '%PDF-') return { kind: 'pdf' };
  if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return { kind: 'video', ext: 'webm' };
  if (ascii(head, 4, 8) === 'ftyp') {
    const brand = ascii(head, 8, 12);
    if (/^(M4A |M4B |M4P )$/.test(brand)) return { kind: 'sound' };
    return { kind: 'video', ext: brand === 'qt  ' ? 'mov' : 'mp4' };
  }
  if (ascii(head, 0, 4) === 'PK\u0003\u0004') return { kind: 'office' };
  const text = head.toString('utf8').replace(/^﻿/, '').trimStart();
  if (/^(<\?xml|<svg|<!--|<!DOCTYPE svg)/i.test(text) && /<svg[\s>]/i.test(head.toString('utf8'))) return { kind: 'image', ext: 'svg' };
  return { kind: 'sound' }; // MP3, WAV, AAC and OGG are decided by checkSound, which refuses anything else
}

export type Stored = { ok: true; url: string; kind: 'image' | 'video' | 'sound' } | { ok: false; status: number; message: string };
const refuse = (message: string, status = 400): Stored => ({ ok: false, status, message });

async function store(buffer: Buffer, file: string, mimeType: string, fileType: 'image' | 'video' | 'audio'): Promise<string> {
  await uploadDirect({ fileName: file, fileType, mimeType, stream: Readable.from(buffer), fileSize: buffer.length, customKey: `${KEY_PREFIX}${file}` });
  return `/api/setups/assets/${file}`;
}

function withTemp<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-asset-'));
  return fn(dir).finally(() => fs.rmSync(dir, { recursive: true, force: true }));
}

const PLAYABLE = new Set(['h264', 'vp8', 'vp9', 'av1']);

/** Checks a video's codec and, for a QuickTime file, rewraps it as MP4. Answers the bytes to store. */
export async function playableVideo(buffer: Buffer, ext: 'mp4' | 'webm' | 'mov'): Promise<{ ok: true; bytes: Buffer; ext: 'mp4' | 'webm' } | { ok: false; message: string }> {
  return withTemp(async (dir) => {
    const input = path.join(dir, `in.${ext}`);
    fs.writeFileSync(input, buffer);
    let codec = '';
    try {
      const { stdout } = await run('ffprobe', ffArgs('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', input]), { timeout: 60_000 });
      codec = stdout.trim().split('\n')[0] ?? '';
    } catch { return { ok: false, message: 'That video could not be read. Export it as MP4 and try again.' }; }
    if (!codec) return { ok: false, message: 'That file has no picture. For sound, add a Sound file source.' };
    if (codec === 'hevc') return { ok: false, message: 'This video is HEVC (H.265, the iPhone default), which the stream cannot play. Export it as MP4 with H.264, or on iPhone set Camera, Formats to Most Compatible.' };
    if (!PLAYABLE.has(codec)) return { ok: false, message: `This video uses ${codec.toUpperCase()}, which the stream cannot play. Export it as MP4 with H.264.` };
    if (ext !== 'mov') return { ok: true, bytes: buffer, ext };
    const out = path.join(dir, 'out.mp4');
    try { await run('ffmpeg', ffArgs('ffmpeg', ['-v', 'error', '-y', '-i', input, '-map', '0:v:0', '-map', '0:a:0?', '-c', 'copy', '-movflags', '+faststart', out]), { timeout: 120_000 }); } catch { return { ok: false, message: 'That MOV file could not be converted. Export it as MP4 and try again.' }; }
    return { ok: true, bytes: fs.readFileSync(out), ext: 'mp4' };
  });
}

const WRONG = 'Use a PNG, JPG, GIF, WebP or SVG image, an MP4 or WebM video, or an MP3, WAV or M4A sound.';

/** Checks one uploaded file by its content and stores it. `want` is what the source asked for, so a picture is not saved as a sound. */
export async function storeAsset(buffer: Buffer, want: 'image' | 'video' | 'sound' | 'any'): Promise<Stored> {
  const kind = sniffAsset(buffer.subarray(0, 512));
  if (kind?.kind === 'pdf') return refuse('For a PDF, use Import slides from a PDF in an Image slideshow.');
  if (kind?.kind === 'office') return refuse('PowerPoint and Keynote files can’t be shown directly. Export the deck as a PDF, then use Import slides from a PDF.');
  if (!kind || (want !== 'any' && kind.kind !== want)) return refuse(want === 'image' ? 'Use a PNG, JPG, GIF, WebP or SVG image.' : want === 'video' ? 'Use an MP4 or WebM video. For music or a jingle, add a Sound file source.' : want === 'sound' ? 'Use an MP3, WAV or M4A sound file.' : WRONG);
  if (kind.kind === 'image') {
    if (buffer.length > MAX_IMAGE_BYTES) return refuse('Images can be up to 8 MB.', 413);
    return { ok: true, kind: 'image', url: await store(buffer, `${randomUUID()}.${kind.ext}`, IMAGE_MIME[kind.ext], 'image') };
  }
  if (kind.kind === 'video') {
    const v = await playableVideo(buffer, kind.ext);
    if (!v.ok) return refuse(v.message);
    return { ok: true, kind: 'video', url: await store(v.bytes, `${randomUUID()}.${v.ext}`, `video/${v.ext}`, 'video') };
  }
  const checked = await checkSound(buffer);
  if (!checked.ok) return refuse(want === 'sound' ? checked.message : WRONG);
  // Scene sounds are public (the stream renderer has no account) and named s-<uuid>; the editor's private sounds are not.
  const format: SoundFormat = checked.format;
  return { ok: true, kind: 'sound', url: await store(buffer, `s-${randomUUID()}.${format}`, SOUND_MIME[format], 'audio') };
}

async function hasTool(cmd: string): Promise<boolean> {
  try { await run(cmd, ['-v'], { timeout: 5_000 }); return true; } catch (e) { return (e as { code?: unknown }).code !== 'ENOENT'; }
}

/**
 * One JPEG per page, the long side at most 1920 px. Uses Poppler's pdftoppm
 * when the server has it, else Ghostscript in safe mode; one of the two must
 * be installed (apt install poppler-utils, or ghostscript).
 */
async function renderPages(input: string, dir: string, pages: number): Promise<string[]> {
  if (await hasTool('pdftoppm')) {
    await run('pdftoppm', ['-jpeg', '-jpegopt', 'quality=90', '-scale-to', '1920', '-l', String(pages), input, path.join(dir, 'p')], { timeout: 180_000 });
  } else if (await hasTool('gs')) {
    await run('gs', ['-dSAFER', '-dBATCH', '-dNOPAUSE', '-dQUIET', '-sDEVICE=jpeg', '-dJPEGQ=90', '-r144', '-dTextAlphaBits=4', '-dGraphicsAlphaBits=4', `-dLastPage=${pages}`, `-sOutputFile=${path.join(dir, 'p-%03d.jpg')}`, input], { timeout: 180_000 });
  } else {
    throw new Error('no PDF renderer (install poppler-utils or ghostscript)');
  }
  const files = fs.readdirSync(dir).filter((f) => /^p-\d+\.jpg$/.test(f)).sort((a, b) => Number(a.match(/\d+/)?.[0]) - Number(b.match(/\d+/)?.[0])).map((f) => path.join(dir, f));
  for (const f of files) await fitLongSide(f);
  return files;
}

/** Ghostscript renders at a fixed resolution: a big page is scaled down so its long side is at most 1920 px. */
async function fitLongSide(file: string): Promise<void> {
  const out = `${file}.fit.jpg`;
  const scale = "scale=w='if(gte(iw,ih),min(1920,iw),-2)':h='if(gte(iw,ih),-2,min(1920,ih))'";
  try { await run('ffmpeg', ffArgs('ffmpeg', ['-v', 'error', '-y', '-i', file, '-vf', scale, '-q:v', '3', out]), { timeout: 30_000 }); fs.renameSync(out, file); } catch { /* keep the full-size page */ }
}

export type Slides = { ok: true; urls: string[]; more: boolean; texts: string[] } | { ok: false; status: number; message: string };

/** Turns a PDF's pages (up to MAX_SLIDES) into stored pictures for a slideshow. */
export async function storeSlides(buffer: Buffer): Promise<Slides> {
  const kind = sniffAsset(buffer.subarray(0, 512));
  if (kind?.kind === 'office') return refuse('PowerPoint and Keynote files can’t be read here. Export the deck as a PDF first (File, Export, PDF) and import that.') as Slides;
  if (kind?.kind !== 'pdf') return refuse('Choose a PDF. From PowerPoint, Keynote or Google Slides, export or download the deck as a PDF first.') as Slides;
  return withTemp(async (dir) => {
    const input = path.join(dir, 'in.pdf');
    fs.writeFileSync(input, buffer);
    let files: string[];
    // One page past the limit, only to know the deck was longer.
    try { files = await renderPages(input, dir, MAX_SLIDES + 1); } catch { return refuse('That PDF could not be read. If it has a password, remove it and export again.') as Slides; }
    if (!files.length) return refuse('That PDF has no pages.') as Slides;
    const urls: string[] = [];
    for (const f of files.slice(0, MAX_SLIDES)) urls.push(await store(fs.readFileSync(f), `${randomUUID()}.jpg`, 'image/jpeg', 'image'));
    // Each page's text becomes that slide's default speaker notes (services/slideNotes.ts).
    const texts = await pdfPageTexts(input, urls.length);
    return { ok: true, urls, more: files.length > MAX_SLIDES, texts };
  });
}
