// Real ffmpeg check for export codecs (../codecs.ts): a short generated clip rendered through the export's own
// chunk planner and renderers in every codec and quality, each forced into several chunks so the join without
// encoding again is proven per container (H.264 and HEVC in MP4, ProRes and DNxHR in MOV, VP9 in WebM), with the mixed
// sound, chapters and a captions track added; ffprobe then reads codec, tag, container, pixel format, frames and
// sound codec. No Mongo, no R2, no browser. A codec the local ffmpeg cannot make is skipped and said so.
//
//   run (from backend/):  npx tsx src/services/export/__checks__/export-codecs-render.check.ts

import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { sanitizeEditDoc } from '../../../utils/editSchema';
import type { EditSource } from '../../editSource';
import { availableCodecs, containerOf, encoderFor, PROBE_NAME, QUALITIES, subtitleCodecOf, type Codec, type Quality } from '../codecs';
import { sliceCuts } from '../planAudio';
import { planChunks } from '../planChunks';
import { planTimeline, samplesPerFrame } from '../planTimeline';
import { assertVideo, joinVideo, renderChunks } from '../renderVideo';
import { mixAudio, slicePerson } from '../renderAudio';
import { addChapters, addSubtitles } from '../renderExtras';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) { pass++; process.stdout.write(`  ok   ${name}\n`); }
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'export-codecs-check-'));
const ctx = { signal: new AbortController().signal, workDir: work };
const ff = (args: string[]) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args]);
interface Probed { format: { format_name: string }; streams: Array<{ codec_type: string; codec_name: string; codec_tag_string: string; pix_fmt?: string; profile?: string }>; chapters: unknown[] }
const probe = (file: string): Probed => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=format_name:stream=codec_type,codec_name,codec_tag_string,pix_fmt,profile', '-show_chapters', '-of', 'json', file]).toString()) as Probed;

const camera = path.join(work, 'cam.mp4');
ff(['-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=30:duration=3', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=3', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', camera]);

const A = 'a'.repeat(24);
const source: Pick<EditSource, 'people'> = { people: [{ id: A, name: 'Ann', video: { trackId: 'cam', url: '', format: 'video/mp4', duration: 3, width: 320, height: 240, hasAudio: true, fps: 30 } }] };
const sanitized = sanitizeEditDoc({ v: 1, format: 'landscape', clips: [{ id: 'a', start: 0.2, end: 1.2 }, { id: 'b', start: 1.6, end: 2.6 }] }, 3);
if (!sanitized.ok) throw new Error(sanitized.message);
const plan = planTimeline(sanitized.doc, source, '720p', 30);
/** Chunks of 20 frames: the 60-frame edit is made of three chunk files joined. */
const CHUNK = 20;

async function mix(): Promise<string> {
  const pcm = path.join(work, 'voice.pcm');
  await slicePerson(camera, 1, sliceCuts(plan.cuts, 30), plan.totalFrames * samplesPerFrame(30), pcm, ctx);
  const out = path.join(work, 'mix.m4a');
  await mixAudio({ voices: [{ path: pcm, channels: 1, gain: 1 }], sounds: [], totalSamples: plan.totalFrames * samplesPerFrame(30), loudness: 'off', format: 'm4a', outPath: out }, ctx);
  return out;
}

const CONTAINER_NAME: Record<string, string> = { mp4: 'mp4', mov: 'mov', webm: 'webm' };
const SOUND: Record<Codec, string> = { h264: 'aac', hevc: 'aac', prores: 'pcm_s16le', vp9: 'opus', dnxhr: 'pcm_s16le' };
/** DNxHR: ffprobe's profile and pixel format per quality (HQ and SQ 8-bit 4:2:2, HQX 10-bit). */
const DNXHR: Record<Quality, { profile: string; pix: string }> = { small: { profile: 'DNXHR SQ', pix: 'yuv422p' }, standard: { profile: 'DNXHR HQ', pix: 'yuv422p' }, high: { profile: 'DNXHR HQX', pix: 'yuv422p10le' } };
const PRORES_PROFILE: Record<Quality, string> = { small: 'LT', standard: 'Standard', high: 'HQ' };

