// Standalone check: a 4K 60 fps take stays 4K 60 fps through assembly (tracker rec-quality-4k-60).
//
//   run:  node src/services/__checks__/take-stitch-4k60.check.mjs
//
// Exercises the REAL takeStitchService and frameRate helpers (bundled to ESM on the fly) on
// generated 3840x2160 60 fps WebM segment pairs written to a pipe (no duration in the header,
// like Chrome's MediaRecorder). Pinned:
//   - two matching segments join by copy and stay 3840x2160 at 60 fps, with the right length;
//   - two segments with a lost stretch between them (re-encode path: black fills the hole)
//     stay 3840x2160 at 60 fps, with the right length (this used to force fps=30);
//   - a take stepped down from 60 to 30 mid-way comes out at 60;
//   - the backup-copy patch command carries the person's own rate;
//   - the editor's light copy of a 4K take is 720p and keeps 60 fps.

import { execSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(here, '../../..');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'take-4k60-check-'));

let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
};
const near = (a, b, tol = 0.35) => Math.abs(a - b) <= tol;

try { execSync('ffmpeg -version', { stdio: 'ignore' }); }
catch { console.error('SKIP: ffmpeg not on PATH'); process.exit(0); }

const bundleDir = path.join(backendRoot, 'node_modules', '.cue-check');
fs.mkdirSync(bundleDir, { recursive: true });
const bundle = (entry, name) => {
  const out = path.join(bundleDir, name);
  execSync(`npx --no-install esbuild ${entry} --bundle --platform=node --format=esm --packages=external --outfile="${out}"`, { cwd: backendRoot, stdio: 'ignore' });
  return import(out);
};
const svc = await bundle('src/services/takeStitchService.ts', 'takeStitchService-4k60.mjs');
const rate = await bundle('src/services/media/frameRate.ts', 'frameRate.mjs');
const patch = await bundle('src/services/backupCopy/patchArgs.ts', 'patchArgs-4k60.mjs');
const proxy = await bundle('src/services/media/proxy.ts', 'proxy-4k60.mjs');

/** What ffprobe says about the picture: size, rate, frame count. */
const picture = (p) => {
  const s = JSON.parse(execSync(`ffprobe -v error -select_streams v:0 -count_frames -show_entries stream=width,height,r_frame_rate,avg_frame_rate,nb_read_frames -of json "${p}"`).toString()).streams[0];
  const [n, d] = String(s.avg_frame_rate || s.r_frame_rate).split('/').map(Number);
  return { width: s.width, height: s.height, fps: d ? n / d : n, frames: Number(s.nb_read_frames) };
};

// MediaRecorder-like WebM, streamed (no duration/cues): VP8 at realtime speed keeps 4K encodes quick.
const webm = (name, { secs, fps = 60, size = '3840x2160' }) => {
  const out = path.join(work, name);
  execSync(
    `ffmpeg -hide_banner -loglevel error -y -f lavfi -i color=c=0x3366aa:size=${size}:rate=${fps}:duration=${secs} -f lavfi -i sine=frequency=440:duration=${secs} ` +
    `-c:v libvpx -b:v 2M -deadline realtime -cpu-used 16 -threads 8 -c:a libopus -f webm pipe:1 > "${out}"`,
    { shell: '/bin/sh' },
  );
  return out;
};

console.log('\n1. frame-rate rules');
ok('60/1 reads 60', rate.parseRate('60/1') === 60);
ok('60000/1001 reads 60', rate.parseRate('60000/1001') === 60);
ok('a timebase (1000/1) is not a rate', rate.parseRate('1000/1') === undefined);
ok('0/0 is not a rate', rate.parseRate('0/0') === undefined);
ok('average first, then base rate', rate.streamFps({ avg_frame_rate: '0/0', r_frame_rate: '60/1' }) === 60);
ok('counted: 600 frames in 10 s is 60', rate.countedFps(600, 10) === 60);
ok('output: the fastest segment, at most 60, 30 when unknown', rate.outputFps([30, 60]) === 60 && rate.outputFps([120]) === 60 && rate.outputFps([undefined]) === 30);

const s1 = webm('s1.webm', { secs: 2 });
const s2 = webm('s2.webm', { secs: 3 });

console.log('\n2. probe reads 4K at 60');
{
  const p = await svc.probeSegment(s1);
  ok('3840x2160', p.video?.width === 3840 && p.video?.height === 2160, JSON.stringify(p.video));
  ok('60 fps', p.fps === 60, String(p.fps));
  ok('~2 s', near(p.durationSec, 2), String(p.durationSec));
}

