// Standalone check for take stitching (docs/STUDIO_FUNCTIONAL_GAPS.md S-1, slice 3b).
//
//   run:  node src/services/__checks__/take-stitch.check.mjs
//
// Exercises the REAL takeStitchService (bundled to ESM on the fly) against
// generated WebM segments. Segments are written to a pipe, so like Chrome's
// MediaRecorder output they carry no duration and no cues in the header — the
// case that makes naive duration checks read 0 or N/A.
//
// Pinned behaviours:
//   - matching segments are joined WITHOUT re-encoding and keep every second;
//   - the `concat:` protocol really does drop segments on WebM (so the
//     duration guard is load-bearing, not decorative);
//   - mismatched segments (resolution change, a segment without audio) are
//     re-encoded into one frame size with continuous audio;
//   - segments with the same streams in a different order are still joined by
//     copy without losing the second one.

import { execSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(here, '../../..');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'take-stitch-check-'));

let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
};
const streamsOf = (p) => JSON.parse(execSync(
  `ffprobe -v error -show_entries stream=codec_type,codec_name,width,height -of json "${p}"`,
).toString()).streams;
const near = (a, b, tol = 0.35) => Math.abs(a - b) <= tol;

try { execSync('ffmpeg -version', { stdio: 'ignore' }); }
catch { console.error('SKIP: ffmpeg not on PATH'); process.exit(0); }

const bundle = path.join(backendRoot, 'node_modules', '.cue-check', 'takeStitchService.mjs');
fs.mkdirSync(path.dirname(bundle), { recursive: true });
execSync(
  `npx --no-install esbuild src/services/takeStitchService.ts --bundle --platform=node ` +
  `--format=esm --packages=external --outfile="${bundle}"`,
  { cwd: backendRoot, stdio: 'ignore' },
);
const svc = await import(bundle);

// MediaRecorder-like WebM: VP8 + Opus, streamed (no duration/cues in header).
const webm = (name, { size = '640x360', secs, audio = true, videoOn = true }) => {
  const out = path.join(work, name);
  const v = videoOn ? `-f lavfi -i testsrc=size=${size}:rate=30:duration=${secs}` : '';
  const a = audio ? `-f lavfi -i sine=frequency=440:duration=${secs}` : '';
  const codecs = `${videoOn ? '-c:v libvpx -b:v 400k -deadline realtime -cpu-used 8' : ''} ${audio ? '-c:a libopus' : ''}`;
  execSync(`ffmpeg -hide_banner -loglevel error -y ${v} ${a} ${codecs} -f webm pipe:1 > "${out}"`, { shell: '/bin/sh' });
  return out;
};

console.log('\n1. pure helpers');
ok('assertDurationMatches accepts container rounding', (() => { try { svc.assertDurationMatches(9.2, 9); return true; } catch { return false; } })());
ok('assertDurationMatches rejects a dropped segment', (() => { try { svc.assertDurationMatches(3, 9); return false; } catch { return true; } })());
ok('assertDurationMatches rejects zero output', (() => { try { svc.assertDurationMatches(0, 0.2); return false; } catch { return true; } })());
const pv = (w, h, ac = 'opus') => ({ path: 'x', durationSec: 1, video: { codec: 'vp8', width: w, height: h }, audio: ac ? { codec: ac, sampleRate: 48000, channels: 2 } : undefined });
ok('canStreamCopy true for identical params', svc.canStreamCopy([pv(640, 360), pv(640, 360)]));
ok('canStreamCopy false on resolution change', !svc.canStreamCopy([pv(640, 360), pv(1280, 720)]));
ok('canStreamCopy false when a segment lost audio', !svc.canStreamCopy([pv(640, 360), pv(640, 360, null)]));

const a1 = webm('a1.webm', { secs: 3 });
const a2 = webm('a2.webm', { secs: 4 });
const a3 = webm('a3.webm', { secs: 2 });

console.log('\n2. headerless MediaRecorder-style segments still measure correctly');
{
  const p = await svc.probeSegment(a2);
  ok('duration measured from packets (~4s)', near(p.durationSec, 4), `got ${p.durationSec}`);
  ok('video + audio detected', !!p.video && !!p.audio);
}

console.log('\n3. the concat: PROTOCOL drops segments on WebM (why the guard exists)');
{
  const bad = path.join(work, 'bad.webm');
  execSync(`ffmpeg -hide_banner -loglevel error -y -i "concat:${a1}|${a2}|${a3}" -c copy "${bad}"`);
  const p = await svc.probeSegment(bad);
  ok('protocol output is short of the 9s input', p.durationSec < 8, `got ${p.durationSec.toFixed(2)}s`);
}

