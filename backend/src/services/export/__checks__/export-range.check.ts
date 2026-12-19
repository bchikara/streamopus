// Standalone check for export options: frame rate as a planner parameter, a part of the edit, chapters
// (../planTimeline.ts with fps, ../planRange.ts, ../planChapters.ts, ../exportOptions.ts).
//
//   run (from backend/):  npx tsx src/services/export/__checks__/export-range.check.ts
//
// Asserts: at 24, 25 and 60 fps cuts land on the frame nearest to where the editor shows them (no drift over
// hundreds of cuts) and picture and sound cover the same span; 30 is exactly the plan of before; chunks and
// ffmpeg arguments use the chosen rate; a range keeps frame numbers of the whole edit for the picture and starts
// the sound at 0; a transition cut by the range edge is trimmed; chapters land where their material first plays.

import { sanitizeEditDoc, type EditDoc } from '../../../utils/editSchema';
import type { EditSource } from '../../editSource';
import { sliceCuts } from '../planAudio';
import { chunkArgs, concatList, planChunks } from '../planChunks';
import { FPS, frameCuts, planTimeline, samplesPerFrame } from '../planTimeline';
import { rangeWindow, stillWindow, windowCurve, windowCuts, windowJoins, windowSegments, windowSounds, windowTracks } from '../planRange';
import { ffmetadata, fileChapters } from '../planChapters';
import { exportOptions, matchRate, optionsKey, sourceRate } from '../exportOptions';
import { frameRuns, type OverlayTrack } from '../planOverlays';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}
const id = (n: number) => n.toString(16).padStart(24, '0');
const [A, B] = [id(1), id(2)];
function doc(input: unknown, duration = 7200): EditDoc {
  const r = sanitizeEditDoc(input, duration);
  if (!r.ok) throw new Error(r.message);
  return r.doc;
}
const media = (trackId: string, extra: Record<string, unknown> = {}) => ({ trackId, url: '', format: 'video/mp4', duration: 7200, ...extra });
const two: EditSource['people'] = [
  { id: A, name: 'Ann', video: media('va', { width: 1920, height: 1080 }), audio: media('aa') },
  { id: B, name: 'Bo', video: media('vb', { hasAudio: true }) },
];
const source = { people: two };

// 300 clips of odd lengths: the edit that drifts if anything rounds per clip.
const many = doc({ v: 1, format: 'landscape', clips: Array.from({ length: 300 }, (_, i) => ({ id: `c${i}`, start: i * 20 + 0.013 * (i % 7), end: i * 20 + 7.31 + 0.017 * (i % 5) })) });
const edited = (d: EditDoc, k: number) => d.clips.slice(0, k).reduce((s, c) => s + (c.end - c.start), 0);

// 1. Frame rate as a parameter.
for (const fps of [24, 25, 60]) {
  const cuts = frameCuts(many, source, fps);
  const worst = Math.max(...cuts.map((c, k) => Math.abs(c.startFrame / fps - edited(many, k))));
  check(worst <= 0.5 / fps + 1e-9, `${fps} fps: every cut within half a frame of the editor`, worst);
  const total = cuts.reduce((s, c) => s + c.frames, 0);
  check(total === Math.round(edited(many, many.clips.length) * fps), `${fps} fps: total frames is the edit's length on the grid`, total);
  check(cuts.every((c, k) => k === 0 || c.startFrame === cuts[k - 1].startFrame + cuts[k - 1].frames), `${fps} fps: cuts touch, none overlaps`);
  const slices = sliceCuts(cuts, fps);
  check(slices.every((s, k) => s.samples === cuts[k].frames * samplesPerFrame(fps) && s.destSample === cuts[k].startFrame * samplesPerFrame(fps)), `${fps} fps: sound covers exactly the picture's frames`);
  check(Number.isInteger(samplesPerFrame(fps)), `${fps} fps: a frame is a whole number of samples`);
  const plan = planTimeline(many, source, '1080p', fps);
  check(plan.fps === fps && plan.totalFrames === total && Math.abs(plan.durationSec - total / fps) < 1e-9, `${fps} fps: plan carries its rate and length`);
  check(plan.segments.reduce((s, x) => s + x.frames, 0) === total, `${fps} fps: segments cover every frame`);
  const chunks = planChunks(plan.segments, undefined, undefined, fps);
  check(chunks.every((c) => c.fps === fps && c.frames <= 120 * fps), `${fps} fps: chunks at most two minutes, each says its rate`);
  const args = chunkArgs(chunks[0], plan.canvas, (t) => `/in/${t}.mp4`, '/out.mp4').join(' ');
  check(args.includes(`fps=${fps}:start_time=0`) && args.includes(`-r ${fps}`) && args.includes(`:r=${fps},`) && args.includes(`-g ${fps * 2}`), `${fps} fps: ffmpeg reads, fills and writes at the rate`, args.slice(0, 200));
  check(concatList([{ path: '/a.mp4', frames: fps }], fps).includes('duration 1.000000'), `${fps} fps: join list states seconds at the rate`);
}
const thirty = planTimeline(many, source, '1080p');
check(JSON.stringify(thirty) === JSON.stringify(planTimeline(many, source, '1080p', FPS)) && thirty.fps === undefined, '30 fps: the plan is exactly the one made without a rate');
check(planChunks(thirty.segments).every((c) => c.fps === undefined), '30 fps: chunks are as before (no rate field)');

