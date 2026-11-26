// Standalone check for quote cards rendered through ffmpeg + libass (services/quoteRenderService.ts).
//
//   run:  node src/services/__checks__/quote-render.check.mjs
//
// Bundles the REAL quoteRenderService, utils/quoteCard and utils/quoteGraph and draws real cards.
// Asserts: every size comes out as a PNG of exactly its dimensions; the card is not blank (the
// background colour fills the corners while the quote's box holds many text-coloured pixels, so the
// text region clearly differs from the background); the accent mark is drawn on the classic layout;
// a round photo shows its colour inside the circle and the background at the photo box's corner; the
// poster's picture is dimmed behind the text; a logo lands top right; a preview at half scale is half
// the size; the video card has the line's length, sound, and words that light up over time.

import { execSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(here, '../../..');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'quote-check-'));

let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
};

try { execSync('ffmpeg -version', { stdio: 'ignore' }); }
catch { console.error('SKIP: ffmpeg not on PATH'); process.exit(0); }
if (!/\bass\b/.test(execSync('ffmpeg -hide_banner -filters').toString())) { console.error('SKIP: ffmpeg built without libass'); process.exit(0); }

const outDir = path.join(backendRoot, 'node_modules', '.cue-check');
fs.mkdirSync(outDir, { recursive: true });
const bundle = (entry, name) => {
  const out = path.join(outDir, name);
  execSync(`npx --no-install esbuild ${entry} --bundle --platform=node --format=esm --packages=external --outfile="${out}"`, { cwd: backendRoot, stdio: 'ignore' });
  return out;
};
const R = await import(bundle('src/services/quoteRenderService.ts', 'quoteRenderService.mjs'));
const Q = await import(bundle('src/utils/quoteCard.ts', 'quoteCard.mjs'));
const G = await import(bundle('src/utils/quoteGraph.ts', 'quoteGraph.mjs'));

const still = (file) => JSON.parse(execSync(`ffprobe -v error -show_entries stream=codec_name,width,height -of json "${file}"`).toString()).streams[0];
const region = (file, box, sec = null) => execSync(
  `ffmpeg -hide_banner -loglevel error ${sec !== null ? `-ss ${sec} ` : ''}-i "${file}" -frames:v 1 -vf "crop=${box.w}:${box.h}:${box.x}:${box.y}" -f rawvideo -pix_fmt rgb24 pipe:1`,
  { maxBuffer: 64 * 1024 * 1024 },
);
const count = (raw, test) => { let n = 0; for (let i = 0; i < raw.length; i += 3) if (test(raw[i], raw[i + 1], raw[i + 2])) n++; return n; };
const diff = (a, b) => { let d = 0; for (let i = 0; i < a.length; i++) d += Math.abs(a[i] - b[i]); return d / a.length; };
const near = (hex, tol = 24) => { const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)); return (r, g, b) => Math.abs(r - c[0]) <= tol && Math.abs(g - c[1]) <= tol && Math.abs(b - c[2]) <= tol; };
const isWhite = (r, g, b) => r > 200 && g > 200 && b > 200;
const isLime = (r, g, b) => r > 150 && g > 200 && b < 90 && g > r;

const words = { text: 'The best advice I ever got was not to work harder, but to work on the right thing.', speaker: 'Ada Lovelace', show: 'The Long Game' };
const style = (over = {}) => ({ ...Q.DEFAULT_QUOTE_STYLE, ...over });
const png = (p, color) => { const f = path.join(work, `${p}.png`); execSync(`ffmpeg -hide_banner -loglevel error -y -f lavfi -i "color=c=${color}:s=600x400:d=1" -frames:v 1 "${f}"`); return f; };
const photo = png('photo', '0xE03020');
const cover = png('cover', '0x2060E0');
const logo = png('logo', '0xF0F0F0');

console.log('\n1. Every size, classic layout, dark background');
for (const size of Q.QUOTE_SIZE_IDS) {
  const s = style({ size });
  const out = await R.renderQuotePng({ style: s, words });
  const meta = still(out.outputPath);
  const { width, height } = Q.QUOTE_SIZES[size];
  ok(`${size}: PNG ${width}x${height}`, meta.codec_name === 'png' && meta.width === width && meta.height === height, `${meta.codec_name} ${meta.width}x${meta.height}`);
  const g = G.geometryFor(s, { picture: false, logo: false });
  const corner = region(out.outputPath, { x: 0, y: 0, w: 8, h: 8 });
  ok(`${size}: background colour in the corner`, count(corner, near('#0A0A0A')) === 64);
  const box = region(out.outputPath, g.text);
  const white = count(box, isWhite);
  const area = g.text.w * g.text.h;
  ok(`${size}: the quote's box is not blank (text pixels differ from the background)`, white > area * 0.02 && white < area * 0.6, `${white} of ${area}`);
  const bg = Buffer.alloc(box.length); for (let i = 0; i < bg.length; i += 3) { bg[i] = 10; bg[i + 1] = 10; bg[i + 2] = 10; }
  ok(`${size}: text region differs from a plain background`, diff(box, bg) > 4, diff(box, bg).toFixed(2));
  const mark = region(out.outputPath, { x: g.mark.x, y: Math.max(0, g.mark.y), w: g.mark.size, h: g.mark.size });
  ok(`${size}: the accent mark is drawn in lime`, count(mark, isLime) > 200, String(count(mark, isLime)));
  fs.rmSync(out.outputPath, { force: true });
}

