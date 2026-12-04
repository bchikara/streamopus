// Small holes at segment rotations must not drift a track out of sync.
//
//   run:  node src/services/__checks__/take-stitch-sync.check.mjs   (needs ffmpeg)
//
// A guest's camera rotated recording segments about 100 ms apart. Holes under
// half a second used to be dropped, so every rotation pulled the rest of the
// track 100 ms early. This synthesises MediaRecorder-style WebM segments with
// 100 ms holes (and a 300 ms late start), stitches them with the REAL
// takeStitchService and measures the output: each segment's first picture
// (by its own grey level) and first sound (end of the silence before it) must
// sit at the start time the recorder gave it, picture and sound together, and
// the whole track must be as long as the take. Jitter within 20 ms stays a
// stream copy, and a sound-only take is placed the same way.

import { execSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(here, '../../..');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'take-stitch-sync-'));

let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? ` (${detail})` : ''}`); }
};

try { execSync('ffmpeg -version', { stdio: 'ignore' }); }
catch { console.error('SKIP: ffmpeg not on PATH'); process.exit(0); }

// Bundled next to node_modules (its imports stay external), one file per run so parallel runs never share it.
const bundle = path.join(backendRoot, 'node_modules', '.cue-check', `takeStitchService-sync-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(bundle), { recursive: true });
execSync(
  `npx --no-install esbuild src/services/takeStitchService.ts --bundle --platform=node --format=esm --packages=external --outfile="${bundle}"`,
  { cwd: backendRoot, stdio: 'ignore' },
);
const svc = await import(bundle);

const FPS = 30;
const FRAME = 1 / FPS;
const SEG_SECS = 1.5;
const HOLE_MS = 100;

/**
 * A WebM segment as MediaRecorder streams it: flat grey picture of `grey` (0-255) and a tone, or the tone alone. The
 * picture is tagged BT.601 limited range, as Chrome's recorder tags its WebM.
 */
function segment(name, grey, { video = true } = {}) {
  const out = path.join(work, name);
  const hex = grey.toString(16).padStart(2, '0');
  const v = video ? `-f lavfi -i color=c=0x${hex}${hex}${hex}:s=320x180:r=${FPS}:d=${SEG_SECS}` : '';
  const codecs = `${video ? '-c:v libvpx -b:v 300k -deadline realtime -cpu-used 8 -colorspace smpte170m -color_range tv' : ''} -c:a libopus`;
  execSync(`ffmpeg -hide_banner -loglevel error -y ${v} -f lavfi -i sine=frequency=440:duration=${SEG_SECS} ${codecs} -f webm pipe:1 > "${out}"`, { shell: '/bin/sh' });
  return out;
}

/** Average luma of every output frame, with its time. */
function frameLuma(file) {
  const out = execSync(`ffmpeg -hide_banner -nostats -i "${file}" -an -vf signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=- -f null -`, { maxBuffer: 64 << 20, stdio: ["ignore", "pipe", "ignore"] }).toString();
  const frames = [];
  let t = null;
  for (const line of out.split('\n')) {
    const time = /pts_time:([\d.]+)/.exec(line);
    if (time) t = Number(time[1]);
    const y = /YAVG=([\d.]+)/.exec(line);
    if (y && t !== null) frames.push({ t, y: Number(y[1]) });
  }
  return frames;
}

/** Each stream's own length in the file (the stitcher's packet-time reading can lag the last frame or two). */
function streamSecs(file) {
  const out = execSync(`ffprobe -v error -show_entries stream=codec_type,duration -of json "${file}"`).toString();
  return Object.fromEntries(JSON.parse(out).streams.map((s) => [s.codec_type, Number(s.duration)]));
}

/** Ends of the silent stretches in the sound where a tone comes back (not the file's own end). */
function soundStarts(file) {
  const r = execSync(`ffmpeg -hide_banner -nostats -i "${file}" -vn -af silencedetect=noise=-40dB:d=0.02 -f null - 2>&1`, { shell: '/bin/sh', maxBuffer: 64 << 20 }).toString();
  const end = streamSecs(file).audio;
  return [...r.matchAll(/silence_end: ([\d.]+)/g)].map((m) => Number(m[1])).filter((t) => t < end - 0.05);
}

const greys = [40, 70, 100, 130, 160, 190, 220, 250];
const segs = greys.map((g, i) => segment(`s${i}.webm`, g));
// Where the recorder said each segment started: 300 ms late (a guest's take-start message), then a 100 ms hole at every rotation.
const startsMs = greys.map((_, i) => 300 + i * (SEG_SECS * 1000 + HOLE_MS));
const lastEnd = startsMs[startsMs.length - 1] / 1000 + SEG_SECS;

