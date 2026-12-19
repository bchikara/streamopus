// Standalone check for animated captions burned into clip renders, through ffmpeg + libass.
//
//   run:  node src/services/__checks__/clip-captions-render.check.mjs
//
// Bundles the REAL clipRenderService and utils/clipCaptions and runs them on generated media: a dark
// 1280x720 take with words every 0.4 s. A mid-take 9:16 cut with Bold pop (crop and captions in one
// pass, the crop following a key move) must show caption pixels in the caption band, the band must
// change between phrases, the active word's lime #C7F000 must appear, and after the last phrase the
// band is empty again. Karaoke and Boxed render too; Boxed paints its black box over a grey picture.

import { execSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(here, '../../..');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'clip-captions-check-'));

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
const { renderClip } = await import(bundle('src/services/clipRenderService.ts', 'clipRenderService-captions.mjs'));
const C = await import(bundle('src/utils/clipCaptions.ts', 'clipCaptions.mjs'));
const P = await import(bundle('src/utils/platformFormats.ts', 'platformFormats-captions.mjs'));

const LENGTH = 12;
const take = (colour, name) => {
  const file = path.join(work, name);
  execSync(
    `ffmpeg -hide_banner -loglevel error -y -f lavfi -i color=c=${colour}:size=1280x720:rate=25:duration=${LENGTH} ` +
    `-f lavfi -i sine=frequency=330:duration=${LENGTH} -c:v libx264 -pix_fmt yuv420p -c:a aac -shortest "${file}"`,
  );
  return file;
};
const dark = take('0x202020', 'dark.mp4');
const grey = take('0x808080', 'grey.mp4');

// Two sentences said from 2 s of the take; the cut is 1.5 .. 7.5, so they land at 0.5 s and 2.9 s of the clip.
const text = 'Nobody talks about this part. Here is why it matters';
const words = text.split(' ').map((t, i) => ({ start: 2 + i * 0.4 + (i >= 5 ? 0.4 : 0), end: 2 + i * 0.4 + (i >= 5 ? 0.4 : 0) + 0.3, text: t }));
const range = { startSec: 1.5, endSec: 7.5 };
const W = 1080, H = 1920;

const assFor = (style) => {
  const { cues, layout } = C.clipCaptionCues(words, range, '9:16', P.ASPECTS['9:16'], P.safeZoneFor(P.DEFAULT_TARGETS, '9:16'));
  const file = path.join(work, `captions_${style}.ass`);
  fs.writeFileSync(file, C.buildAss(cues, C.captionPreset(style), layout));
  return { file, cues, layout };
};

/** RGB pixels of the caption band (bottom margin up four font sizes) at `sec`. */
const band = (file, sec, layout) => {
  const bottom = H - layout.marginV + Math.round(layout.fontSize * 0.4);
  const top = bottom - layout.fontSize * 4;
  return execSync(`ffmpeg -hide_banner -loglevel error -ss ${sec} -i "${file}" -frames:v 1 -vf "crop=${W}:${bottom - top}:0:${top}" -f rawvideo -pix_fmt rgb24 pipe:1`, { maxBuffer: 64 * 1024 * 1024 });
};
const count = (raw, test) => { let n = 0; for (let i = 0; i < raw.length; i += 3) if (test(raw[i], raw[i + 1], raw[i + 2])) n++; return n; };
const isWhite = (r, g, b) => r > 200 && g > 200 && b > 200;
const isLime = (r, g, b) => r > 150 && g > 200 && b < 90 && g > r;
const isBlack = (r, g, b) => r < 25 && g < 25 && b < 25;
const diff = (a, b) => { let d = 0; for (let i = 0; i < a.length; i++) d += Math.abs(a[i] - b[i]); return d / a.length; };