console.log('\n2. Round speaker photo, light background, logo');
{
  const s = style({ layout: 'centered', picture: 'speaker', background: '#FFFFFF', text: '#0A0A0A', logo: true, size: 'portrait' });
  const out = await R.renderQuotePng({ style: s, words, picturePath: photo, logoPath: logo });
  const g = G.geometryFor(s, { picture: true, logo: true });
  const p = g.picture;
  const mid = region(out.outputPath, { x: p.x + p.w / 2 - 10, y: p.y + p.h / 2 - 10, w: 20, h: 20 });
  ok('the photo shows inside the circle', count(mid, near('#E03020', 40)) > 300, String(count(mid, near('#E03020', 40))));
  const edge = region(out.outputPath, { x: p.x, y: p.y, w: 6, h: 6 });
  ok('the photo box corner is background (round crop)', count(edge, near('#FFFFFF', 12)) > 30, String(count(edge, near('#FFFFFF', 12))));
  const box = region(out.outputPath, g.text);
  ok('dark text on the light card', count(box, near('#0A0A0A', 40)) > g.text.w * g.text.h * 0.02);
  const lg = region(out.outputPath, { x: g.width - g.logo.right - 20, y: g.logo.y + 4, w: 16, h: g.logo.h - 8 });
  ok('logo top right', count(lg, near('#F0F0F0', 10)) > 100 && count(lg, near('#FFFFFF', 4)) < 50, `${count(lg, near('#F0F0F0', 10))}`);
  fs.rmSync(out.outputPath, { force: true });
}

console.log('\n3. Poster on the show cover, split, and a half-size preview');
{
  const s = style({ layout: 'poster', picture: 'cover', size: 'story' });
  const out = await R.renderQuotePng({ style: s, words, picturePath: cover });
  const corner = region(out.outputPath, { x: 1060, y: 1900, w: 10, h: 10 });
  const px = [corner[0], corner[1], corner[2]];
  ok('the cover shows behind, dimmed', px[2] > 50 && px[2] < 200 && px[2] > px[0] + 20, px.join(','));
  fs.rmSync(out.outputPath, { force: true });
  const wide = style({ layout: 'split', size: 'wide' });
  const w = await R.renderQuotePng({ style: wide, words });
  const g = G.geometryFor(wide, { picture: false, logo: false });
  const panel = region(w.outputPath, { x: 10, y: 10, w: 10, h: 10 });
  ok('split without a picture fills its panel with the accent', count(panel, isLime) === 100);
  ok('split text sits right of the panel', g.text.x > g.panel.w, `${g.text.x}`);
  fs.rmSync(w.outputPath, { force: true });
  const small = await R.renderQuotePng({ style: style(), words }, 0.5);
  const meta = still(small.outputPath);
  ok('preview at half scale is 540x540', meta.width === 540 && meta.height === 540, `${meta.width}x${meta.height}`);
  fs.rmSync(small.outputPath, { force: true });
}

console.log('\n4. The video card: sound, length, words light up');
{
  const tone = path.join(work, 'tone.m4a');
  execSync(`ffmpeg -hide_banner -loglevel error -y -f lavfi -i "sine=frequency=300:duration=8" -c:a aac "${tone}"`);
  const n = words.text.split(' ').length;
  const times = Array.from({ length: n }, (_, i) => ({ start: 0.3 + i * 0.25, end: 0.5 + i * 0.25 }));
  const out = await R.renderQuoteVideo({ style: style({ size: 'square' }), words, voicePaths: [tone], startSec: 1, endSec: 6, times });
  const meta = JSON.parse(execSync(`ffprobe -v error -show_entries format=duration -show_entries stream=codec_type,width,height -of json "${out.outputPath}"`).toString());
  const v = meta.streams.find((x) => x.codec_type === 'video');
  ok('1080x1080 MP4 with sound', v?.width === 1080 && v?.height === 1080 && meta.streams.some((x) => x.codec_type === 'audio'));
  ok('lasts the line (5 s)', Math.abs(parseFloat(meta.format.duration) - 5) < 0.25, meta.format.duration);
  const g = G.geometryFor(style(), { picture: false, logo: false });
  const early = count(region(out.outputPath, g.text, 0.1), isWhite);
  const late = count(region(out.outputPath, g.text, 4.8), isWhite);
  ok('words light up as they are said (far more bright text at the end)', late > early * 3 && late > 2000, `${early} -> ${late}`);
  fs.rmSync(out.outputPath, { force: true });
}

console.log('\n5. Refusals');
{
  let message = '';
  try { G.buildQuoteGraph({ geometry: G.geometryFor(style(), { picture: false, logo: false }), style: style(), durationSec: 1, voices: 0, pictureInput: null, logoInput: null, assFile: '../x.ass', still: true }); } catch (e) { message = e.message; }
  ok('a path as the text file is refused', /not allowed/.test(message), message);
  message = '';
  try { await R.renderQuoteVideo({ style: style(), words, voicePaths: [], startSec: 0, endSec: 2, times: [] }); } catch (e) { message = e.message; }
  ok('a video with no sound is refused', /no sound/.test(message), message);
}

fs.rmSync(work, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
