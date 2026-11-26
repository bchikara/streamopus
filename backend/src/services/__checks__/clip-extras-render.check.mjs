// Standalone check for clip extras rendered through ffmpeg + libass: hook title, end card with logo,
// auto-zoom and a ducked music bed, all in the one clip render graph.
//
//   run:  node src/services/__checks__/clip-extras-render.check.mjs
//
// Bundles the REAL clipRenderService, clipExtrasGraph and utils/clipZoom and renders generated media: a
// 1280x720 take (blue, with a white panel and a black band) whose sound is a speech-like 220 Hz tone, on
// for 2 s and off for 2 s; a 1000 Hz music file; a magenta logo. A 10 s 9:16 cut with every extra must
// show the lime hook box in its first second and not later, the dimmed end card with its logo in the last
// seconds, a different framing at the zoom's peak than the plain cut (and the same framing away from it),
// and music that is audible in the pauses and pushed down while the tone plays (and not without ducking).

import { execSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(here, '../../..');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'clip-extras-check-'));

let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
};

try { execSync('ffmpeg -version', { stdio: 'ignore' }); }
catch { console.error('SKIP: ffmpeg not on PATH'); process.exit(0); }
const filters = execSync('ffmpeg -hide_banner -filters').toString();
if (!/\bass\b/.test(filters) || !/sidechaincompress/.test(filters)) { console.error('SKIP: ffmpeg built without libass or sidechaincompress'); process.exit(0); }

const outDir = path.join(backendRoot, 'node_modules', '.cue-check');
fs.mkdirSync(outDir, { recursive: true });
const bundle = (entry, name) => {
  const out = path.join(outDir, name);
  execSync(`npx --no-install esbuild ${entry} --bundle --platform=node --format=esm --packages=external --outfile="${out}"`, { cwd: backendRoot, stdio: 'ignore' });
  return out;
};
const { renderClip } = await import(bundle('src/services/clipRenderService.ts', 'clipRenderService-extras.mjs'));
const G = await import(bundle('src/services/clipExtrasGraph.ts', 'clipExtrasGraph.mjs'));
const Z = await import(bundle('src/utils/clipZoom.ts', 'clipZoom.mjs'));

const run = (cmd) => execSync(cmd, { stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 * 1024 * 1024 });
const LENGTH = 12;
const take = path.join(work, 'take.mp4');
run(
  `ffmpeg -hide_banner -loglevel error -y -f lavfi -i "color=c=0x2040A0:size=1280x720:rate=25:duration=${LENGTH},` +
  'drawbox=x=560:y=80:w=160:h=560:color=0xF0F0F0:t=fill,drawbox=x=0:y=600:w=1280:h=40:color=black:t=fill" ' +
  `-f lavfi -i "sine=frequency=220:sample_rate=48000:duration=${LENGTH},volume=volume='if(lt(mod(t\\,4)\\,2)\\,0.6\\,0)':eval=frame" ` +
  `-c:v libx264 -pix_fmt yuv420p -c:a aac -shortest "${take}"`,
);
const music = path.join(work, 'bed.wav');
run(`ffmpeg -hide_banner -loglevel error -y -f lavfi -i "sine=frequency=1000:sample_rate=48000:duration=4" "${music}"`);
const logo = path.join(work, 'logo.png');
run(`ffmpeg -hide_banner -loglevel error -y -f lavfi -i "color=c=0xFF00FF:size=200x200" -frames:v 1 "${logo}"`);

const W = 1080, H = 1920;
const range = { startSec: 1, endSec: 11 };
const LEN = range.endSec - range.startSec;
const extras = {
  hook: { text: 'Here is why it matters', seconds: 2 },
  cta: { kind: 'follow', text: '', handle: 'cueshow', seconds: 2.5, logo: true },
  zoom: true,
};
const words = 'we tried this once and it NEVER! worked at all for us'.split(' ').map((t, i) => ({ start: 3.4 + i * 0.4, end: 3.4 + i * 0.4 + 0.3, text: t }));
const moments = Z.zoomMoments({ words, lengthSec: LEN, avoid: [[0, 2], [7.5, LEN]] });
const cards = path.join(work, 'cards_all.ass');
fs.writeFileSync(cards, G.cardsAss(extras, { width: W, height: H }, { accent: '#C7F000' }, LEN));

/** RGB pixels of a box of the frame at `sec`. */
const grab = (file, sec, x = 0, y = 0, w = W, h = H) => run(`ffmpeg -hide_banner -loglevel error -ss ${sec} -i "${file}" -frames:v 1 -vf "crop=${w}:${h}:${x}:${y}" -f rawvideo -pix_fmt rgb24 pipe:1`);
const count = (raw, test) => { let n = 0; for (let i = 0; i < raw.length; i += 3) if (test(raw[i], raw[i + 1], raw[i + 2])) n++; return n; };
const isLime = (r, g, b) => r > 150 && g > 200 && b < 90 && g > r;
const isMagenta = (r, g, b) => r > 200 && g < 80 && b > 200;
const diff = (a, b) => { let d = 0; for (let i = 0; i < a.length; i++) d += Math.abs(a[i] - b[i]); return d / a.length; };
const mean = (raw) => { let s = 0; for (let i = 0; i < raw.length; i++) s += raw[i]; return s / raw.length; };

/** RMS of the 1000 Hz band (the music) in [from, to) of a file's sound. */
const musicRms = (file, from, to) => {
  const raw = run(`ffmpeg -hide_banner -loglevel error -ss ${from} -t ${to - from} -i "${file}" -af "bandpass=f=1000:width_type=h:w=80,bandpass=f=1000:width_type=h:w=80" -ac 1 -ar 16000 -f f32le pipe:1`);
  const f = new Float32Array(raw.buffer, raw.byteOffset, Math.floor(raw.length / 4));
  let s = 0; for (const v of f) s += v * v;
  return Math.sqrt(s / Math.max(1, f.length));
};

