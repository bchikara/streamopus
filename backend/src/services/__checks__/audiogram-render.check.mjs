// Standalone check for audiogram renders through ffmpeg (showfreqs/showwaves + libass).
//
//   run:  node src/services/__checks__/audiogram-render.check.mjs
//
// Bundles the REAL audiogramRenderService, utils/audiogram and utils/clipCaptions and runs them on a
// generated tone whose loudness swells and falls, with words said over it. Asserts: 9:16 bars with the
// title, speaker and Bold pop captions comes out 1080x1920 with the cut's length and sound; the wave
// region holds lime and CHANGES between frames (the waveform moves with the audio) while the title
// region does not; the title and caption pixels are there; two voices mix; the line style on a picture
// background makes 1:1 and 16:9 at their sizes with the picture showing (dimmed) behind.

import { execSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(here, '../../..');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'audiogram-check-'));

let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
};

try { execSync('ffmpeg -version', { stdio: 'ignore' }); }
catch { console.error('SKIP: ffmpeg not on PATH'); process.exit(0); }
const filters = execSync('ffmpeg -hide_banner -filters').toString();
if (!/\bass\b/.test(filters) || !/\bshowfreqs\b/.test(filters)) { console.error('SKIP: ffmpeg built without libass or showfreqs'); process.exit(0); }

const outDir = path.join(backendRoot, 'node_modules', '.cue-check');
fs.mkdirSync(outDir, { recursive: true });
const bundle = (entry, name) => {
  const out = path.join(outDir, name);
  execSync(`npx --no-install esbuild ${entry} --bundle --platform=node --format=esm --packages=external --outfile="${out}"`, { cwd: backendRoot, stdio: 'ignore' });
  return out;
};
const { renderAudiogram } = await import(bundle('src/services/audiogramRenderService.ts', 'audiogramRenderService.mjs'));
const A = await import(bundle('src/utils/audiogram.ts', 'audiogram.mjs'));
const C = await import(bundle('src/utils/clipCaptions.ts', 'clipCaptions-audiogram.mjs'));
const P = await import(bundle('src/utils/platformFormats.ts', 'platformFormats-audiogram.mjs'));

const LENGTH = 10;
// Broadband sound (like speech, many bars) plus a tone, swelling and falling every 2 s: loud at take
// seconds 1, 3, 5 (clip 0, 2, 4) and near silent at 2, 4 (clip 1, 3), so the bars must move.
const tone = path.join(work, 'tone.m4a');
execSync(`ffmpeg -hide_banner -loglevel error -y -f lavfi -i "anoisesrc=color=pink:amplitude=0.6:duration=${LENGTH}" -f lavfi -i "sine=frequency=330:duration=${LENGTH}" `
  + `-filter_complex "[0:a][1:a]amix=inputs=2,volume='0.01+0.99*abs(sin(0.5*PI*t))':eval=frame" -c:a aac "${tone}"`);
const tone2 = path.join(work, 'tone2.m4a');
execSync(`ffmpeg -hide_banner -loglevel error -y -f lavfi -i "sine=frequency=900:duration=${LENGTH}" -af volume=0.3 -c:a aac "${tone2}"`);
const picture = path.join(work, 'cover.png');
execSync(`ffmpeg -hide_banner -loglevel error -y -f lavfi -i "color=c=0x2060E0:s=800x600:d=1" -frames:v 1 "${picture}"`);

const range = { startSec: 1, endSec: 7 };
const words = 'Nobody talks about this part. Here is why it matters'.split(' ')
  .map((t, i) => ({ start: 2 + i * 0.4, end: 2.3 + i * 0.4, text: t, speaker: 'Ada' }));

const probe = (file) => {
  const meta = JSON.parse(execSync(`ffprobe -v error -show_entries format=duration -show_entries stream=codec_type,width,height -of json "${file}"`).toString());
  return { v: meta.streams.find((s) => s.codec_type === 'video'), a: meta.streams.find((s) => s.codec_type === 'audio'), duration: parseFloat(meta.format.duration) };
};
const region = (file, sec, box) => execSync(
  `ffmpeg -hide_banner -loglevel error -ss ${sec} -i "${file}" -frames:v 1 -vf "crop=${box.w}:${box.h}:${box.x}:${box.y}" -f rawvideo -pix_fmt rgb24 pipe:1`,
  { maxBuffer: 64 * 1024 * 1024 },
);
const count = (raw, test) => { let n = 0; for (let i = 0; i < raw.length; i += 3) if (test(raw[i], raw[i + 1], raw[i + 2])) n++; return n; };
const diff = (a, b) => { let d = 0; for (let i = 0; i < a.length; i++) d += Math.abs(a[i] - b[i]); return d / a.length; };
const isLime = (r, g, b) => r > 150 && g > 200 && b < 90 && g > r;
const isWhite = (r, g, b) => r > 200 && g > 200 && b > 200;
const isBlueish = (r, g, b) => b > 60 && b > r + 30;

const style = (over = {}) => ({ ...A.DEFAULT_AUDIOGRAM, title: 'The Long Game', speaker: 'Ada Lovelace', ...over });