console.log('\n4. matching segments: joined by copy, nothing lost');
{
  const t = await svc.stitchTakeSegments([a1, a2, a3]);
  const s = streamsOf(t.outputPath);
  ok('mode is copy (no re-encode)', t.mode === 'copy', t.mode);
  ok('duration ~9s', near(t.durationSec, 9, 0.5), `got ${t.durationSec}`);
  ok('keeps VP8 + Opus in WebM', s.some((x) => x.codec_name === 'vp8') && s.some((x) => x.codec_name === 'opus') && t.mimeType === 'video/webm');
  ok('segmentCount reported', t.segmentCount === 3);
  svc.removeStitchOutput(t.outputPath);
  ok('cleanup removes the temp dir', !fs.existsSync(path.dirname(t.outputPath)));
}

console.log('\n5. mismatched segments: resolution change + a segment with no audio');
{
  const b1 = webm('b1.webm', { size: '1280x720', secs: 3 });
  const b2 = webm('b2.webm', { size: '640x480', secs: 2, audio: false });
  const b3 = webm('b3.webm', { size: '1280x720', secs: 2 });
  const t = await svc.stitchTakeSegments([b1, b2, b3]);
  const s = streamsOf(t.outputPath);
  const v = s.find((x) => x.codec_type === 'video');
  ok('mode is reencode', t.mode === 'reencode', t.mode);
  ok('duration ~7s', near(t.durationSec, 7, 0.5), `got ${t.durationSec}`);
  ok('one frame size: first segment\'s 1280x720', v && v.width === 1280 && v.height === 720, JSON.stringify(v));
  ok('audio present across the silent segment', s.some((x) => x.codec_type === 'audio'));
  svc.removeStitchOutput(t.outputPath);
}

console.log('\n6. single segment and audio-only takes');
{
  const one = await svc.stitchTakeSegments([a2]);
  ok('single segment copies and keeps ~4s', one.mode === 'copy' && near(one.durationSec, 4, 0.5), `${one.mode} ${one.durationSec}`);
  svc.removeStitchOutput(one.outputPath);

  const m1 = webm('m1.webm', { secs: 2, videoOn: false });
  const m2 = webm('m2.webm', { secs: 3, videoOn: false });
  const mic = await svc.stitchTakeSegments([m1, m2]);
  const s = streamsOf(mic.outputPath);
  ok('audio-only: copy, ~5s, audio/webm, no video stream',
    mic.mode === 'copy' && near(mic.durationSec, 5, 0.5) && mic.mimeType === 'audio/webm' && !s.some((x) => x.codec_type === 'video'),
    `${mic.mode} ${mic.durationSec} ${mic.mimeType}`);
  svc.removeStitchOutput(mic.outputPath);
}

console.log('\n8. a lost stretch is filled, so the track keeps the take\'s length (sync)');
{
  const pr = (d) => ({ path: 'x', durationSec: d });
  const g = svc.gapsBetween([pr(3), pr(4), pr(2)], [0, 5000, 9300]);
  ok('gaps from start times: 2s after the first, and the 0.3s hole too (small holes add up)', g[0] === 0 && Math.abs(g[1] - 2) < 0.01 && Math.abs(g[2] - 0.3) < 0.01, JSON.stringify(g));
  ok('no start times means no padding', svc.gapsBetween([pr(3), pr(4)]).every((x) => x === 0));
  const late = svc.gapsBetween([pr(3), pr(4)], [7000, 10000]);
  ok('a late start is padded before the first segment', Math.abs(late[0] - 7) < 0.01 && late[1] === 0, JSON.stringify(late));
  ok('a start 0.3s late is padded too (placed on the take\'s clock)', Math.abs(svc.gapsBetween([pr(3)], [300])[0] - 0.3) < 0.01);
  ok('a start within 20 ms is timestamp noise', svc.gapsBetween([pr(3)], [15])[0] === 0);
  const lt = await svc.stitchTakeSegments([a1], [4000]);
  ok('late joiner track is padded to its place in the take (~7s)', near(lt.durationSec, 7, 0.5), `got ${lt.durationSec}`);
  svc.removeStitchOutput(lt.outputPath);
  // a1 3s at 0, a2 4s starting at 5s (a 2s outage): the track must be ~9s and still in sync.
  const t = await svc.stitchTakeSegments([a1, a2], [0, 5000]);
  ok('padded take is ~9s, not 7s', near(t.durationSec, 9, 0.5), `got ${t.durationSec}`);
  ok('padding forces a re-encode', t.mode === 'reencode', t.mode);
  const s = streamsOf(t.outputPath);
  ok('video and audio both run through the gap', s.some((x) => x.codec_type === 'video') && s.some((x) => x.codec_type === 'audio'));
  svc.removeStitchOutput(t.outputPath);
  const m1 = webm('g1.webm', { secs: 2, videoOn: false });
  const m2 = webm('g2.webm', { secs: 2, videoOn: false });
  const mic = await svc.stitchTakeSegments([m1, m2], [0, 4000]);
  ok('audio-only take padded with silence to ~6s', near(mic.durationSec, 6, 0.5) && !streamsOf(mic.outputPath).some((x) => x.codec_type === 'video'), `got ${mic.durationSec}`);
  svc.removeStitchOutput(mic.outputPath);
}

