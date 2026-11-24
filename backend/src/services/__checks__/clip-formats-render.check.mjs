// Standalone check for clip platform formats through ffmpeg (clipRenderService with an aspect).
//
//   run:  node src/services/__checks__/clip-formats-render.check.mjs
//
// Like clip-render.check.mjs it bundles the REAL service and runs it on generated media: a 16:9
// 1280x720 take cut into 9:16 (1080x1920), 1:1 (1080x1080) and 4:5 (1080x1350), each checked for its
// size, its length and its audio with ffprobe; the 1:1 crop moves with the crop position like the
// 9:16 one does; and the filter for each shape uses that shape's own sizes.

import { execSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(here, '../../..');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'clip-formats-check-'));

let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
};
const probe = (p) => JSON.parse(execSync(
  `ffprobe -v error -show_entries format=duration -show_entries stream=codec_type,width,height,sample_aspect_ratio -of json "${p}"`,
).toString());

try { execSync('ffmpeg -version', { stdio: 'ignore' }); }
catch { console.error('SKIP: ffmpeg not on PATH'); process.exit(0); }

const bundle = path.join(backendRoot, 'node_modules', '.cue-check', 'clipRenderService-formats.mjs');
fs.mkdirSync(path.dirname(bundle), { recursive: true });
execSync(
  `npx --no-install esbuild src/services/clipRenderService.ts --bundle --platform=node ` +
  `--format=esm --packages=external --outfile="${bundle}"`,
  { cwd: backendRoot, stdio: 'ignore' },
);
const { renderClip, buildCropFilter } = await import(bundle);

const wide = path.join(work, 'wide.mp4');
execSync(
  `ffmpeg -hide_banner -loglevel error -y -f lavfi -i testsrc2=size=1280x720:rate=30:duration=8 ` +
  `-f lavfi -i sine=frequency=440:duration=8 -c:v libx264 -pix_fmt yuv420p -c:a aac -shortest "${wide}"`,
);

console.log('\n1. the filter uses each shape\'s own size');
ok('9:16 unchanged by default', buildCropFilter() === buildCropFilter(0.5, '9:16'));
ok('1:1 crops a square window', buildCropFilter(0.5, '1:1').includes('min(iw\\,ih*1080/1080)') && buildCropFilter(0.5, '1:1').endsWith('crop=1080:1080,setsar=1'), buildCropFilter(0.5, '1:1'));
ok('16:9 scales to 1920x1080', buildCropFilter(0.5, '16:9').includes('scale=1920:1080'));

console.log('\n2. a 16:9 take made in each shape');
const shapes = [['9:16', 1080, 1920], ['1:1', 1080, 1080], ['4:5', 1080, 1350]];
for (const [aspect, w, h] of shapes) {
  const out = await renderClip({ sourcePath: wide, startSec: 1.5, endSec: 5.5, aspect });
  const m = probe(out.outputPath);
  const v = m.streams.find((s) => s.codec_type === 'video');
  const a = m.streams.find((s) => s.codec_type === 'audio');
  ok(`${aspect} is ${w}x${h}`, v?.width === w && v?.height === h, `got ${v?.width}x${v?.height}`);
  ok(`${aspect} reports its size`, out.width === w && out.height === h && out.aspect === aspect);
  ok(`${aspect} square pixels`, !v?.sample_aspect_ratio || v.sample_aspect_ratio === '1:1', v?.sample_aspect_ratio);
  ok(`${aspect} lasts the cut (4 s)`, Math.abs(parseFloat(m.format.duration) - 4) < 0.2, m.format.duration);
  ok(`${aspect} keeps the sound`, Boolean(a));
  ok(`${aspect} file name says its shape`, out.outputPath.endsWith(`_${aspect.replace(':', 'x')}.mp4`), out.outputPath);
}

console.log('\n3. the crop position moves the square window too');
{
  const md5 = (p) => execSync(`md5 -q "${p}" 2>/dev/null || md5sum "${p}" | cut -d" " -f1`).toString().trim();
  const left = await renderClip({ sourcePath: wide, startSec: 2, endSec: 3, cropBias: 0, aspect: '1:1' });
  const right = await renderClip({ sourcePath: wide, startSec: 2, endSec: 3, cropBias: 1, aspect: '1:1' });
  ok('left and right square cuts differ', md5(left.outputPath) !== md5(right.outputPath));
}

fs.rmSync(work, { recursive: true, force: true });
console.log(`\n${fail === 0 ? 'ALL PASS' : 'FAILURES'} — ${pass} passed, ${fail} failed\n`);
process.exit(fail === 0 ? 0 : 1);