async function renderOne(codec: Codec, quality: Quality, audio: string): Promise<number> {
  const name = `${codec}_${quality}`;
  const ext = containerOf(codec);
  const encoder = encoderFor(codec, quality);
  const chunks = planChunks(plan.segments, CHUNK, undefined, 30);
  const parts = await renderChunks({ name, chunks, canvas: plan.canvas, concurrency: 2, inputFor: () => camera, encoder }, ctx);
  check(chunks.length === 3 && parts.every((p) => p.path.endsWith(`.${ext}`)), `${name}: three chunk files, each .${ext}`);
  const out = path.join(work, `${name}.${ext}`);
  await joinVideo(parts, audio, out, ctx, undefined, 30, codec);
  const checked = await assertVideo(out, plan.totalFrames, plan.canvas, true, 30);
  check(checked.frames === 60, `${name}: joined file holds every frame, sound as long as the picture`, checked);
  await addChapters(out, [{ start: 0, end: 1, title: 'One' }, { start: 1, end: 2, title: 'Two' }], ext, ctx);
  await addSubtitles(out, '1\n00:00:00,000 --> 00:00:01,000\nHello\n', 'eng', ctx, subtitleCodecOf(codec), ext);
  const p = probe(out);
  const v = p.streams.find((s) => s.codec_type === 'video');
  const a = p.streams.find((s) => s.codec_type === 'audio');
  const sub = p.streams.find((s) => s.codec_type === 'subtitle');
  check(v?.codec_name === PROBE_NAME[codec], `${name}: picture is ${PROBE_NAME[codec]}`, v);
  check(p.format.format_name.split(',').includes(CONTAINER_NAME[ext]), `${name}: container ${ext}`, p.format.format_name);
  check(a?.codec_name === SOUND[codec], `${name}: sound is ${SOUND[codec]}`, a);
  check(sub?.codec_name === subtitleCodecOf(codec) && p.chapters.length === 2, `${name}: captions track and chapters`, { sub, chapters: p.chapters.length });
  if (codec === 'hevc') check(v?.codec_tag_string === 'hvc1', `${name}: tagged hvc1`, v);
  if (codec === 'prores') check(v?.pix_fmt === 'yuv422p10le' && v.profile === PRORES_PROFILE[quality], `${name}: 10-bit 4:2:2, ProRes ${PRORES_PROFILE[quality]}`, v);
  if (codec === 'dnxhr') check(v?.pix_fmt === DNXHR[quality].pix && v.profile === DNXHR[quality].profile && v.codec_tag_string === 'AVdh', `${name}: ${DNXHR[quality].profile}, ${DNXHR[quality].pix}, MOV tag AVdh`, v);
  const after = await assertVideo(out, plan.totalFrames, plan.canvas, true, 30);
  check(after.frames === 60, `${name}: every frame still there after chapters and captions`);
  for (const part of parts) fs.rmSync(part.path, { force: true });
  return fs.statSync(out).size;
}

async function main() {
  const audio = await mix();
  const can = await availableCodecs();
  for (const codec of ['h264', 'hevc', 'prores', 'vp9', 'dnxhr'] as const) {
    if (!can.includes(codec)) { process.stdout.write(`  skip ${codec}: this ffmpeg cannot make it\n`); continue; }
    const sizes: Partial<Record<Quality, number>> = {};
    for (const q of QUALITIES) sizes[q] = await renderOne(codec, q, audio);
    // DNxHR HQ and HQX share a bit rate (HQX spends it on 10 bits), so only SQ is required to be smaller there.
    const ordered = codec === 'dnxhr'
      ? (sizes.small ?? 0) < (sizes.standard ?? 0) && (sizes.standard ?? 0) <= (sizes.high ?? 0) * 1.05
      : (sizes.small ?? 0) < (sizes.standard ?? 0) && (sizes.standard ?? 0) < (sizes.high ?? 0);
    check(ordered, `${codec}: smaller file < standard <= high in size`, sizes);
  }
}

main().catch((error: Error) => { fail++; process.stdout.write(`  FAIL ${error.message}\n`); }).finally(() => {
  fs.rmSync(work, { recursive: true, force: true });
  process.stdout.write(`${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
});