// Transitions: the same half second is twice the frames at 60.
const withT = doc({ v: 1, format: 'landscape', clips: [{ id: 'a', start: 0, end: 10 }, { id: 'b', start: 20, end: 30 }], transitions: [{ clip: 'b', kind: 'dissolve', dur: 0.5 }] });
const t30 = planTimeline(withT, source, '720p').segments.find((s) => s.transition);
const t60 = planTimeline(withT, source, '720p', 60).segments.find((s) => s.transition);
check(t30?.transition?.halfFrames === 8 && t60?.transition?.halfFrames === 15 && t60.startFrame === 600 - 15, 'transition half frames follow the rate (8 at 30, 15 at 60)', [t30?.transition?.halfFrames, t60?.transition?.halfFrames, t60?.startFrame]);

// Overlays: on screen on the frames of the rate.
const runs = frameRuns(frameCuts(withT, source, 25), 5, 25, 25);
check(JSON.stringify(runs) === JSON.stringify([{ from: 125, to: 375 }]), 'an overlay from 5 s to 25 s (source) shows on frames 125..375 at 25 fps', runs);

// 2. A part of the edit.
check(JSON.stringify(rangeWindow(600, 2, 4.5, 30)) === JSON.stringify({ from: 60, to: 135 }) && rangeWindow(600, 3, 3.01, 30) === null, 'range to frames, nothing for less than a frame');
check(JSON.stringify(stillWindow(600, 12.99, 30)) === JSON.stringify({ from: 389, to: 390 }) && JSON.stringify(stillWindow(600, 99, 30)) === JSON.stringify({ from: 599, to: 600 }), 'still: the frame the playhead is on, last frame past the end');
const plan = planTimeline(withT, source, '720p');
const w = { from: 290, to: 310 };
const segs = windowSegments(plan.segments, w);
check(segs.reduce((s, x) => s + x.frames, 0) === 20 && segs[0].startFrame === 290, 'window segments cover the window, frame numbers of the whole edit', segs.map((s) => [s.startFrame, s.frames]));
const tseg = segs.find((s) => s.transition);
check(tseg?.startFrame === 292 && tseg.frames === 16 && !tseg.transition?.skip, 'a transition starting inside the window is kept whole at its start', tseg && [tseg.startFrame, tseg.frames, tseg.transition?.skip]);
const mid = windowSegments(plan.segments, { from: 296, to: 304 });
check(mid.length === 1 && mid[0].transition?.skip === 4 && mid[0].frames === 8, 'a window inside a transition trims it (skip 4, 8 frames)', mid.map((s) => [s.startFrame, s.frames, s.transition?.skip]));
check(chunkArgs(planChunks(mid)[0], plan.canvas, (t) => t, '/o.mp4').join(' ').includes('trim=start_frame=4:end_frame=12'), 'the trimmed transition is cut by frame in its ffmpeg graph');
const wc = windowCuts(plan.cuts, w);
check(wc.length === 2 && wc[0].startFrame === 0 && wc[0].frames === 10 && Math.abs(wc[0].srcStart - (290 / 30)) < 1e-9 && wc[1].startFrame === 10 && wc[1].srcStart === 20, 'window cuts start at 0 and read from the right place', wc);
check(windowJoins(plan.joins, w).length === 1 && windowJoins(plan.joins, w)[0].at === 10 * 1600 && windowJoins(plan.joins, { from: 296, to: 304 }).length === 0, 'a crossfade inside the window moves with it; one the edge cuts is left out');
const curve = windowCurve([[0, 1], [10, 1], [12, 0]], 11, 13);
check(JSON.stringify(curve) === JSON.stringify([[0, 0.5], [1, 0], [2, 0]]), 'level curve cut to the window, starting at its level there', curve);
check(windowCurve([], 1, 2).length === 0, 'no curve stays no curve');
const snd = windowSounds([{ id: 's', src: 'x', name: 'm', at: 1, start: 0, end: 10, volume: 1, fadeIn: 2 }, { id: 't', src: 'x', name: 'n', at: 20, start: 0, end: 1, volume: 1 }], 2, 6);
check(snd.length === 1 && snd[0].at === 0 && snd[0].start === 1 && snd[0].fadeIn === 1, 'a sound that began before the range plays on from where it was', snd);
const track = { index: 0, overlay: {} as OverlayTrack['overlay'], motion: 'static', runs: [{ from: 100, to: 400 }], pieces: [{ from: 3, to: 13 }], seen: 10 } as OverlayTrack;
const wt = windowTracks([track], { from: 300, to: 330 });
check(JSON.stringify(wt[0].runs) === JSON.stringify([{ from: 0, to: 30 }]) && wt[0].pieces[0].from === -7, 'overlay sound tracks move with the window, clock unchanged', wt[0]);

