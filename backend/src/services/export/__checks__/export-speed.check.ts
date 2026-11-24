// Standalone check for speed, reverse and freeze frames in the export planner (pure, no ffmpeg).
//
//   run (from backend/):  npx tsx src/services/export/__checks__/export-speed.check.ts
//
// Asserts: each retimed clip is a cut of its own on the frame grid with its timing, and the frame counts
// add up to the edit's length; a speed change at a split is not merged with the clip before it; layout
// changes and punch-ins inside a 2x or reversed clip land on the frame that reaches them; reversed
// pieces are cut to two seconds; a transition next to a retimed clip holds that side's edge frame; the
// sound plan leaves reversed and frozen parts silent and reads a 2x part's source length; overlays are
// found on the right frames of retimed parts (the same frames piecesOf gives in edited time); and the
// ffmpeg graph of each kind holds the steps that make it (frame selection, reverse, a repeated frame).

import { sanitizeEditDoc, type EditDoc } from '../../../utils/editSchema';
import { chunkArgs, planChunks } from '../planChunks';
import { sliceCuts } from '../planAudio';
import { frameRuns, piecesOf } from '../planOverlays';
import { frameCuts, FPS, planTimeline, SAMPLES_PER_FRAME } from '../planTimeline';
import { srcAtFrame } from '../timing';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}
const A = '0'.repeat(23) + '1';
const B = '0'.repeat(23) + '2';
const media = (trackId: string) => ({ trackId, url: '', format: 'video/mp4', duration: 600, width: 1280, height: 720 });
const source = { people: [{ id: A, name: 'Ann', video: media('va'), audio: media('aa') }, { id: B, name: 'Bo', video: media('vb') }] };
function doc(input: Record<string, unknown>): EditDoc {
  const r = sanitizeEditDoc({ layouts: [{ id: 'l0', at: 0, kind: 'grid' }], ...input }, 600);
  if (!r.ok) throw new Error(r.message);
  return r.doc;
}

const d = doc({ clips: [
  { id: 'a', start: 0, end: 10 },
  { id: 'b', start: 10, end: 20, speed: 2 },
  { id: 'c', start: 30, end: 36, reverse: true },
  { id: 'f', start: 33, end: 33, hold: 3 },
  { id: 'e', start: 40, end: 41, speed: 0.25 },
] });
const cuts = frameCuts(d);
check(cuts.length === 5, 'a speed change at a split is a cut of its own', cuts.length);
check(JSON.stringify(cuts.map((c) => [c.startFrame, c.frames])) === JSON.stringify([[0, 300], [300, 150], [450, 180], [630, 90], [720, 120]]), 'each part has its edited length on the frame grid (10 s, 5 s at 2x, 6 s reversed, 3 s held, 4 s at 0.25x)', cuts.map((c) => [c.startFrame, c.frames]));
check(cuts[1].speed === 2 && cuts[2].reverse === true && cuts[2].srcStart === 36 && cuts[3].still === true && cuts[3].srcStart === 33 && cuts[4].speed === 0.25, 'cuts carry their timing; a reversed cut starts on its end', cuts.slice(1));
check(cuts[0].speed === undefined && cuts[0].reverse === undefined && cuts[0].still === undefined, 'a plain cut carries no timing keys');
check(srcAtFrame(cuts[1], 30) === 12 && srcAtFrame(cuts[2], 30) === 35 && srcAtFrame(cuts[3], 50) === 33, 'frame k shows srcStart moved by the rate (2x forwards, 1x backwards, held)');

// Layout changes inside retimed clips.
const lay = doc({ clips: [{ id: 'b', start: 10, end: 20, speed: 2 }, { id: 'c', start: 30, end: 36, reverse: true }], layouts: [{ id: 'l0', at: 0, kind: 'grid' }, { id: 'l1', at: 14, kind: 'solo', focus: A }, { id: 'l2', at: 32, kind: 'grid' }] });
const plan = planTimeline(lay, source, '720p');
const starts = plan.segments.map((s) => [s.startFrame, s.frames, s.srcStart]);
check(JSON.stringify(starts) === JSON.stringify([[0, 60, 10], [60, 90, 14], [150, 120, 36], [270, 60, 32]]), 'a layout change at 14 s lands 2 s into the 2x clip; one at 32 s lands 4 s into the reversed clip', starts);
check(plan.totalFrames === 330, 'the plan is as long as the edit', plan.totalFrames);

