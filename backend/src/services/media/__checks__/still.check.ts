// Standalone check for pictures added in the editor (services/media/still.ts).
//
//   run (from backend/):  npx tsx src/services/media/__checks__/still.check.ts
//   needs: ffmpeg (and ImageMagick's `magick` for the HEIC part, skipped without it)
//
// Asserts: pictures are told by their bytes (PNG, JPEG, WebP, HEIC, AVIF; a video, a PDF and text are not);
// the EXIF turn of a phone photo is read and applied, so the stored picture is upright with its real size
// (browsers turn by EXIF, ffmpeg does not); a PNG stays a PNG (it may be see-through) and a JPEG a JPEG; the
// bin thumbnail is made; a text file named .jpg is refused with plain words; a HEIC photo becomes a JPEG.

import { execFileSync, spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { exifOrientation, prepareStill, sniffStill, uprightFilter } from '../still';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}

/** A JPEG with an EXIF APP1 segment holding only an orientation tag (big-endian TIFF). */
function withOrientation(jpeg: Buffer, orientation: number): Buffer {
  const tiff = Buffer.alloc(8 + 2 + 12 + 4);
  tiff.write('MM', 0, 'latin1'); tiff.writeUInt16BE(42, 2); tiff.writeUInt32BE(8, 4);
  tiff.writeUInt16BE(1, 8);
  tiff.writeUInt16BE(0x0112, 10); tiff.writeUInt16BE(3, 12); tiff.writeUInt32BE(1, 14); tiff.writeUInt16BE(orientation, 18);
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
  const head = Buffer.from([0xff, 0xe1, 0, 0]);
  head.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([jpeg.subarray(0, 2), head, body, jpeg.subarray(2)]);
}

/** The colour of one pixel of an image file. */
function pixel(file: string, x: number, y: number): number[] {
  const raw = execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', file, '-vf', `crop=2:2:${x}:${y}`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']);
  return [...raw.subarray(0, 3)];
}

async function main(): Promise<void> {
  const head = (s: string, pad = 16) => Buffer.concat([Buffer.from(s, 'latin1'), Buffer.alloc(pad)]);
  check(sniffStill(head('\x89PNG\r\n\x1a\n')) === 'png' && sniffStill(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(16)])) === 'jpg', 'PNG and JPEG by their bytes');
  check(sniffStill(head('RIFF\0\0\0\0WEBPVP8 ')) === 'webp' && sniffStill(head('\0\0\0\x18ftypheic')) === 'heic' && sniffStill(head('\0\0\0\x18ftypmif1')) === 'heic' && sniffStill(head('\0\0\0\x18ftypavif')) === 'avif', 'WebP, HEIC and AVIF by their bytes');
  check(sniffStill(head('\0\0\0\x18ftypisom')) === null && sniffStill(head('%PDF-1.7')) === null && sniffStill(head('hello world, not a picture')) === null, 'an MP4, a PDF and text are not pictures');
  check(uprightFilter(1) === '' && uprightFilter(6) === 'transpose=1' && uprightFilter(8) === 'transpose=2' && uprightFilter(3) === 'hflip,vflip', 'EXIF turns as ffmpeg filters');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'still-check-'));
  try {
    // 64x32, red, with a blue band on the left: stored on its side the way a phone does (EXIF 6 = shown turned 90 degrees clockwise).
    const jpg = path.join(dir, 'side.jpg');
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=64x32:d=1', '-frames:v', '1', '-vf', 'drawbox=x=0:y=0:w=16:h=32:color=blue:t=fill', '-q:v', '2', jpg]);
    const turned = withOrientation(fs.readFileSync(jpg), 6);
    check(exifOrientation(turned) === 6 && exifOrientation(fs.readFileSync(jpg)) === 1, 'the EXIF orientation is read; none means upright');
    const r = await prepareStill(turned);
    if (!r.ok) throw new Error(r.message);
    const out = path.join(dir, 'out.jpg');
    fs.writeFileSync(out, r.still.bytes);
    const top = pixel(out, 16, 4);
    const bottom = pixel(out, 16, 60);
    check(r.still.width === 32 && r.still.height === 64 && r.still.ext === 'jpg', 'stored upright: 32x64 as a JPEG', { w: r.still.width, h: r.still.height });
    check(top[2] > 150 && top[0] < 100 && bottom[0] > 150 && bottom[2] < 100, 'the blue band is now on top (turned, as a browser shows it)', { top, bottom });
    check(r.still.thumb.length > 100 && r.still.thumb[0] === 0xff, 'a JPEG thumbnail for the bin');

    const png = path.join(dir, 'a.png');
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=green:s=40x30:d=1', '-frames:v', '1', png]);
    const p = await prepareStill(fs.readFileSync(png));
    check(p.ok && p.still.ext === 'png' && p.still.mime === 'image/png' && p.still.width === 40, 'a PNG stays a PNG');
    const bad = await prepareStill(Buffer.from('this is a text file named photo.jpg, nothing more'));
    check(!bad.ok && bad.status === 415 && /JPG, PNG, WebP or HEIC/.test(bad.message), 'a text file is refused in plain words');

    if (spawnSync('magick', ['-version']).status === 0) {
      const heic = path.join(dir, 'a.heic');
      execFileSync('magick', [jpg, heic]);
      const h = await prepareStill(fs.readFileSync(heic));
      check(h.ok && h.still.ext === 'jpg' && h.still.width === 64 && h.still.height === 32, 'a HEIC photo becomes a JPEG of its size', h.ok ? { w: h.still.width, h: h.still.height } : h.message);
    } else process.stdout.write('  skip HEIC (no ImageMagick to make one)\n');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  process.stdout.write(`\n${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
}

void main().catch((e: unknown) => { process.stdout.write(`FAIL ${(e as Error).stack}\n`); process.exit(1); });