// 3. Chapters.
const cut = doc({ v: 1, format: 'landscape', clips: [{ id: 'a', start: 0, end: 60 }, { id: 'b', start: 100, end: 200 }, { id: 'c', start: 300, end: 400 }] });
const chapters = [{ startSec: 0, title: 'Intro' }, { startSec: 70, title: 'Gone' }, { startSec: 90, title: 'Moved' }, { startSec: 150, title: 'Kept' }, { startSec: 320, title: 'Late' }];
const fc = fileChapters(cut, chapters, 260, 30);
check(JSON.stringify(fc) === JSON.stringify([
  { start: 0, end: 60, title: 'Intro' }, { start: 60, end: 110, title: 'Moved' }, { start: 110, end: 180, title: 'Kept' }, { start: 180, end: 260, title: 'Late' },
]), 'chapters: kept start maps, cut start moves to where its material resumes, all-cut is left out', fc);
const fw = fileChapters(cut, chapters, 260, 30, { from: 100, to: 200 });
check(JSON.stringify(fw) === JSON.stringify([{ start: 0, end: 10, title: 'Moved' }, { start: 10, end: 80, title: 'Kept' }, { start: 80, end: 100, title: 'Late' }]), 'chapters of a range: the one running at its start begins at 0, the rest counted from its start', fw);
const close = fileChapters(cut, [{ startSec: 5, title: 'A' }, { startSec: 5.5, title: 'B' }, { startSec: 30, title: 'C' }], 260, 30);
check(close[0].start === 0 && close[0].title === 'B' && close.length === 2, 'chapters closer than a second keep the later title; the first starts at 0', close);
// Added sources count, and reordering: the edit plays the added source's 10..40 s first, then the take's 0..30 s.
const S = 100000;
// (Built directly: sanitizing needs the added source's recording to exist.)
const mixed = { clips: [{ id: 'x', start: S + 10, end: S + 40 }, { id: 'y', start: 0, end: 30 }] };
const fm = fileChapters(mixed, [{ startSec: 0, title: 'Take open' }, { startSec: 20, title: 'Take middle' }, { startSec: S + 5, title: 'Guest intro' }, { startSec: S + 50, title: 'Guest end' }], 60, 30);
check(JSON.stringify(fm.map((c) => [c.start, c.title])) === JSON.stringify([[0, 'Guest intro'], [30, 'Take open'], [50, 'Take middle']]), 'chapters of an added source count; order follows the edit; a chapter cut from both ends of its stretch is dropped', fm);
const meta = ffmetadata([{ start: 0, end: 1.5, title: 'A=b;c' }]);
check(meta === ';FFMETADATA1\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=1500\ntitle=A\\=b\\;c\n', 'FFMETADATA with escaped titles', meta);

// 4. Options.
check(matchRate(23.976) === 24 && matchRate(29.97) === 30 && matchRate(25) === 25 && matchRate(59.94) === 60 && matchRate(120) === 60 && matchRate(null) === 30 && matchRate(50) === 50, 'match source picks the nearest export rate');
check(sourceRate([{ people: [{ id: 'x', name: 'x', video: media('v', { fps: 25 }) }, { id: 'y', name: 'y', screen: media('s', { fps: 59.94 }) }] }]) === 59.94, 'the fastest picture sets the source rate');
check(JSON.stringify(exportOptions({ kind: 'video' }, 'video', 100, null)) === '{}' && optionsKey({}) === '::::', 'no options asked: nothing stored (an old export)');
check(exportOptions({ fps: 60 }, 'video', 100, 30) === 'Nothing in this edit was recorded at 50 or 60 frames per second. Choose 30 or match source.', '60 refused without a fast source');
check((exportOptions({ fps: 'source' }, 'video', 100, 25) as { fps?: number }).fps === 25 && (exportOptions({ fps: 60 }, 'video', 100, 59.94) as { fps?: number }).fps === 60, 'match source and 60 with a 60 fps source');
check(exportOptions({ range: { from: 0, to: 100 } }, 'video', 100, null) instanceof Object && !(exportOptions({ range: { from: 0, to: 100 } }, 'video', 100, null) as { range?: unknown }).range, 'the whole edit asked as a range is the whole edit');
check(typeof exportOptions({}, 'gif', 40, null) === 'string' && (exportOptions({ range: { from: 2, to: 14 } }, 'gif', 40, null) as { fps?: number; gifWidth?: number }).fps === 15, 'GIF: 15 s at most, 15 fps and 480 px by default');
check((exportOptions({ at: 999 }, 'still', 10, null) as { at?: number }).at === 9.999 && typeof exportOptions({}, 'still', 10, null) === 'string', 'still: clamped to the edit, needs a time');
check(!(exportOptions({ chapters: true }, 'audio', 10, null, 'wav') as { chapters?: boolean }).chapters && (exportOptions({ chapters: true }, 'audio', 10, null, 'mp3') as { chapters?: boolean }).chapters === true, 'chapters in MP3/M4A/MP4, never WAV');

process.stdout.write(`export-range: ${pass} passed, ${fail} failed\n`);
if (fail > 0) process.exit(1);
