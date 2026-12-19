// Standalone check for the tags an added file gets by itself (services/media/importTags.ts, probe.ts createdAtOf),
// on real files made with ffmpeg.
//
//   run (from backend/):  npx tsx src/services/media/__checks__/import-tags.check.ts
//
// Asserts: a portrait phone-style MP4 with creation_time is tagged with that date, video, its length, 1080x1920
// as shown, 1080p, portrait; a WAV with no date is audio with no date and no resolution; a QuickTime
// creationdate (with its time zone) wins over creation_time; MP4's zero date (1904) and 1970 are dropped.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createdAtOf, probeMedia } from '../probe';
import { importTagsOf } from '../importTags';

let failed = 0;
let passed = 0;
const t = (name: string, ok: boolean, extra?: unknown): void => {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${extra !== undefined ? `  ${JSON.stringify(extra)}` : ''}\n`);
};

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'import-tags-'));
const ff = (args: string[]) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args], { stdio: 'pipe' });

async function main(): Promise<void> {
  const video = path.join(dir, 'phone.mp4');
  ff(['-f', 'lavfi', '-i', 'testsrc2=size=1080x1920:rate=30:duration=2.5', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2.5',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', '-metadata', 'creation_time=2024-05-06T07:08:09.000000Z', video]);
  const v = await probeMedia(video);
  t('video probes', v.ok);
  if (v.ok) {
    const tags = importTagsOf(v.probe, 'phone');
    t('file date from creation_time', tags.fileDate === '2024-05-06T07:08:09.000Z', tags);
    t('type video', tags.type === 'video');
    t('duration about 2.5 s', Math.abs(tags.duration - 2.5) <= 0.1, tags.duration);
    t('resolution as shown', tags.resolution === '1080x1920', tags.resolution);
    t('1080p by the short side', tags.quality === '1080p', tags.quality);
    t('portrait', tags.orientation === 'portrait');
    t('origin kept', tags.origin === 'phone');
  }

  const audio = path.join(dir, 'voice.wav');
  ff(['-f', 'lavfi', '-i', 'sine=frequency=220:duration=1.2', '-fflags', '+bitexact', '-map_metadata', '-1', audio]);
  const a = await probeMedia(audio);
  t('audio probes', a.ok);
  if (a.ok) {
    const tags = importTagsOf(a.probe, 'link');
    t('audio has no date', tags.fileDate === undefined, tags);
    t('type audio', tags.type === 'audio');
    t('audio duration 1.2', Math.abs(tags.duration - 1.2) <= 0.05, tags.duration);
    t('audio has no resolution', tags.resolution === undefined && tags.quality === undefined);
  }

  const wide = path.join(dir, 'wide.mov');
  ff(['-f', 'lavfi', '-i', 'testsrc2=size=3840x2160:rate=24:duration=0.5', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', wide]);
  const w = await probeMedia(wide);
  if (w.ok) {
    const tags = importTagsOf(w.probe, 'upload');
    t('4K landscape', tags.quality === '4K' && tags.orientation === 'landscape' && tags.resolution === '3840x2160', tags);
  } else t('4K probes', false);

  t('quicktime creationdate wins, time zone applied', createdAtOf({ format: { tags: { 'com.apple.quicktime.creationdate': '2025-01-02T10:00:00+0530', creation_time: '2025-01-02T06:00:00.000000Z' } } }) === '2025-01-02T04:30:00.000Z');
  t('stream creation_time used when the container has none', createdAtOf({ streams: [{ tags: { creation_time: '2023-03-04T05:06:07Z' } }] }) === '2023-03-04T05:06:07.000Z');
  t('MP4 zero date dropped', createdAtOf({ format: { tags: { creation_time: '1904-01-01T00:00:00.000000Z' } } }) === undefined);
  t('1970 dropped', createdAtOf({ format: { tags: { creation_time: '1970-01-01T00:00:00Z' } } }) === undefined);
  t('garbage dropped', createdAtOf({ format: { tags: { creation_time: 'yesterday' } } }) === undefined);
  t('far future dropped', createdAtOf({ format: { tags: { creation_time: '2999-01-01T00:00:00Z' } } }) === undefined);
}

main()
  .catch((e: Error) => { failed++; process.stdout.write(`FAIL ${e.message}\n`); })
  .finally(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    process.stdout.write(`${passed} passed, ${failed} failed\n`);
    process.exit(failed ? 1 : 0);
  });
