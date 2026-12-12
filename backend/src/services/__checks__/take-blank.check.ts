// Real ffmpeg: left-out stretches of an assembled stream (../takeBlank.ts, utils/recordSelection.ts streamPlan)
// are black and silent exactly there, the rest untouched, and the length unchanged; an open end runs to the end.
//   run (from backend/):  npx tsx src/services/__checks__/take-blank.check.ts
import { execFileSync, spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { blankArgs, blankSpans, enableExpr } from '../takeBlank';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) { pass++; return; }
  fail++;
  process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` - ${JSON.stringify(detail)}` : ''}\n`);
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'take-blank-check-'));
const ff = (args: string[]) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args]);

/** Mean luma of the frame at `t` (0..255). */
function lumaAt(file: string, t: number): number {
  const out = execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-ss', String(t), '-i', file, '-frames:v', '1', '-vf', 'scale=32:18,format=gray', '-f', 'rawvideo', '-']);
  return out.reduce((a, b) => a + b, 0) / out.length;
}
/** Loudest sample (dBFS) of [from, to) seconds; -100 for digital silence. */
function volume(file: string, from: number, to: number): number {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-ss', String(from), '-t', String(to - from), '-i', file, '-af', 'volumedetect', '-vn', '-f', 'null', '-'], { encoding: 'utf8' });
  const m = /max_volume: (-?[\d.]+|-inf) dB/.exec(r.stderr);
  return !m || m[1] === '-inf' ? -100 : Number(m[1]);
}
const duration = (file: string) => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]).toString().trim());

async function main(): Promise<void> {
  check(enableExpr([[1, 2], [3, Infinity]], 6) === 'between(t,1.000,2.000)+between(t,3.000,7.000)', 'enable expression, open end past the file', enableExpr([[1, 2], [3, Infinity]], 6));
  check(blankArgs({ path: 'in', hasVideo: false, hasAudio: true, durationSec: 4 }, [], [[1, 2]], 'out').includes("volume=0:enable='between(t,1.000,2.000)'"), 'sound-only file: only the volume filter');

  const src = path.join(work, 'cam.mp4');
  ff(['-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=30:duration=8', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=8', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', src]);
  const r = await blankSpans({ path: src, hasVideo: true, hasAudio: true, durationSec: duration(src) }, [[2, 4]], [[5, Infinity]]);
  check(fs.existsSync(r.outputPath) && r.mimeType === 'video/mp4' && path.dirname(r.outputPath) === work, 'written next to the input as MP4');
  check(Math.abs(duration(r.outputPath) - duration(src)) < 0.1, 'same length (still in sync)', { in: duration(src), out: duration(r.outputPath) });
  check(lumaAt(r.outputPath, 3) < 20, 'black inside the left-out stretch (2-4 s)', lumaAt(r.outputPath, 3));
  check(lumaAt(r.outputPath, 1) > 60 && lumaAt(r.outputPath, 4.6) > 60, 'picture untouched outside it', { at1: lumaAt(r.outputPath, 1), at46: lumaAt(r.outputPath, 4.6) });
  check(volume(r.outputPath, 0.5, 4.5) > -20, 'sound untouched before the mic was left out', volume(r.outputPath, 0.5, 4.5));
  check(volume(r.outputPath, 5.2, 7.8) <= -90, 'a mic left out yields no audio from that moment to the end', volume(r.outputPath, 5.2, 7.8));
}

main()
  .catch((error: Error) => { fail++; process.stdout.write(`  FAIL ${error.message}\n`); })
  .finally(() => {
    fs.rmSync(work, { recursive: true, force: true });
    process.stdout.write(`take-blank: ${pass} passed, ${fail} failed\n`);
    process.exit(fail ? 1 : 0);
  });
