// Standalone check for thumbnail drawing and the size cap (services/thumbnails/render.ts).
//
//   run (from backend/):  npx tsx src/services/thumbnails/__checks__/thumb-render.check.ts
//   needs: ffmpeg with libass
//
// Draws real thumbnails from a generated frame and logo. Asserts: every layout in every shape comes out at
// its size (1280x720, 1080x1920, 1400x1400) and under 2 MB as JPG and PNG; the title is drawn (pixels change
// against the same design with no title) and only inside its text box (plus outline room); the logo shows
// in its corner; a design with no frame uses the panel colour; white text with no outline on a white panel
// raises the contrast warning (so does dark text over the fade) and the outline clears it; a noisy picture as PNG under a tight cap drops to
// a palette or turns into a JPG and is under the cap; the JPG ladder lowers quality until it fits; the
// episode image is written into an MP3 and an M4A as their attached picture without touching the sound.

import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { encodeUnderCap, encodeJpg, renderThumbnail, YOUTUBE_MAX_BYTES } from '../render';
import { embedArgs } from '../episodeImage';
import { DEFAULT_DESIGN, THUMB_ASPECTS, THUMB_LAYOUTS, THUMB_SIZE, geometry, type ThumbDesign } from '../../../utils/thumbDesign';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}

const ff = (args: string[]) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args]);
const size = (file: string): { w: number; h: number } => {
  const [w, h] = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file]).toString().trim().split(',').map(Number);
  return { w, h };
};
const rgb = (file: string): Buffer => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { maxBuffer: 64 * 1024 * 1024 });

async function draw(design: ThumbDesign, frame: string | null, logo: string | null): Promise<{ png: Buffer; warnings: string[]; path: string; cleanup: () => void }> {
  const r = await renderThumbnail({ design, framePath: frame, logoPath: logo });
  return { png: rgb(r.pngPath), warnings: r.warnings, path: r.pngPath, cleanup: r.cleanup };
}

/** Pixels that differ between two drawings, and whether all sit inside the box grown by `margin`. */
function diffInside(a: Buffer, b: Buffer, w: number, box: { x: number; y: number; w: number; h: number }, margin: number): { changed: number; outside: number } {
  let changed = 0, outside = 0;
  for (let p = 0; p < a.length / 3; p++) {
    const i = p * 3;
    if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) < 30) continue;
    changed++;
    const x = p % w, y = Math.floor(p / w);
    if (x < box.x - margin || x > box.x + box.w + margin || y < box.y - margin || y > box.y + box.h + margin) outside++;
  }
  return { changed, outside };
}

async function shapes(frame: string, logo: string): Promise<void> {
  for (const aspect of THUMB_ASPECTS) {
    for (const layout of THUMB_LAYOUTS) {
      const design: ThumbDesign = { ...DEFAULT_DESIGN, aspect, layout, t: 1, title: 'The one habit that changed my mornings', logo: true };
      const r = await renderThumbnail({ design, framePath: frame, logoPath: logo });
      try {
        const want = THUMB_SIZE[aspect];
        const got = size(r.pngPath);
        check(got.w === want.w && got.h === want.h, `${layout} ${aspect}: ${want.w}x${want.h}`, got);
        for (const format of ['jpg', 'png'] as const) {
          const enc = await encodeUnderCap(r.pngPath, format);
          check(enc.bytes.length <= YOUTUBE_MAX_BYTES && enc.bytes.length > 10_000, `${layout} ${aspect} ${format}: under 2 MB`, enc.bytes.length);
        }
        const bare = await draw({ ...design, title: '', logo: false }, frame, null);
        const titled = await draw({ ...design, logo: false }, frame, null);
        const g = geometry(layout, aspect);
        const d = diffInside(bare.png, titled.png, g.w, g.text, Math.round(r.fit.fontPx * 0.45));
        check(d.changed > 500, `${layout} ${aspect}: title drawn`, d);
        check(d.outside < d.changed * 0.01, `${layout} ${aspect}: title inside its box`, d);
        bare.cleanup(); titled.cleanup();
      } finally {
        r.cleanup();
      }
    }
  }
}

async function details(frame: string, logo: string, white: string): Promise<void> {
  const design: ThumbDesign = { ...DEFAULT_DESIGN, t: 1, title: '' };
  const plain = await draw({ ...design, logo: false }, frame, null);
  const withLogo = await draw({ ...design, logo: true }, frame, logo);
  const g = geometry('bottom', '16:9');
  const corner = diffInside(plain.png, withLogo.png, g.w, { x: g.logo.x - g.logo.h * 4, y: g.logo.y, w: g.logo.h * 4, h: g.logo.h }, 2);
  check(corner.changed > 500 && corner.outside === 0, 'logo drawn in the top-right corner', corner);
  plain.cleanup(); withLogo.cleanup();
  const none = await draw({ ...design, panel: '#2040A0', layout: 'center' }, null, null);
  const mid = (g.h / 2) * g.w * 3 + (g.w / 2) * 3;
  check(Math.abs(none.png[mid + 2] - Math.round(0xA0 * 0.55)) < 12, 'no frame: the panel colour (dimmed by center) fills it', [...none.png.subarray(mid, mid + 3)]);
  none.cleanup();
  const bad = await draw({ ...design, layout: 'center', title: 'Read me', outline: false, textColor: '#FFFFFF', panel: '#FFFFFF' }, white, null);
  const badTop = await draw({ ...design, layout: 'tag', title: 'Read me', accent: '#C7F000' }, white, null);
  const flagged = await draw({ ...design, layout: 'panel', title: 'Read me', outline: false, textColor: '#FFFFFF', panel: '#F4F4F4' }, white, null);
  const fixed = await draw({ ...design, layout: 'panel', title: 'Read me', outline: true, textColor: '#FFFFFF', panel: '#F4F4F4' }, white, null);
  const dark = await draw({ ...design, layout: 'bottom', title: 'Read me', outline: false, textColor: '#222222' }, white, null);
  check(flagged.warnings.includes('contrast'), 'white text, no outline, on a white panel: contrast warning', flagged.warnings);
  check(dark.warnings.includes('contrast'), 'dark text over the dark fade: contrast warning', dark.warnings);
  dark.cleanup();
  check(!fixed.warnings.includes('contrast'), 'the outline clears it', fixed.warnings);
  check(!bad.warnings.includes('contrast'), 'center layout dims the frame enough for white text', bad.warnings);
  check(!badTop.warnings.includes('contrast'), 'tag layout reads on its own label boxes', badTop.warnings);
  for (const r of [bad, badTop, flagged, fixed]) r.cleanup();
}