console.log('\n1. the rule: every segment is placed on its own start, holes never add up');
{
  const probes = await Promise.all(segs.map((s) => svc.probeSegment(s)));
  const gaps = svc.gapsBetween(probes, startsMs);
  const placed = svc.coveredSpans(probes.map((p) => p.durationSec), gaps).map((s) => s.fromSec);
  const worst = Math.max(...placed.map((at, i) => Math.abs(at - startsMs[i] / 1000)));
  ok('each segment is placed within a frame of its start', worst <= FRAME, `worst ${worst.toFixed(3)} s, gaps ${JSON.stringify(gaps)}`);
  ok('holes are whole frames, so picture and sound fillers match', gaps.every((g) => Math.abs(g * FPS - Math.round(g * FPS)) < 1e-6), JSON.stringify(gaps));
  // The rule this replaces: holes under 0.5 s dropped, each gap measured from the previous segment alone.
  const old = probes.map((p, i) => { const g = i === 0 ? startsMs[0] / 1000 : (startsMs[i] - startsMs[i - 1]) / 1000 - probes[i - 1].durationSec; return g >= 0.5 ? g : 0; });
  const oldLast = svc.coveredSpans(probes.map((p) => p.durationSec), old).at(-1).fromSec;
  const drift = startsMs.at(-1) / 1000 - oldLast;
  console.log(`  (the old rule put the last segment ${drift.toFixed(2)} s early)`);
  ok('the old rule really drifted here (> 0.7 s by the last segment)', drift > 0.7, drift.toFixed(3));
  const noise = svc.gapsBetween(probes.slice(0, 2), [0, probes[0].durationSec * 1000 + 10]);
  ok('a start within 20 ms is noise, not a hole', noise.every((g) => g === 0), JSON.stringify(noise));
}

console.log('\n2. stitched take: picture and sound of each segment where the recorder put them');
{
  const t = await svc.stitchTakeSegments(segs, startsMs);
  ok('re-encoded (holes to fill)', t.mode === 'reencode', t.mode);
  // Untagged, Chrome reads an H.264 picture as BT.709 and ffmpeg (the export) as BT.601: the editor then shows other colours.
  const colour = JSON.parse(execSync(`ffprobe -v error -select_streams v:0 -show_entries stream=color_space,color_range -of json "${t.outputPath}"`).toString()).streams[0];
  ok('the picture keeps the segments\' colour tags (smpte170m, tv)', colour.color_space === 'smpte170m' && colour.color_range === 'tv', JSON.stringify(colour));
  const keys = execSync(`ffprobe -v error -select_streams v:0 -show_entries packet=pts_time,flags -of csv=p=0 "${t.outputPath}"`).toString().split('\n').filter((l) => l.includes('K')).map((l) => Number(l.split(',')[0]));
  ok('a keyframe every second (seeking in the editor stays quick)', keys.every((k, i) => i === 0 || k - keys[i - 1] <= 1 + FRAME), JSON.stringify(keys));
  const secs = streamSecs(t.outputPath);
  console.log(`  picture ${secs.video.toFixed(3)} s, sound ${secs.audio.toFixed(3)} s, take ${lastEnd.toFixed(3)} s`);
  ok(`picture is the take's length (${lastEnd.toFixed(2)} s, within a frame)`, Math.abs(secs.video - lastEnd) <= FRAME, `got ${secs.video}`);
  ok('sound is the take\'s length (within 40 ms)', Math.abs(secs.audio - lastEnd) <= 0.04, `got ${secs.audio}`);
  const frames = frameLuma(t.outputPath);
  const levels = await Promise.all(segs.map(async (s) => frameLuma(s)[0].y));
  const pictureAt = levels.map((y) => frames.find((f) => Math.abs(f.y - y) < 4)?.t ?? NaN);
  const soundAt = soundStarts(t.outputPath);
  ok('sound found after the lead-in and every hole', soundAt.length === segs.length, JSON.stringify(soundAt));
  const pErr = pictureAt.map((at, i) => at - startsMs[i] / 1000);
  const sErr = soundAt.map((at, i) => at - startsMs[i] / 1000);
  console.log(`  picture offsets (s): ${pErr.map((e) => e.toFixed(3)).join(' ')}`);
  console.log(`  sound offsets   (s): ${sErr.map((e) => e.toFixed(3)).join(' ')}`);
  ok('every picture starts within a frame and a half of its start', pErr.every((e) => Math.abs(e) <= 1.5 * FRAME), JSON.stringify(pErr));
  ok('every sound starts within a frame and a half of its start', sErr.every((e) => Math.abs(e) <= 1.5 * FRAME), JSON.stringify(sErr));
  ok('the last segment has not drifted (picture and sound)', Math.abs(pErr.at(-1)) <= 1.5 * FRAME && Math.abs(sErr.at(-1)) <= 1.5 * FRAME);
  const av = pictureAt.map((p, i) => p - soundAt[i]);
  ok('picture and sound start together (A/V within a frame and a half)', av.every((d) => Math.abs(d) <= 1.5 * FRAME), JSON.stringify(av));
  const lead = frames.filter((f) => f.t < startsMs[0] / 1000 - FRAME);
  ok('the late start is black, not the first picture', lead.length > 0 && lead.every((f) => f.y < 20), JSON.stringify(lead.slice(0, 3)));
  const holeFrames = frames.filter((f) => f.t > startsMs[1] / 1000 - HOLE_MS / 1000 + FRAME / 2 && f.t < startsMs[1] / 1000 - FRAME / 2);
  ok('a rotation hole holds the last picture (no black flash)', holeFrames.length > 0 && holeFrames.every((f) => Math.abs(f.y - levels[0]) < 4), JSON.stringify(holeFrames));
  svc.removeStitchOutput(t.outputPath);
}