console.log('\n1. 9:16 bars, title, speaker and captions');
{
  const { cues, layout } = C.clipCaptionCues(words, range, '9:16', P.ASPECTS['9:16'], P.safeZoneFor(P.DEFAULT_TARGETS, '9:16'));
  const dir = path.join(os.tmpdir(), 'cue-clips');
  fs.mkdirSync(dir, { recursive: true });
  const captionsPath = path.join(dir, `captions_check_${process.pid}.ass`);
  fs.writeFileSync(captionsPath, C.buildAss(cues, C.captionPreset('bold-pop'), layout));
  const out = await renderAudiogram({ voicePaths: [tone], ...range, aspect: '9:16', style: style(), captionsPath });
  const m = probe(out.outputPath);
  ok('1080x1920', m.v?.width === 1080 && m.v?.height === 1920, `${m.v?.width}x${m.v?.height}`);
  ok('lasts the cut (6 s)', Math.abs(m.duration - 6) < 0.25, String(m.duration));
  ok('has sound', Boolean(m.a));
  const l = A.audiogramLayout('9:16');
  const wave = { x: l.waveX, y: l.waveY, w: l.waveW, h: l.waveH };
  const at = [0.05, 1.0, 2.0, 3.0, 4.0];
  const frames = at.map((t) => region(out.outputPath, t, wave));
  const lime = frames.map((f) => count(f, isLime));
  ok('lime bars in the wave region', Math.max(...lime) > 5000, lime.join(','));
  const changes = frames.slice(1).map((f, i) => diff(f, frames[i]));
  ok('the waveform moves over time (every step differs)', changes.every((d) => d > 2), changes.map((d) => d.toFixed(2)).join(','));
  ok('loud moments draw far more bar than quiet ones', Math.min(lime[0], lime[2], lime[4]) > 2 * Math.max(lime[1], lime[3]), lime.join(','));
  const title = { x: 0, y: l.titleY - 10, w: 1080, h: l.titleSize * 3 };
  const t1 = region(out.outputPath, 0.6, title);
  const t2 = region(out.outputPath, 2.6, title);
  ok('title drawn in white', count(t1, isWhite) > 1500, String(count(t1, isWhite)));
  ok('speaker drawn in the wave colour', count(t1, isLime) > 500, String(count(t1, isLime)));
  ok('title region holds still', diff(t1, t2) < 0.5, diff(t1, t2).toFixed(2));
  const bottom = H916Band(layout);
  const on = region(out.outputPath, cues[0].start + 0.25, bottom);
  const off = region(out.outputPath, 0.3, bottom);
  ok('captions burned in while words are said', count(on, isWhite) > 1500 && count(off, isWhite) < 50, `${count(on, isWhite)} / ${count(off, isWhite)}`);
  ok('labels file removed after the render', fs.readdirSync(dir).every((f) => !(f.startsWith('labels_') && fs.statSync(path.join(dir, f)).mtimeMs > Date.now() - 60_000)));
  fs.rmSync(captionsPath, { force: true });
  fs.rmSync(out.outputPath, { force: true });
}

function H916Band(layout) {
  const bottom = 1920 - layout.marginV + Math.round(layout.fontSize * 0.4);
  const top = bottom - layout.fontSize * 4;
  return { x: 0, y: top, w: 1080, h: bottom - top };
}

console.log('\n2. Two voices mixed, line style on a picture, 1:1 and 16:9');
for (const aspect of ['1:1', '16:9']) {
  const out = await renderAudiogram({ voicePaths: [tone, tone2], imagePath: picture, ...range, aspect, style: style({ wave: 'line', image: '/api/setups/assets/x.png' }) });
  const m = probe(out.outputPath);
  const size = P.ASPECTS[aspect];
  ok(`${aspect}: ${size.width}x${size.height}, 6 s, with sound`, m.v?.width === size.width && m.v?.height === size.height && Math.abs(m.duration - 6) < 0.25 && Boolean(m.a), `${m.v?.width}x${m.v?.height} ${m.duration}`);
  const corner = region(out.outputPath, 1, { x: 0, y: size.height - 60, w: 60, h: 60 });
  const px = [corner[0], corner[1], corner[2]];
  ok(`${aspect}: the picture shows behind, dimmed`, isBlueish(...px) && px[2] < 200, px.join(','));
  const l = A.audiogramLayout(aspect);
  const wave = { x: l.waveX, y: l.waveY, w: l.waveW, h: l.waveH };
  const a = region(out.outputPath, 0.5, wave);
  const b = region(out.outputPath, 0.75, wave);
  ok(`${aspect}: the line moves`, diff(a, b) > 0.5 && count(a, isLime) > 500, `${diff(a, b).toFixed(2)} lime ${count(a, isLime)}`);
  fs.rmSync(out.outputPath, { force: true });
}

console.log('\n3. Refusals');
{
  let message = '';
  try { await renderAudiogram({ voicePaths: [], ...range, aspect: '9:16', style: style() }); } catch (e) { message = e.message; }
  ok('no sound is refused', /no sound/.test(message), message);
  message = '';
  try { await renderAudiogram({ voicePaths: [path.join(work, 'missing.m4a')], ...range, aspect: '9:16', style: style() }); } catch (e) { message = e.message; }
  ok('a missing input is refused', /not found/.test(message), message);
}

fs.rmSync(work, { recursive: true, force: true });
console.log(`\n${fail === 0 ? 'ALL PASS' : 'FAILURES'} — ${pass} passed, ${fail} failed\n`);
process.exit(fail === 0 ? 0 : 1);