async function caps(dir: string): Promise<void> {
  const noisy = path.join(dir, 'noisy.png');
  ff(['-f', 'lavfi', '-i', 'nullsrc=s=1280x720,geq=random(1)*255:random(2)*255:random(3)*255', '-frames:v', '1', noisy]);
  const raw = fs.statSync(noisy).size;
  check(raw > 2_000_000, 'noise PNG starts over 2 MB', raw);
  const png = await encodeUnderCap(noisy, 'png');
  check(png.bytes.length <= YOUTUBE_MAX_BYTES, 'PNG over the cap is made to fit', { bytes: png.bytes.length, format: png.format, converted: png.converted });
  const tight = await encodeUnderCap(noisy, 'png', 300_000);
  check(tight.converted && tight.format === 'jpg' && tight.bytes.length <= 300_000, 'PNG that cannot fit becomes a JPG under the cap', { bytes: tight.bytes.length, q: tight.quality });
  const best = await encodeJpg(noisy, 2);
  const jpg = await encodeUnderCap(noisy, 'jpg', Math.round(best.length * 0.5));
  check(jpg.bytes.length <= best.length * 0.5 && (jpg.quality ?? 0) > 2, 'JPG lowers its quality to fit', { bytes: jpg.bytes.length, best: best.length, q: jpg.quality });
  const shrink = await encodeUnderCap(noisy, 'jpg', 60_000);
  check(shrink.bytes.length <= 60_000 && shrink.scale < 1, 'JPG shrinks only when the lowest quality is too big', { bytes: shrink.bytes.length, scale: shrink.scale });
}

/** The episode image goes into an MP3 and an M4A as their attached picture, the sound copied untouched. */
function episode(dir: string): void {
  const cover = path.join(dir, 'cover.jpg');
  ff(['-f', 'lavfi', '-i', 'testsrc2=s=1400x1400:d=1', '-frames:v', '1', cover]);
  for (const format of ['mp3', 'm4a'] as const) {
    const audio = path.join(dir, `ep.${format}`);
    ff(['-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', ...(format === 'mp3' ? ['-c:a', 'libmp3lame'] : ['-c:a', 'aac']), audio]);
    const out = path.join(dir, `ep-cover.${format}`);
    execFileSync('ffmpeg', embedArgs(audio, cover, out, format));
    const streams = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name:stream_disposition=attached_pic', '-of', 'json', out]).toString();
    const parsed = JSON.parse(streams) as { streams: Array<{ codec_type: string; codec_name: string; disposition?: { attached_pic?: number } }> };
    const pic = parsed.streams.find((x) => x.codec_type === 'video');
    const snd = parsed.streams.find((x) => x.codec_type === 'audio');
    check(pic?.disposition?.attached_pic === 1, `${format}: cover is the attached picture`, parsed.streams);
    check(snd?.codec_name === (format === 'mp3' ? 'mp3' : 'aac'), `${format}: sound kept as it was`, snd);
  }
}

async function main(): Promise<void> {
  try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); } catch { process.stdout.write('SKIP: ffmpeg not on PATH\n'); process.exit(0); }
  if (!/\bass\b/.test(execFileSync('ffmpeg', ['-hide_banner', '-filters']).toString())) { process.stdout.write('SKIP: ffmpeg built without libass\n'); process.exit(0); }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'thumb-render-'));
  try {
    const frame = path.join(dir, 'frame.png');
    ff(['-f', 'lavfi', '-i', 'testsrc2=s=1920x1080:d=1', '-frames:v', '1', frame]);
    const logo = path.join(dir, 'logo.png');
    ff(['-f', 'lavfi', '-i', 'color=c=0xFF3B1F:s=300x120:d=1', '-frames:v', '1', logo]);
    const white = path.join(dir, 'white.png');
    ff(['-f', 'lavfi', '-i', 'color=c=0xF4F4F4:s=1920x1080:d=1', '-frames:v', '1', white]);
    await shapes(frame, logo);
    await details(frame, logo, white);
    await caps(dir);
    episode(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  process.stdout.write(`\n${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
}

void main().catch((e: unknown) => { process.stdout.write(`FAIL ${(e as Error).stack}\n`); process.exit(1); });
