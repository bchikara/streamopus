// Standalone check for edits that play from several takes or files (EditDoc.sources).
//
//   run (from backend/):  npx tsx src/services/export/__checks__/export-sources.check.ts
//
// Asserts the document rules (only sources the server vouched for are kept,
// each on its own slot of the source axis; clips stay inside one source; an
// edit of one take is stored exactly as before) and the export plan (each cut
// shows and plays the people of its own source, files are read at the
// source's own times, a person in two sources is two voices, separate tracks
// line up), and that the sound of a person is silent where another source plays.

import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { EditSource } from '../../editSource';
import { sanitizeEditDoc, SOURCE_STRIDE, type EditDoc } from '../../../utils/editSchema';
import { docHashOf } from '../../../utils/docHash';
import { chunkArgs, planChunks } from '../planChunks';
import { sliceCuts } from '../planAudio';
import { allows4k, cutsOfSource, FPS, frameCuts, planSolo, planSources, planTimeline, SAMPLE_RATE } from '../planTimeline';
import { slicePerson } from '../renderAudio';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}
const id = (n: number) => n.toString(16).padStart(24, '0');
const [MAIN, OTHER, THIRD, HOST, GUEST] = [id(1), id(2), id(3), id(10), id(11)];
const S = SOURCE_STRIDE;
const known = new Map([[OTHER, 20], [THIRD, 8.5]]);
function doc(input: unknown, take = 60): EditDoc {
  const r = sanitizeEditDoc(input, take, known, MAIN);
  if (!r.ok) throw new Error(r.message);
  return r.doc;
}

// The document.
const plain = doc({ clips: [{ id: 'a', start: 0, end: 30 }], layouts: [{ id: 'g', at: 0, kind: 'grid' }] });
const before = sanitizeEditDoc({ clips: [{ id: 'a', start: 0, end: 30 }], layouts: [{ id: 'g', at: 0, kind: 'grid' }] }, 60);
check(!('sources' in plain), 'an edit of one take has no sources key (stored and hashed as before)');
check(before.ok && docHashOf(plain) === docHashOf(before.doc), 'same hash with or without the source rules');
const two = doc({
  sources: [{ id: OTHER, at: S, dur: 999 }, { id: 'not-an-id', at: 2 * S }, { id: id(99), at: 3 * S }, { id: MAIN, at: 4 * S }, { id: THIRD, at: S }],
  clips: [{ start: 5, end: 10 }, { start: S + 2, end: S + 50 }, { start: 3 * S, end: 3 * S + 4 }, { start: 30, end: 40 }, { start: 70, end: 80 }],
});
check(JSON.stringify(two.sources) === JSON.stringify([{ id: OTHER, at: S, dur: 20 }]), 'only a known source is kept, its length set by the server; unknown ids, the take itself and a taken slot are dropped', two.sources);
check(JSON.stringify(two.clips.map((c) => [c.start, c.end])) === JSON.stringify([[5, 10], [S + 2, S + 20], [30, 40]]), 'clips stay inside one source (held to its end); clips of a dropped source or outside every source go', two.clips);
check(doc({ sources: [{ id: OTHER, at: S + 0.5 }], clips: [{ start: 0, end: 5 }] }).sources === undefined, 'a source off its slot is dropped');
const overlays = doc({ sources: [{ id: OTHER, at: S }], clips: [{ start: S, end: S + 10 }], overlays: [{ start: S + 1, end: S + 5, layer: { id: 'l', type: 'text', name: 'Title', visible: true, x: 0, y: 0, w: 50, h: 10, props: { text: 'Hi' } } }], layouts: [{ at: 0, kind: 'grid' }, { at: S, kind: 'solo' }] });
check(overlays.overlays.length === 1 && overlays.overlays[0].start === S + 1 && overlays.layouts[1].at === S, 'overlays and layout changes may sit on an added source', [overlays.overlays.map((o) => o.start), overlays.layouts]);
check(!sanitizeEditDoc({ sources: [{ id: OTHER, at: S }], clips: [{ start: S, end: S + 5 }] }, 60).ok, 'without the server vouching for it, a source and its clips are refused');