console.log('\n9. a failed stitch leaves no temp files behind');
{
  const before = fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('take-')).length;
  const junk = path.join(work, 'junk.webm');
  fs.writeFileSync(junk, 'not media');
  const threw = await svc.stitchTakeSegments([a1, junk]).then(() => false, () => true);
  const after = fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('take-')).length;
  ok('bad input throws', threw);
  ok('temp dir removed', after === before, `${before} -> ${after}`);
}

console.log('\n10. lossless WAV segments (as PcmRecorder writes them: 48 kHz 16-bit mono, length marked unknown)');
{
  const pcmWav = (name, secs, freq) => {
    const sr = 48000, n = Math.round(sr * secs);
    const h = Buffer.alloc(44);
    h.write('RIFF', 0); h.writeUInt32LE(0xffffffff, 4); h.write('WAVE', 8); h.write('fmt ', 12);
    h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(sr, 24);
    h.writeUInt32LE(sr * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(0xffffffff, 40);
    const d = Buffer.alloc(n * 2);
    for (let i = 0; i < n; i++) d.writeInt16LE(Math.round(12000 * Math.sin(2 * Math.PI * freq * i / sr)), i * 2);
    const out = path.join(work, name);
    fs.writeFileSync(out, Buffer.concat([h, d]));
    return out;
  };
  const w1 = pcmWav('w1.wav', 2, 440), w2 = pcmWav('w2.wav', 3, 660);
  const codecOf = (p) => streamsOf(p).find((x) => x.codec_type === 'audio')?.codec_name;
  const joined = await svc.stitchTakeSegments([w1, w2], [0, 2000]);
  ok('back-to-back WAV segments join without re-encoding', joined.mode === 'copy', joined.mode);
  ok('result is WAV, still PCM', joined.mimeType === 'audio/wav' && joined.outputPath.endsWith('.wav') && codecOf(joined.outputPath) === 'pcm_s16le', `${joined.mimeType} ${codecOf(joined.outputPath)}`);
  ok('lengths add up exactly (5 s)', near(joined.durationSec, 5, 0.05), `got ${joined.durationSec}`);
  svc.removeStitchOutput(joined.outputPath);
  const gapped = await svc.stitchTakeSegments([w1, w2], [0, 4000]);
  ok('a lost stretch is filled and the file stays lossless', gapped.mimeType === 'audio/wav' && codecOf(gapped.outputPath) === 'pcm_s16le' && near(gapped.durationSec, 7, 0.1), `${gapped.mimeType} ${codecOf(gapped.outputPath)} ${gapped.durationSec}`);
  svc.removeStitchOutput(gapped.outputPath);
}

console.log('\n11. segments whose streams come in a different order (Chrome muxes whichever frame arrives first)');
{
  const o1 = webm('o1.webm', { secs: 3 });
  const o2 = path.join(work, 'o2.webm');
  execSync(`ffmpeg -hide_banner -loglevel error -y -f lavfi -i sine=frequency=440:duration=4 -f lavfi -i testsrc=size=640x360:rate=30:duration=4 -map 0:a -map 1:v -c:a libopus -c:v libvpx -b:v 400k -deadline realtime -cpu-used 8 -f webm pipe:1 > "${o2}"`, { shell: '/bin/sh' });
  ok('the second segment really is audio first', streamsOf(o2)[0].codec_type === 'audio');
  ok('probe reports the stream order', (await svc.probeSegment(o2)).order === 'audio,video' && (await svc.probeSegment(o1)).order === 'video,audio');
  // ffmpeg's own WebM happens to concat fine here; Chrome's (opus first frame at 0, vp9 at 0.005) did not:
  // a real paused take came out 8.3 s of 17.2 s before the segments were put in one order.
  const t = await svc.stitchTakeSegments([o1, o2], [0, 3000]);
  const s = streamsOf(t.outputPath);
  ok('still joined by copy', t.mode === 'copy', t.mode);
  ok('keeps both segments (~7s)', near(t.durationSec, 7, 0.5), `got ${t.durationSec}`);
  ok('one video and one audio stream', s.filter((x) => x.codec_type === 'video').length === 1 && s.filter((x) => x.codec_type === 'audio').length === 1, JSON.stringify(s));
  svc.removeStitchOutput(t.outputPath);
}

console.log('\n7. empty input is refused');
ok('no segments throws', await svc.stitchTakeSegments([]).then(() => false, () => true));

fs.rmSync(work, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
