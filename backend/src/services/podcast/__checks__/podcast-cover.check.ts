// Check for podcast cover art validation (../cover.ts): type and size read from the bytes of a
// PNG (IHDR) and a JPEG (baseline and progressive start-of-frame, after APP and EXIF segments),
// never from a name; square, 1400 to 3000 px, 3000 x 3000 marked as recommended; anything else
// (GIF, WebP, text, truncated files, too large) refused with words a person can act on.
//
//   run (from backend/):  npx tsx src/services/podcast/__checks__/podcast-cover.check.ts
//
// Pure: nothing running.

import { checkCover, COVER_MAX_BYTES, imageInfo } from '../cover';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) { pass++; process.stdout.write(`  ok   ${name}\n`); }
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}

function png(w: number, h: number): Buffer {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write('IHDR', 12, 'ascii');
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  b[24] = 8; b[25] = 2;
  return b;
}

function segment(marker: number, payload: Buffer): Buffer {
  const head = Buffer.alloc(4);
  head[0] = 0xff; head[1] = marker; head.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([head, payload]);
}

function jpeg(w: number, h: number, sof = 0xc0): Buffer {
  const app0 = segment(0xe0, Buffer.from('JFIF\0\x01\x01\0\0\x01\0\x01\0\0', 'binary'));
  const exif = segment(0xe1, Buffer.concat([Buffer.from('Exif\0\0', 'binary'), Buffer.alloc(200)]));
  const dqt = segment(0xdb, Buffer.alloc(65));
  const sofPayload = Buffer.alloc(15);
  sofPayload[0] = 8; sofPayload.writeUInt16BE(h, 1); sofPayload.writeUInt16BE(w, 3); sofPayload[5] = 3;
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app0, exif, dqt, segment(sof, sofPayload), Buffer.from([0xff, 0xda, 0, 2])]);
}

// 1. Reading the size from the bytes.
check(JSON.stringify(imageInfo(png(3000, 3000))) === '{"type":"image/png","width":3000,"height":3000}', 'PNG size from IHDR');
check(JSON.stringify(imageInfo(jpeg(1400, 1400))) === '{"type":"image/jpeg","height":1400,"width":1400}', 'JPEG baseline size after APP0, EXIF and DQT');
check(imageInfo(jpeg(2000, 2000, 0xc2))?.width === 2000, 'progressive JPEG');
check(imageInfo(Buffer.from('GIF89a........')) === null, 'GIF refused');
check(imageInfo(Buffer.from('RIFF....WEBPVP8 ')) === null, 'WebP refused');
check(imageInfo(Buffer.from('<html>png</html>')) === null, 'text refused whatever its name');
check(imageInfo(jpeg(3000, 3000).subarray(0, 30)) === null, 'truncated JPEG refused');
check(imageInfo(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x00])) === null, 'zero-length segment refused');

// 2. Apple's rules.
const ok3000 = checkCover(png(3000, 3000));
check(ok3000.ok && ok3000.recommended, '3000 x 3000 PNG accepted and recommended');
const ok1400 = checkCover(jpeg(1400, 1400));
check(ok1400.ok && !ok1400.recommended, '1400 x 1400 JPEG accepted, not the recommended size');
const msg = (b: Buffer) => { const r = checkCover(b); return r.ok ? '' : r.message; };
check(/square/.test(msg(png(3000, 2000))), 'not square refused', msg(png(3000, 2000)));
check(/at least 1400/.test(msg(png(1000, 1000))), 'too small refused', msg(png(1000, 1000)));
check(/at most 3000/.test(msg(jpeg(4000, 4000))), 'too large refused', msg(jpeg(4000, 4000)));
check(/JPG or PNG/.test(msg(Buffer.from('GIF89a'))), 'other type refused');
check(/10 MB/.test(msg(Buffer.concat([png(3000, 3000), Buffer.alloc(COVER_MAX_BYTES)]))), 'over 10 MB refused');

process.stdout.write(`\npodcast-cover: ${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
