/**
 * Scene media is judged by its content (services/setupAssets.ts): each
 * picture, video, PDF and office type is recognised from its first bytes,
 * whatever it is called, and text pretending to be a picture is not.
 * Run: npx tsx src/services/__checks__/setup-assets.check.ts
 */
import { sniffAsset } from '../setupAssets';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; process.stdout.write(`ok   ${name}\n`); return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}

const pad = (b: Buffer) => Buffer.concat([b, Buffer.alloc(32)]);
const kind = (b: Buffer) => JSON.stringify(sniffAsset(pad(b)));
const box = (brand: string) => Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from(`ftyp${brand}`, 'latin1')]);

check(kind(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) === '{"kind":"image","ext":"png"}', 'PNG');
check(kind(Buffer.from([0xff, 0xd8, 0xff, 0xe0])) === '{"kind":"image","ext":"jpg"}', 'JPEG');
check(kind(Buffer.from('GIF89a', 'latin1')) === '{"kind":"image","ext":"gif"}', 'GIF');
check(kind(Buffer.from('RIFF\u0000\u0000\u0000\u0000WEBPVP8 ', 'latin1')) === '{"kind":"image","ext":"webp"}', 'WebP');
check(kind(Buffer.from('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"></svg>')) === '{"kind":"image","ext":"svg"}', 'SVG with a prolog');
check(kind(Buffer.from('﻿  <svg viewBox="0 0 1 1"></svg>')) === '{"kind":"image","ext":"svg"}', 'SVG with a BOM');
check(kind(Buffer.from('<html><body>not svg</body></html>')) === '{"kind":"sound"}', 'HTML is not a picture (left to the sound check, which refuses it)');
check(kind(Buffer.from('this is plain text, not a picture')) === '{"kind":"sound"}', 'text named .png is not a picture');
check(kind(box('isom')) === '{"kind":"video","ext":"mp4"}', 'MP4');
check(kind(box('qt  ')) === '{"kind":"video","ext":"mov"}', 'QuickTime MOV');
check(kind(box('M4A ')) === '{"kind":"sound"}', 'M4A is a sound');
check(kind(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])) === '{"kind":"video","ext":"webm"}', 'WebM');
check(kind(Buffer.from('%PDF-1.7\n')) === '{"kind":"pdf"}', 'PDF');
check(kind(Buffer.from('PK\u0003\u0004', 'latin1')) === '{"kind":"office"}', 'PowerPoint or Keynote (zip)');
check(sniffAsset(Buffer.from('tiny')) === null, 'too short to tell');

process.stdout.write(`${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0); // r2Service keeps a client open
