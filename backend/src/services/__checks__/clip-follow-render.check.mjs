// Standalone check for Follow the speaker in clip renders, through ffmpeg.
//
//   run:  node src/services/__checks__/clip-follow-render.check.mjs
//
// Bundles the REAL clipRenderService and utils/clipFollow and runs them on generated media: a 16:9
// 1280x720 take with a red box on the left and a blue box on the right. The left person "speaks"
// the first half, the right one the second half; their seats are the boxes' centres. The keys from
// speakerCropKeys are cut into 9:16, and the middle of the vertical picture must be red early on and
// blue late, so the crop's centre moved from left to right. Also: the file keeps its length and size,
// the move is one glide (no jitter), and a 10-minute-ready time limit is given to long cuts.

import { execSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(here, '../../..');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'clip-follow-check-'));

let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
};

try { execSync('ffmpeg -version', { stdio: 'ignore' }); }
catch { console.error('SKIP: ffmpeg not on PATH'); process.exit(0); }

const outDir = path.join(backendRoot, 'node_modules', '.cue-check');
fs.mkdirSync(outDir, { recursive: true });
const bundle = (entry, name) => {
  const out = path.join(outDir, name);
  execSync(`npx --no-install esbuild ${entry} --bundle --platform=node --format=esm --packages=external --outfile="${out}"`, { cwd: backendRoot, stdio: 'ignore' });
  return out;
};
const { renderClip, renderTimeoutMs } = await import(bundle('src/services/clipRenderService.ts', 'clipRenderService-follow.mjs'));
const { speakerCropKeys, clipKeys, windowOf } = await import(bundle('src/utils/clipFollow.ts', 'clipFollow.mjs'));

const SRC_W = 1280, SRC_H = 720, LENGTH = 8;
const wide = path.join(work, 'two-boxes.mp4');
execSync(
  `ffmpeg -hide_banner -loglevel error -y -f lavfi -i color=c=black:size=${SRC_W}x${SRC_H}:rate=30:duration=${LENGTH} ` +
  `-f lavfi -i sine=frequency=440:duration=${LENGTH} ` +
  `-vf "drawbox=x=220:y=210:w=200:h=300:color=red:t=fill,drawbox=x=860:y=210:w=200:h=300:color=blue:t=fill" ` +
  `-c:v libx264 -pix_fmt yuv420p -c:a aac -shortest "${wide}"`,
);

/** Average colour [r, g, b] of a 60x60 square in the middle of the frame at `sec`. */
const middleColour = (file, sec, w, h) => {
  const raw = execSync(
    `ffmpeg -hide_banner -loglevel error -ss ${sec} -i "${file}" -frames:v 1 -vf "crop=60:60:${w / 2 - 30}:${h / 2 - 30},scale=1:1" -f rawvideo -pix_fmt rgb24 pipe:1`,
  );
  return [raw[0], raw[1], raw[2]];
};

console.log('\n1. keys from who speaks');
const seats = [{ id: 'left', x: 320 / SRC_W }, { id: 'right', x: 960 / SRC_W }];
const talks = [{ person: 'left', start: 0, end: 3.9 }, { person: 'right', start: 4, end: 8 }];
const window = windowOf(SRC_W, SRC_H, 9, 16);
const keys = speakerCropKeys(talks, seats, window);
ok('starts on the left person', keys[0][1] < 0.3, JSON.stringify(keys));
ok('ends on the right person', keys[keys.length - 1][1] > 0.7, JSON.stringify(keys));
ok('one glide, no jitter (three keys)', keys.length === 3, JSON.stringify(keys));
const inClip = clipKeys(keys, 0, LENGTH);
ok('the clip keys span the clip', inClip[0][0] === 0 && inClip[inClip.length - 1][0] === LENGTH, JSON.stringify(inClip));

console.log('\n2. rendered 9:16 follows: red in the middle first, blue later');
const out = await renderClip({ sourcePath: wide, startSec: 0, endSec: LENGTH, aspect: '9:16', followKeys: inClip });
const meta = JSON.parse(execSync(`ffprobe -v error -show_entries format=duration -show_entries stream=codec_type,width,height -of json "${out.outputPath}"`).toString());
const v = meta.streams.find((s) => s.codec_type === 'video');
ok('is 1080x1920', v?.width === 1080 && v?.height === 1920, `${v?.width}x${v?.height}`);
ok('lasts the cut', Math.abs(parseFloat(meta.format.duration) - LENGTH) < 0.2, meta.format.duration);
const early = middleColour(out.outputPath, 1, 1080, 1920);
const late = middleColour(out.outputPath, 7, 1080, 1920);
ok('early middle is red (left speaker)', early[0] > 150 && early[2] < 80, JSON.stringify(early));
ok('late middle is blue (right speaker)', late[2] > 150 && late[0] < 80, JSON.stringify(late));

console.log('\n3. a cut starting mid-take uses clip time');
{
  const part = clipKeys(keys, 2, 7);
  const cut = await renderClip({ sourcePath: wide, startSec: 2, endSec: 7, aspect: '9:16', followKeys: part });
  ok('mid-take cut starts on the left', middleColour(cut.outputPath, 0.5, 1080, 1920)[0] > 150);
  ok('mid-take cut ends on the right', middleColour(cut.outputPath, 4.5, 1080, 1920)[2] > 150);
}

console.log('\n4. right to left (a move back) parses and renders');
{
  const back = speakerCropKeys([{ person: 'right', start: 0, end: 3.9 }, { person: 'left', start: 4, end: 8 }], seats, window);
  const cut = await renderClip({ sourcePath: wide, startSec: 0, endSec: LENGTH, aspect: '9:16', followKeys: clipKeys(back, 0, LENGTH) });
  ok('starts blue', middleColour(cut.outputPath, 1, 1080, 1920)[2] > 150);
  ok('ends red', middleColour(cut.outputPath, 7, 1080, 1920)[0] > 150);
}

console.log('\n5. progress and time limits');
{
  const seen = [];
  await renderClip({ sourcePath: wide, startSec: 0, endSec: 4, aspect: '1:1', followKeys: clipKeys(keys, 0, 4), onProgress: (f) => seen.push(f) });
  ok('reports progress', seen.length > 0 && seen.every((f) => f >= 0 && f <= 1), JSON.stringify(seen.slice(-3)));
  ok('short cut: 5 min limit', renderTimeoutMs(30) === 300000);
  ok('10-minute cut: over 30 min limit', renderTimeoutMs(600) > 30 * 60 * 1000);
}

fs.rmSync(work, { recursive: true, force: true });
console.log(`\n${fail === 0 ? 'ALL PASS' : 'FAILURES'} — ${pass} passed, ${fail} failed\n`);
process.exit(fail === 0 ? 0 : 1);
