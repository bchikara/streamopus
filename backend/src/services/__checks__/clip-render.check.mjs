// Standalone check for clip rendering (docs/STUDIO_FUNCTIONAL_GAPS.md / Clipper slice 4).
//
//   run:  node src/services/__checks__/clip-render.check.mjs
//
// Unlike the recording checks, this one exercises the REAL clipRenderService
// rather than a mirror of it: the risk here is entirely in what ffmpeg does
// with the filter string, which a hand-written mirror would not reproduce. The
// service is bundled to ESM on the fly and run against generated test media, so
// the check needs no Mongo, no R2 and no fixtures in the repo.
//
// Two real bugs were caught by this check and are pinned below:
//   1. Unescaped commas inside `min(iw,ih*9/16)` — a filtergraph treats a comma
//      as a filter separator, so ffmpeg failed with "No such filter: 'ih*1080'".
//      Reverting the escaping fails case 1.
//   2. A cut starting past the end of the source exits 0 and writes a valid MP4
//      with no frames (~261 bytes). Without the duration guard that empty file
//      would be uploaded and offered to the user as a ready clip.
//      Reverting the guard fails case 4.

import { execSync } from 'child_process';
import { createHash } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(here, '../../..');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'clip-render-check-'));

let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
};
const probe = (p) => JSON.parse(execSync(
  `ffprobe -v error -show_entries format=duration -show_entries stream=codec_type,codec_name,width,height -of json "${p}"`,
).toString());

// ffmpeg is required; skip loudly rather than reporting a false pass.
try { execSync('ffmpeg -version', { stdio: 'ignore' }); }
catch { console.error('SKIP: ffmpeg not on PATH'); process.exit(0); }

// Build the real service to ESM inside node_modules so its deps resolve.
const bundle = path.join(backendRoot, 'node_modules', '.cue-check', 'clipRenderService.mjs');
fs.mkdirSync(path.dirname(bundle), { recursive: true });
execSync(
  `npx --no-install esbuild src/services/clipRenderService.ts --bundle --platform=node ` +
  `--format=esm --packages=external --outfile="${bundle}"`,
  { cwd: backendRoot, stdio: 'ignore' },
);
const { renderClip, buildCropFilter } = await import(bundle);

// Test media: one landscape (needs horizontal crop), one NARROWER than 9:16
// (no horizontal slack at all — the case a width-only crop gets wrong).
const landscape = path.join(work, 'landscape.mp4');
const narrow = path.join(work, 'narrow.mp4');
const gen = (out, size) => execSync(
  `ffmpeg -hide_banner -loglevel error -y -f lavfi -i testsrc=size=${size}:rate=30:duration=10 ` +
  `-f lavfi -i sine=frequency=440:duration=10 -c:v libx264 -pix_fmt yuv420p -c:a aac -shortest "${out}"`,
);
gen(landscape, '1280x720');
gen(narrow, '640x1280');

console.log('\n1. buildCropFilter');
ok('clamps bias above 1', buildCropFilter(5).includes('*1.0000'));
ok('clamps bias below 0', buildCropFilter(-3).includes('*0.0000'));
ok('defaults to centre', buildCropFilter().includes('*0.5000'));
ok('escapes commas inside min() so ffmpeg does not split the filtergraph',
  buildCropFilter().includes('min(iw\\,ih*1080/1920)'), buildCropFilter());

console.log('\n2. landscape source renders a real 9:16 clip');
const land = await renderClip({ sourcePath: landscape, startSec: 2, endSec: 6 });
{
  const m = probe(land.outputPath);
  const v = m.streams.find((s) => s.codec_type === 'video');
  const a = m.streams.find((s) => s.codec_type === 'audio');
  ok('is 1080x1920', v?.width === 1080 && v?.height === 1920, `got ${v?.width}x${v?.height}`);
  ok('is h264', v?.codec_name === 'h264');
  ok('keeps the audio', a?.codec_name === 'aac');
  ok('duration matches the requested cut', Math.abs(parseFloat(m.format.duration) - 4) < 0.2, m.format.duration);
  ok('reported size matches the file', land.size === fs.statSync(land.outputPath).size);
}

console.log('\n3. source narrower than 9:16 still renders (crops height, not width)');
{
  const nar = await renderClip({ sourcePath: narrow, startSec: 1, endSec: 4 });
  const m = probe(nar.outputPath);
  const v = m.streams.find((s) => s.codec_type === 'video');
  ok('is 1080x1920', v?.width === 1080 && v?.height === 1920, `got ${v?.width}x${v?.height}`);
  ok('duration matches the requested cut', Math.abs(parseFloat(m.format.duration) - 3) < 0.2, m.format.duration);
}

console.log('\n4. failures throw and leave nothing behind');
{
  let err = null;
  try { await renderClip({ sourcePath: path.join(work, 'missing.mp4'), startSec: 0, endSec: 2 }); }
  catch (e) { err = e; }
  ok('missing source throws', err !== null && /not found/i.test(err?.message ?? ''), err?.message);

  err = null;
  try { await renderClip({ sourcePath: landscape, startSec: 5, endSec: 5 }); } catch (e) { err = e; }
  ok('zero-length cut throws', err !== null && /positive/i.test(err?.message ?? ''), err?.message);

  const dir = path.join(os.tmpdir(), 'cue-clips');
  const before = fs.existsSync(dir) ? fs.readdirSync(dir).length : 0;
  err = null;
  try { await renderClip({ sourcePath: landscape, startSec: 900, endSec: 904 }); } catch (e) { err = e; }
  const after = fs.existsSync(dir) ? fs.readdirSync(dir).length : 0;
  ok('cut past end of source throws instead of returning an empty clip',
    err !== null && /empty/i.test(err?.message ?? ''), err?.message);
  ok('and leaves no file behind', after === before, `before=${before} after=${after}`);
}

console.log('\n5. cropBias moves the crop window');
{
  const md5 = (p) => createHash('md5').update(fs.readFileSync(p)).digest('hex');
  const left = await renderClip({ sourcePath: landscape, startSec: 2, endSec: 3, cropBias: 0 });
  const right = await renderClip({ sourcePath: landscape, startSec: 2, endSec: 3, cropBias: 1 });
  ok('left-biased and right-biased cuts differ', md5(left.outputPath) !== md5(right.outputPath));
}

fs.rmSync(work, { recursive: true, force: true });
console.log(`\n${fail === 0 ? 'ALL PASS' : 'FAILURES'} — ${pass} passed, ${fail} failed\n`);
process.exit(fail === 0 ? 0 : 1);