console.log('\n1. Bold pop: crop that follows and captions, one ffmpeg pass');
{
  const { file, cues, layout } = assFor('bold-pop');
  ok('two phrases', cues.length >= 2, String(cues.length));
  const followKeys = [[0, 0.1], [3, 0.1], [4, 0.9], [LENGTH, 0.9]];
  const out = await renderClip({ sourcePath: dark, ...range, aspect: '9:16', followKeys, captionsPath: file });
  const meta = JSON.parse(execSync(`ffprobe -v error -show_entries format=duration -show_entries stream=codec_type,width,height -of json "${out.outputPath}"`).toString());
  const v = meta.streams.find((s) => s.codec_type === 'video');
  ok('is 1080x1920 and lasts the cut', v?.width === W && v?.height === H && Math.abs(parseFloat(meta.format.duration) - 6) < 0.2, `${v?.width}x${v?.height} ${meta.format.duration}`);
  const before = band(out.outputPath, 0.2, layout);
  const first = band(out.outputPath, cues[0].start + 0.25, layout);
  const second = band(out.outputPath, cues[1].start + 0.25, layout);
  const after = band(out.outputPath, 5.8, layout);
  ok('no captions before the first word', count(before, isWhite) + count(before, isLime) < 50, String(count(before, isWhite)));
  ok('caption text in the band while speaking', count(first, isWhite) > 2000, String(count(first, isWhite)));
  ok('the active word shows in lime', count(first, isLime) > 300, String(count(first, isLime)));
  ok('the band changes between phrases', diff(first, second) > 3, diff(first, second).toFixed(2));
  ok('the lime moves with the spoken word', diff(band(out.outputPath, cues[0].start + 0.05, layout), band(out.outputPath, cues[0].start + 0.85, layout)) > 1);
  ok('the band is empty after the last phrase', count(after, isWhite) + count(after, isLime) < 50, String(count(after, isWhite)));
  ok('the captions file is left for the caller to remove', fs.existsSync(file));
}

console.log('\n2. Karaoke fills to lime as words are said');
{
  const { file, cues, layout } = assFor('karaoke');
  const out = await renderClip({ sourcePath: dark, ...range, aspect: '9:16', captionsPath: file });
  const early = band(out.outputPath, cues[0].start + 0.1, layout);
  const late = band(out.outputPath, cues[0].end - 0.1, layout);
  ok('mostly white at the start of the phrase', count(early, isWhite) > count(early, isLime), `${count(early, isWhite)} / ${count(early, isLime)}`);
  ok('mostly lime by its end', count(late, isLime) > count(late, isWhite), `${count(late, isWhite)} / ${count(late, isLime)}`);
}

console.log('\n3. Boxed paints a black box over a grey picture, and square shapes caption too');
{
  const { file, cues, layout } = assFor('boxed');
  const out = await renderClip({ sourcePath: grey, ...range, aspect: '9:16', captionsPath: file });
  const on = band(out.outputPath, cues[0].start + 0.25, layout);
  ok('black box behind the words', count(on, isBlack) > 20000, String(count(on, isBlack)));
  ok('white words in the box', count(on, isWhite) > 1500, String(count(on, isWhite)));
  const sq = C.clipCaptionCues(words, range, '1:1', P.ASPECTS['1:1'], null);
  const sqFile = path.join(work, 'captions_square.ass');
  fs.writeFileSync(sqFile, C.buildAss(sq.cues, C.captionPreset('clean'), sq.layout));
  const square = await renderClip({ sourcePath: dark, ...range, aspect: '1:1', captionsPath: sqFile });
  const raw = execSync(`ffmpeg -hide_banner -loglevel error -ss ${sq.cues[0].start + 0.3} -i "${square.outputPath}" -frames:v 1 -vf "crop=1080:300:0:700" -f rawvideo -pix_fmt rgb24 pipe:1`, { maxBuffer: 16 * 1024 * 1024 });
  ok('1:1 shows captions near its bottom', count(raw, isWhite) > 1000, String(count(raw, isWhite)));
}

console.log('\n4. No captions file: the plain cut, unchanged');
{
  const out = await renderClip({ sourcePath: dark, ...range, aspect: '9:16' });
  const raw = band(out.outputPath, 1, assFor('clean').layout);
  ok('no text drawn', count(raw, isWhite) < 50, String(count(raw, isWhite)));
}

fs.rmSync(work, { recursive: true, force: true });
console.log(`\n${fail === 0 ? 'ALL PASS' : 'FAILURES'} — ${pass} passed, ${fail} failed\n`);
process.exit(fail === 0 ? 0 : 1);