console.log('\n1. Every extra in one ffmpeg pass');
ok('a zoom moment was found in the speech', moments.length === 1, JSON.stringify(moments));
const plain = await renderClip({ sourcePath: take, ...range, aspect: '9:16', cropBias: 0.5 });
const all = await renderClip({
  sourcePath: take, ...range, aspect: '9:16', cropBias: 0.5,
  extras: { zoom: moments, cardsPath: cards, logo: { path: logo, fromSec: LEN - 2.5 }, music: { path: music, level: 0.6, duck: true }, voice: true },
});
const meta = JSON.parse(run(`ffprobe -v error -show_entries format=duration -show_entries stream=codec_type,width,height -of json "${all.outputPath}"`).toString());
const v = meta.streams.find((s) => s.codec_type === 'video');
ok('1080x1920, lasts the cut, has sound', v?.width === W && v?.height === H && Math.abs(parseFloat(meta.format.duration) - LEN) < 0.2 && meta.streams.some((s) => s.codec_type === 'audio'), `${v?.width}x${v?.height} ${meta.format.duration}`);

console.log('\n2. Hook title over the first seconds');
{
  const band = (file, sec) => grab(file, sec, 0, 180, W, 320);
  ok('lime hook box in the first second', count(band(all.outputPath, 0.6), isLime) > 20000, String(count(band(all.outputPath, 0.6), isLime)));
  ok('gone after its 2 s', count(band(all.outputPath, 3), isLime) < 200, String(count(band(all.outputPath, 3), isLime)));
  ok('none on the plain cut', count(band(plain.outputPath, 0.6), isLime) < 200);
}

console.log('\n3. End card with logo in the last seconds');
{
  const lay = G.ctaLayout({ width: W, height: H });
  const logoBox = (file, sec) => grab(file, sec, 460, lay.logoTop + 20, 160, lay.logoHeight - 40);
  ok('logo shows on the end card', count(logoBox(all.outputPath, LEN - 1), isMagenta) > 10000, String(count(logoBox(all.outputPath, LEN - 1), isMagenta)));
  ok('no logo before it', count(logoBox(all.outputPath, LEN - 3.5), isMagenta) < 100, String(count(logoBox(all.outputPath, LEN - 3.5), isMagenta)));
  const dimmed = mean(grab(all.outputPath, LEN - 1, 0, 1300, W, 500));
  const normal = mean(grab(plain.outputPath, LEN - 1, 0, 1300, W, 500));
  ok('the picture is dimmed behind the card', dimmed < normal * 0.6, `${dimmed.toFixed(1)} vs ${normal.toFixed(1)}`);
  const line = grab(all.outputPath, LEN - 1, 0, lay.lineY - 60, W, 120);
  ok('the card line is drawn in white', count(line, (r, g, b) => r > 220 && g > 220 && b > 220) > 3000);
}

console.log('\n4. Auto-zoom changes the framing at its peak only');
{
  const m = moments[0];
  const peak = (m.peakAt + m.outAt) / 2;
  const atPeak = diff(grab(all.outputPath, peak, 0, 1100, W, 700), grab(plain.outputPath, peak, 0, 1100, W, 700));
  const away = diff(grab(all.outputPath, m.inAt - 0.6, 0, 1100, W, 700), grab(plain.outputPath, m.inAt - 0.6, 0, 1100, W, 700));
  ok('zoomed in at the peak (the band moves)', atPeak > 8, atPeak.toFixed(2));
  ok('same framing before the zoom', away < 3, away.toFixed(2));
  const bandRow = (file, sec) => { const raw = grab(file, sec, 20, 0, 2, H); for (let y = 0; y < H; y++) if (raw[y * 6] < 40 && raw[y * 6 + 2] < 40) return y; return -1; };
  ok('the black band sits lower when zoomed in (closing in on the upper part)', bandRow(all.outputPath, peak) > bandRow(plain.outputPath, peak) + 60, `${bandRow(all.outputPath, peak)} vs ${bandRow(plain.outputPath, peak)}`);
}

console.log('\n5. Music is audible and ducked under speech');
{
  // Clip second c is take second c+1: the tone plays when (c+1) mod 4 < 2, so in [3,5) and pauses in [1,3) and [5,7).
  const pause = musicRms(all.outputPath, 1.5, 2.8);
  const talk = musicRms(all.outputPath, 3.5, 4.8);
  ok('music audible in a pause', pause > 0.02, pause.toFixed(4));
  ok('music pushed down at least 6 dB while the tone plays', talk < pause / 2, `${talk.toFixed(4)} vs ${pause.toFixed(4)}`);
  ok('none in the plain cut', musicRms(plain.outputPath, 1.5, 2.8) < 0.005);
  const flat = await renderClip({ sourcePath: take, ...range, aspect: '9:16', extras: { music: { path: music, level: 0.6, duck: false }, voice: true } });
  const fp = musicRms(flat.outputPath, 1.5, 2.8);
  const ft = musicRms(flat.outputPath, 3.5, 4.8);
  ok('without ducking the level holds through speech', ft > fp * 0.8, `${ft.toFixed(4)} vs ${fp.toFixed(4)}`);
  ok('faded in from silence', musicRms(all.outputPath, 0, 0.15) < pause / 3);
}

fs.rmSync(work, { recursive: true, force: true });
for (const f of [plain, all]) fs.rmSync(f.outputPath, { force: true });
console.log(`\n${fail === 0 ? 'ALL PASS' : 'FAILURES'} — ${pass} passed, ${fail} failed\n`);
process.exit(fail === 0 ? 0 : 1);