console.log('\n3. matching pair: copy, stays 3840x2160@60, 5 s');
{
  const t = await svc.stitchTakeSegments([s1, s2]);
  const v = picture(t.outputPath);
  ok('mode is copy', t.mode === 'copy', t.mode);
  ok('3840x2160', v.width === 3840 && v.height === 2160, JSON.stringify(v));
  ok('60 fps', near(v.fps, 60, 0.5) && t.fps === 60, `${v.fps} / ${t.fps}`);
  ok('duration ~5 s', near(t.durationSec, 5, 0.3), String(t.durationSec));
  ok('~300 frames', Math.abs(v.frames - 300) <= 6, String(v.frames));
  svc.removeStitchOutput(t.outputPath);
}

console.log('\n4. pair with a 1.5 s lost stretch between them: re-encode, stays 3840x2160@60, 6.5 s');
{
  const t = await svc.stitchTakeSegments([s1, s2], [0, 3500]);
  const v = picture(t.outputPath);
  ok('mode is reencode', t.mode === 'reencode', t.mode);
  ok('3840x2160 (never scaled to 1080)', v.width === 3840 && v.height === 2160, JSON.stringify(v));
  ok('60 fps (no fps=30)', near(v.fps, 60, 0.5), String(v.fps));
  ok('duration ~6.5 s', near(t.durationSec, 6.5, 0.3), String(t.durationSec));
  ok('~390 frames', Math.abs(v.frames - 390) <= 8, String(v.frames));
  svc.removeStitchOutput(t.outputPath);
}

console.log('\n5. stepped down from 60 to 30 mid-take (same codec and size: joined by copy)');
{
  const s3 = webm('s3.webm', { secs: 2, fps: 30 });
  const t = await svc.stitchTakeSegments([s1, s3]);
  const v = picture(t.outputPath);
  ok('mode is copy (no re-encode just for the rate change)', t.mode === 'copy', t.mode);
  ok('reported at the faster rate, 60', t.fps === 60, String(t.fps));
  ok('every frame kept (120 at 60 fps + 60 at 30 fps)', Math.abs(v.frames - 180) <= 4, String(v.frames));
  ok('still 3840x2160', v.width === 3840 && v.height === 2160, JSON.stringify(v));
  ok('duration ~4 s', near(t.durationSec, 4, 0.3), String(t.durationSec));
  svc.removeStitchOutput(t.outputPath);
  const g = await svc.stitchTakeSegments([s1, s3], [0, 3000]);
  const gv = picture(g.outputPath);
  ok('with a hole (re-encode): output 60 fps', g.mode === 'reencode' && near(gv.fps, 60, 0.5), `${g.mode} ${gv.fps}`);
  ok('with a hole: duration ~5 s', near(g.durationSec, 5, 0.3), String(g.durationSec));
  svc.removeStitchOutput(g.outputPath);
}

console.log('\n6. backup patch keeps the person\'s rate');
{
  const timeline = [{ src: 'local', fromSec: 0, toSec: 2 }, { src: 'blank', durationSec: 1 }];
  const args = patch.buildPatchArgs(timeline, { localPath: 'a.webm', backupPaths: [], has: { local: { video: true, audio: true }, backup: [] }, frame: { width: 3840, height: 2160, fps: 60 } }, 'out.mp4');
  const graph = args[args.indexOf('-filter_complex') + 1];
  ok('fps=60 on the person\'s picture, r=60 on blanks, no 30', graph.includes('fps=60') && graph.includes(':r=60:') && !graph.includes('fps=30') && !graph.includes(':r=30:'), graph);
  const old = patch.buildPatchArgs(timeline, { localPath: 'a.webm', backupPaths: [], has: { local: { video: true, audio: true }, backup: [] }, frame: { width: 1280, height: 720 } }, 'out.mp4');
  ok('no rate known: 30 as before', old[old.indexOf('-filter_complex') + 1].includes('fps=30'));
}

console.log('\n7. the editor\'s light copy of a 4K60 take is 720p at 60');
{
  const probe = { kind: 'video', container: 'matroska,webm', mimeType: 'video/webm', duration: 2, bitrate: 0, hasVideo: true, hasAudio: true, rotation: 0, width: 3840, height: 2160, fps: 60 };
  const out = path.join(work, 'proxy.mp4');
  execSync(`ffmpeg ${proxy.proxyArgs(s1, out, probe).map((a) => `'${a.replace(/'/g, "'\\''")}'`).join(' ')}`, { shell: '/bin/sh', stdio: 'ignore' });
  const v = picture(out);
  ok('720p short side', Math.min(v.width, v.height) === 720 && v.width === 1280, JSON.stringify(v));
  ok('keeps 60 fps', near(v.fps, 60, 0.5), String(v.fps));
}

fs.rmSync(work, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