console.log('\n3. jitter only: still a stream copy');
{
  const probes = await Promise.all(segs.slice(0, 3).map((s) => svc.probeSegment(s)));
  let at = 0;
  // Each start 8 ms after the previous segment's end on the take's clock (the jitter does not build up).
  const tight = probes.map((p, i) => { const s = i === 0 ? 0 : at * 1000 + 8; at += p.durationSec; return s; });
  const t = await svc.stitchTakeSegments(segs.slice(0, 3), tight);
  ok('segments within 20 ms of their starts are joined by copy', t.mode === 'copy', t.mode);
  svc.removeStitchOutput(t.outputPath);
}

console.log('\n4. sound only: placed the same way');
{
  const mics = greys.slice(0, 5).map((g, i) => segment(`m${i}.webm`, g, { video: false }));
  const starts = mics.map((_, i) => i * (SEG_SECS * 1000 + HOLE_MS));
  const t = await svc.stitchTakeSegments(mics, starts);
  const end = starts.at(-1) / 1000 + SEG_SECS;
  ok(`total length is the take's (${end.toFixed(2)} s, within 40 ms)`, Math.abs(streamSecs(t.outputPath).audio - end) <= 0.04, `got ${streamSecs(t.outputPath).audio}`);
  const at = soundStarts(t.outputPath);
  const err = at.map((s, i) => s - starts[i + 1] / 1000);
  console.log(`  sound offsets (s): ${err.map((e) => e.toFixed(3)).join(' ')}`);
  ok('every hole is filled and each sound starts on its time (within 25 ms)', at.length === mics.length - 1 && err.every((e) => Math.abs(e) <= 0.025), JSON.stringify(at));
  svc.removeStitchOutput(t.outputPath);
}

console.log('\n5. colour: a BT.601 camera keeps its colours in every player');
{
  // Chrome's fake camera: green 0,136,0, recorded as Chrome's MediaRecorder does (BT.601 limited, only the matrix
  // and range tagged). Linux Chrome reads an H.264 file whose primaries and transfer are unspecified as BT.709 (green
  // drawn 0,77,0), so the re-encode must carry all four tags, in the H.264 header and the MP4's colr box.
  const green = (name) => {
    const out = path.join(work, name);
    execSync(`ffmpeg -hide_banner -loglevel error -y -f lavfi -i color=c=0x008800:s=320x180:r=${FPS}:d=${SEG_SECS} -f lavfi -i sine=frequency=440:duration=${SEG_SECS} -vf scale=out_color_matrix=bt601:out_range=tv,format=yuv420p -c:v libvpx -b:v 300k -deadline realtime -cpu-used 8 -colorspace smpte170m -color_range tv -c:a libopus -f webm pipe:1 > "${out}"`, { shell: '/bin/sh' });
    return out;
  };
  const cams = [green('g0.webm'), green('g1.webm')];
  const t = await svc.stitchTakeSegments(cams, [0, SEG_SECS * 1000 + HOLE_MS]);
  ok('re-encoded (a hole to fill)', t.mode === 'reencode', t.mode);
  const tags = JSON.parse(execSync(`ffprobe -v error -select_streams v:0 -show_entries stream=color_space,color_range,color_primaries,color_transfer -of json "${t.outputPath}"`).toString()).streams[0];
  ok('matrix, primaries and transfer all smpte170m, range tv', tags.color_space === 'smpte170m' && tags.color_primaries === 'smpte170m' && tags.color_transfer === 'smpte170m' && tags.color_range === 'tv', JSON.stringify(tags));
  ok('the MP4 carries a colr box (nclx)', fs.readFileSync(t.outputPath).includes(Buffer.from('nclx')));
  const rgb = (file, matrix) => [...execSync(`ffmpeg -v error -ss 0.5 -i "${file}" -frames:v 1 -vf "crop=2:2:160:90,scale=${matrix ? `in_color_matrix=${matrix}:` : ''}out_range=pc,format=rgb24" -f rawvideo -`)].slice(0, 3);
  const source = rgb(cams[0]);
  const stitched = rgb(t.outputPath);
  const as709 = rgb(t.outputPath, 'bt709');
  console.log(`  source ${source}, stitched (as tagged, the export) ${stitched}, the same read as BT.709 ${as709}`);
  ok('the export reads the stitched take as the camera recorded it (within 3 levels)', stitched.every((v, i) => Math.abs(v - source[i]) <= 3), `${stitched} vs ${source}`);
  ok('read as BT.709 it would be visibly off (the case the tags prevent)', Math.abs(as709[1] - source[1]) > 20, `${as709} vs ${source}`);
  svc.removeStitchOutput(t.outputPath);
}

fs.rmSync(bundle, { force: true });
fs.rmSync(work, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
