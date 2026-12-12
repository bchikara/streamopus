// Real ffmpeg: a camera stream of a person whose microphone the host left out (utils/recordSelection.ts
// micLeftOut, queues/takeAssemblyQueue.ts micDropped) is stitched with `dropAudio`, so the saved camera
// track holds no sound, whether the segments join by copy or are re-encoded around a hole.
//   run (from backend/):  npx tsx src/services/__checks__/take-stitch-mic-out.check.ts
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { NoSoundToKeepError, removeStitchOutput, stitchTakeSegments } from '../takeStitchService';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) { pass++; return; }
  fail++;
  process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` - ${JSON.stringify(detail)}` : ''}\n`);
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'mic-out-check-'));
const ff = (args: string[]) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args]);
const streams = (file: string): string[] => execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', file]).toString().trim().split(/\s+/).filter(Boolean);

function segment(name: string, seconds: number): string {
  const out = path.join(work, name);
  ff(['-f', 'lavfi', '-i', `testsrc2=size=320x240:rate=30:duration=${seconds}`, '-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=48000:duration=${seconds}`,
    '-c:v', 'libvpx', '-deadline', 'realtime', '-b:v', '300k', '-c:a', 'libopus', '-shortest', out]);
  return out;
}

async function main(): Promise<void> {
  const a = segment('a.webm', 2);
  const b = segment('b.webm', 2);
  check(streams(a).includes('audio'), 'the browser segment carries sound');

  const kept = await stitchTakeSegments([a, b], [0, 2000]);
  check(kept.hasAudio && streams(kept.outputPath).includes('audio'), 'mic not left out: the camera track keeps its sound', streams(kept.outputPath));
  removeStitchOutput(kept.outputPath);

  const copied = await stitchTakeSegments([a, b], [0, 2000], { dropAudio: true });
  check(!copied.hasAudio && JSON.stringify(streams(copied.outputPath)) === '["video"]', 'mic left out (joined by copy): picture only', { mode: copied.mode, streams: streams(copied.outputPath) });
  check(copied.durationSec > 3.5, 'still the whole length', copied.durationSec);
  removeStitchOutput(copied.outputPath);

  const holed = await stitchTakeSegments([a, b], [0, 3500], { dropAudio: true });
  check(holed.mode === 'reencode' && !holed.hasAudio && JSON.stringify(streams(holed.outputPath)) === '["video"]', 'mic left out (re-encoded around a hole): picture only', { mode: holed.mode, streams: streams(holed.outputPath) });
  removeStitchOutput(holed.outputPath);

  // Round 4: nothing is kept when only sound would be left (sound-only segments sent as a camera, or an audio-only take).
  const soundOnly = path.join(work, 'voice.webm');
  ff(['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=2', '-c:a', 'libopus', soundOnly]);
  const nothing = async (opts: { dropVideo?: boolean; dropAudio?: boolean }, files: string[]) => {
    try { const r = await stitchTakeSegments(files, [0, 2000].slice(0, files.length), opts); removeStitchOutput(r.outputPath); return false; } catch (e) { return e instanceof NoSoundToKeepError; }
  };
  check(await nothing({ dropAudio: true }, [soundOnly]), 'mic left out, a sound-only segment under the camera: nothing kept');
  check(await nothing({ dropAudio: true, dropVideo: true }, [a, b]), 'mic left out in an audio-only take: the camera stream keeps nothing');
}

main()
  .catch((error: Error) => { fail++; process.stdout.write(`  FAIL ${error.message}\n`); })
  .finally(() => {
    fs.rmSync(work, { recursive: true, force: true });
    process.stdout.write(`take-stitch-mic-out: ${pass} passed, ${fail} failed\n`);
    process.exit(fail ? 1 : 0);
  });
