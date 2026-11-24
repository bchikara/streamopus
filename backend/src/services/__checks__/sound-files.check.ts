/**
 * Uploaded sounds are judged by their content (services/soundFiles.ts):
 * every accepted container is recognised from generated files, and a video,
 * an image, text or a truncated file is refused whatever it is called.
 * Needs ffmpeg and ffprobe.
 * Run: npx tsx src/services/__checks__/sound-files.check.ts
 */
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { checkSound, sniffAudio, sniffRecorded } from '../soundFiles';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; process.stdout.write(`ok   ${name}\n`); return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sound-check-'));
const ff = (args: string[]) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args]);
const tone = ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=2:sample_rate=48000'];

async function main(): Promise<void> {
  const files: Record<string, string> = {
    mp3: path.join(dir, 'a.mp3'), wav: path.join(dir, 'a.wav'), m4a: path.join(dir, 'a.m4a'), ogg: path.join(dir, 'a.ogg'), aac: path.join(dir, 'a.aac'),
  };
  ff([...tone, '-c:a', 'libmp3lame', '-b:a', '128k', files.mp3]);
  ff([...tone, '-c:a', 'pcm_s16le', files.wav]);
  ff([...tone, '-c:a', 'aac', '-b:a', '128k', files.m4a]);
  ff([...tone, '-c:a', 'libopus', files.ogg]);
  ff([...tone, '-c:a', 'aac', '-f', 'adts', files.aac]);
  for (const [want, file] of Object.entries(files)) {
    const buf = fs.readFileSync(file);
    check(sniffAudio(buf.subarray(0, 64)) === want, `${want} is recognised from its first bytes`, sniffAudio(buf.subarray(0, 64)));
    const r = await checkSound(buf);
    check(r.ok && r.format === want && Math.abs(r.duration - 2) < 0.1 && r.peaks.length >= 38 && r.peaks.length <= 42, `${want} is accepted with its length and waveform`, r.ok ? { d: r.duration, p: r.peaks.length } : r);
    if (r.ok) check(Math.abs(Math.max(...r.peaks) - 32) <= 9, `${want} waveform shows the tone's level (1/8 of full scale is 32)`, Math.max(...r.peaks));
  }

  const video = path.join(dir, 'v.mp4');
  ff(['-f', 'lavfi', '-i', 'color=c=red:s=160x120:r=10:d=2', ...tone, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', video]);
  const asVideo = await checkSound(fs.readFileSync(video));
  check(!asVideo.ok, 'an MP4 video (renamed .mp3 or not) is refused', asVideo);
  const webm = path.join(dir, 'v.webm');
  ff(['-f', 'lavfi', '-i', 'color=c=red:s=160x120:r=10:d=1', '-c:v', 'libvpx', webm]);
  check(!(await checkSound(fs.readFileSync(webm))).ok, 'a WebM video is refused');
  // Voiceover takes recorded in the editor: MediaRecorder WebM/Opus (Chrome, Firefox) and fragmented MP4 (Safari).
  const take = path.join(dir, 'take.webm');
  ff([...tone, '-c:a', 'libopus', '-b:a', '128k', '-f', 'webm', take]);
  const takeBuf = fs.readFileSync(take);
  check(sniffAudio(takeBuf.subarray(0, 64)) === null && sniffRecorded(takeBuf.subarray(0, 64)) === 'webm', 'a recorded WebM take is recognised as a take, not a sound file');
  const fromWebm = await checkSound(takeBuf);
  check(fromWebm.ok && fromWebm.format === 'm4a' && Boolean(fromWebm.buffer) && Math.abs(fromWebm.duration - 2) < 0.1 && sniffAudio((fromWebm.buffer as Buffer).subarray(0, 64)) === 'm4a', 'a WebM take is converted to an M4A with its length', fromWebm.ok ? { f: fromWebm.format, d: fromWebm.duration } : fromWebm);
  const safari = path.join(dir, 'take.mp4');
  ff([...tone, '-c:a', 'aac', '-brand', 'iso5', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', safari]);
  const safariBuf = fs.readFileSync(safari);
  const fromMp4 = await checkSound(safariBuf);
  check(sniffRecorded(safariBuf.subarray(0, 64)) === 'mp4' && fromMp4.ok && fromMp4.format === 'm4a' && Math.abs(fromMp4.duration - 2) < 0.1, 'a fragmented MP4 take (Safari) is converted to an M4A', fromMp4.ok ? fromMp4.duration : fromMp4);
  const png = path.join(dir, 'i.png');
  ff(['-f', 'lavfi', '-i', 'color=c=blue:s=16x16:d=0.1', '-frames:v', '1', png]);
  check(!(await checkSound(fs.readFileSync(png))).ok, 'an image is refused');
  check(!(await checkSound(Buffer.from('ID3 this is only text pretending to be an mp3 file, nothing more here'))).ok, 'text starting with ID3 is refused by the decoder');
  check(!(await checkSound(Buffer.from('<html><body>not a sound</body></html>'))).ok, 'HTML is refused');
  const wav = fs.readFileSync(files.wav);
  check(!(await checkSound(wav.subarray(0, 60))).ok, 'a WAV header with no sound after it is refused');
  const cover = path.join(dir, 'cover.mp3');
  ff(['-i', files.mp3, '-i', png, '-map', '0', '-map', '1', '-c', 'copy', '-id3v2_version', '3', '-disposition:v', 'attached_pic', cover]);
  const withCover = await checkSound(fs.readFileSync(cover));
  check(withCover.ok, 'an MP3 with cover art is still a sound', withCover);
}

main().catch((e: unknown) => { failed++; process.stdout.write(`FAIL threw ${(e as Error).message}\n`); }).finally(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  process.stdout.write(`\n${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
});