// Reversed pieces are short.
const long = doc({ clips: [{ id: 'r', start: 0, end: 10, reverse: true }] });
const chunks = planChunks(planTimeline(long, source, '720p').segments);
const pieces = chunks.flatMap((c) => c.pieces);
check(pieces.length === 5 && pieces.every((p) => p.frames === 60 && p.reverse), 'a 10 s reversed clip is drawn in two-second reversed pieces', pieces.map((p) => p.frames));
check(pieces.every((p, i) => Math.abs(p.srcStart - (10 - 2 * i)) < 1e-9), 'each piece starts where the one before it ended (going backwards)', pieces.map((p) => p.srcStart));
const graph = (input: Record<string, unknown>) => {
  const c = planChunks(planTimeline(doc(input), source, '720p').segments)[0];
  return chunkArgs(c, { w: 1280, h: 720 }, () => 'in.mp4', 'out.mp4').join(' ');
};
const rev = graph({ clips: [{ id: 'r', start: 5, end: 7, reverse: true }] });
check(rev.includes(',reverse') && rev.includes('-ss 4.533333') && !rev.includes('select='), 'a reversed piece is read forwards from its lowest frame (with preroll) and turned round', rev.match(/-ss \S+/g));
const fast = graph({ clips: [{ id: 'b', start: 5, end: 7, speed: 2 }] });
check(fast.includes("select='lt(ceil(n/2.000000-1e-6),ceil((n+1)/2.000000-1e-6))'") && fast.includes('end_frame=30,'), 'a 2x piece keeps every second frame and is cut to its 30 frames', fast.slice(fast.indexOf('[0:v:0]'), fast.indexOf('[0:v:0]') + 220));
const held = graph({ clips: [{ id: 'f', start: 5, end: 5, hold: 2 }] });
check(held.includes('tpad=stop=59:stop_mode=clone') && held.includes(`end_frame=${15 + 1}`), 'a freeze frame reads one frame and repeats it for 60 frames', held.slice(held.indexOf('[0:v:0]'), held.indexOf('[0:v:0]') + 160));
const plain = graph({ clips: [{ id: 'p', start: 5, end: 7 }] });
check(!plain.includes('select=') && !plain.includes('reverse') && !plain.includes('tpad'), 'a plain piece is drawn as before');

// Transitions next to retimed clips.
const tr = planTimeline(doc({ clips: [{ id: 'a', start: 0, end: 10 }, { id: 'b', start: 20, end: 30, speed: 2 }, { id: 'c', start: 40, end: 50, reverse: true }], transitions: [{ clip: 'b', kind: 'dissolve', dur: 1 }, { clip: 'c', kind: 'dissolve', dur: 1 }] }), source, '720p');
const pieceT = tr.segments.filter((s) => s.transition).map((s) => s.transition);
check(pieceT.length === 2, 'both transitions are drawn', pieceT.length);
const [t1, t2] = pieceT;
check(t1 !== undefined && t1.a.holdAfter === 0 && t1.b.speed === 2 && t1.b.holdBefore === 15 && Math.abs(t1.b.srcStart - 19) < 1e-9, 'into a 2x clip: the plain side plays on into cut footage, the 2x side holds its first frame', t1);
check(t2 !== undefined && t2.a.speed === 2 && t2.a.holdAfter === 15 && t2.b.reverse === true && t2.b.holdBefore === 15 && Math.abs(t2.b.srcStart - 50.5) < 1e-9, 'from a 2x clip into a reversed one: each side holds its edge frame', t2);

// Sound.
const slices = sliceCuts(cuts);
check(slices.length === 3 && slices[1].speed === 2 && slices[1].srcSamples === 150 * SAMPLES_PER_FRAME * 2 && slices[1].samples === 150 * SAMPLES_PER_FRAME && slices[2].speed === 0.25, 'reversed and frozen parts are silent; a 2x part reads twice its length of sound', slices);

// Overlays on retimed parts. A frame shows the moment at its own time and a span ends before its end moment (the
// preview's overlaysAt), so going backwards the frames are one later than the span's edited edges rounded.
// The reversed clip plays from 15 to 21 s of the edit.
const late = (p: { from: number; to: number }) => (p.from >= 15 - 1e-9 && p.to <= 21 + 1e-9 ? 1 : 0);
for (const [a, b] of [[12, 14], [31, 32], [32, 34], [40.5, 40.75]]) {
  const runs = frameRuns(cuts, a, b).map((r) => [r.from, r.to]);
  const edited = piecesOf(d, a, b).map((p) => [Math.round(p.from * FPS) + late(p), Math.round(p.to * FPS) + late(p)]);
  check(JSON.stringify(runs) === JSON.stringify(edited), `an overlay on ${a}-${b} s is drawn on the frames where the edit shows it`, { runs, edited });
}
const onFreeze = frameRuns(cuts, 32.5, 33.5).map((r) => [r.from, r.to]);
check(JSON.stringify(onFreeze) === JSON.stringify([[526, 556], [630, 720]]), 'an overlay over the frozen moment stays on screen while it holds', onFreeze);

process.stdout.write(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