// The plan.
const media = (trackId: string, extra: Record<string, unknown> = {}) => ({ trackId, url: '', format: 'video/mp4', duration: 60, ...extra });
const main: Pick<EditSource, 'people' | 'recordingId' | 'title'> = { recordingId: MAIN, title: 'Take 1', people: [{ id: HOST, name: 'Ann', video: media('main-v'), audio: media('main-a') }, { id: GUEST, name: 'Bo', video: media('guest-v', { hasAudio: true }) }] };
const other = { recordingId: OTHER, title: 'Phone clip', at: S, people: [{ id: HOST, name: 'Ann', video: media('other-v', { width: 2160, height: 3840, hasAudio: true }) }] };
const sources = planSources(main, [other]);
const mixed = doc({ sources: [{ id: OTHER, at: S }], clips: [{ start: 0, end: 4 }, { start: S + 10, end: S + 12 }, { start: 4, end: 6 }, { start: 20, end: 21 }] });
const cuts = frameCuts(mixed, sources);
check(JSON.stringify(cuts.map((c) => [c.startFrame, c.frames, c.source, c.offset])) === JSON.stringify([[0, 120, MAIN, 0], [120, 60, OTHER, S], [180, 60, MAIN, 0], [240, 30, MAIN, 0]]), 'each cut knows its source; clips of two sources never join into one run', cuts);
const plan = planTimeline(mixed, sources, '720p');
check(plan.totalFrames === 9 * FPS, 'length is every clip added up', plan.totalFrames);
const tilesAt = (frame: number) => plan.segments.find((s) => frame >= s.startFrame && frame < s.startFrame + s.frames)?.tiles.map((t) => t.trackId) ?? [];
check(JSON.stringify([tilesAt(10), tilesAt(130), tilesAt(200)]) === JSON.stringify([['main-v', 'guest-v'], ['other-v'], ['main-v', 'guest-v']]), 'each stretch shows the people of its own source', [tilesAt(10), tilesAt(130), tilesAt(200)]);
check(plan.segments.find((s) => s.startFrame === 120)?.tiles[0].w === 1280, 'a lone picture of an added source fills the canvas');
check(JSON.stringify(plan.voices.map((v) => [v.source, v.personId, v.trackId])) === JSON.stringify([[MAIN, HOST, 'main-a'], [MAIN, GUEST, 'guest-v'], [OTHER, HOST, 'other-v']]), 'a person in two sources is heard from each source’s own file', plan.voices);
const otherSlices = sliceCuts(cutsOfSource(plan.cuts, OTHER));
check(otherSlices.length === 1 && otherSlices[0].srcSample === 10 * SAMPLE_RATE && otherSlices[0].destSample === 4 * SAMPLE_RATE, 'an added source’s sound is read at its own time and placed where it plays', otherSlices);
const chunk = planChunks(plan.segments)[0];
const args = chunkArgs(chunk, plan.canvas, (t) => `/in/${t}.mp4`, '/tmp/o.mp4');
const seeks = args.flatMap((a, i) => (a === '-ss' ? [Number(args[i + 1])] : []));
check(seeks.some((s) => Math.abs(s - (10 - 15 / FPS)) < 0.001) && seeks.every((s) => s < 100), 'pictures of an added source are read at its own time (never at its place on the source axis)', seeks);
check(allows4k(sources) && !allows4k(planSources(main)), '4K is offered when any source is sharp enough');
const solo = planSolo(mixed, 'other-v', { width: 1080, height: 1920 }, HOST, sources, OTHER);
check(solo.totalFrames === plan.totalFrames && solo.segments.filter((s) => s.tiles.length).length === 1 && solo.segments[1].tiles.length === 1, 'a separate track of an added source is as long as the edit, its picture only where it plays', solo.segments.map((s) => s.tiles.length));
const merged = planTimeline(doc({ sources: [{ id: OTHER, at: S }], clips: [{ start: 0, end: 2 }, { start: S + 2, end: S + 4 }] }), planSources({ ...main, people: [main.people[0]] }, [{ ...other }]));
check(merged.segments.length === 2, 'two sources never merge into one picture segment, even with the same person and layout');

// Sound: a person's file from one source is silent where the other source plays, with a short fade at each side.
async function soundCheck(): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'export-sources-'));
  try {
    const wav = path.join(dir, 'tone.wav');
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=${SAMPLE_RATE}:duration=10`, '-c:a', 'pcm_s16le', wav]);
    const total = 9 * SAMPLE_RATE;
    const out = path.join(dir, 'main.pcm');
    await slicePerson(wav, 1, sliceCuts(cutsOfSource(plan.cuts, MAIN)), total, out, { signal: new AbortController().signal, workDir: dir });
    const b = fs.readFileSync(out);
    const pcm = new Int16Array(b.buffer, b.byteOffset, Math.floor(b.length / 2));
    const peak = (from: number, to: number) => { let m = 0; for (let i = Math.round(from * SAMPLE_RATE); i < Math.round(to * SAMPLE_RATE); i++) m = Math.max(m, Math.abs(pcm[i])); return m; };
    check(pcm.length === total, 'the file is as long as the edit', pcm.length);
    check(peak(4.01, 5.99) === 0, 'silent where the added source plays', peak(4.01, 5.99));
    check(peak(1, 3.9) > 3000 && peak(6.1, 8.9) > 3000, 'sound before and after it', [peak(1, 3.9), peak(6.1, 8.9)]);
    check(Math.abs(pcm[4 * SAMPLE_RATE - 1]) < 400 && Math.abs(pcm[6 * SAMPLE_RATE]) < 400, 'it fades out into and in from the other source instead of stepping', [pcm[4 * SAMPLE_RATE - 1], pcm[6 * SAMPLE_RATE]]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

soundCheck().then(() => {
  process.stdout.write(`export-sources: ${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
}).catch((e: unknown) => { process.stdout.write(`export-sources: crashed: ${(e as Error).message}\n`); process.exit(1); });
