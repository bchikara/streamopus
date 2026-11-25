// Repeats, gaps and J/L cuts in the stored edit and the export plan.
//
//   run (from backend/):  npx tsx src/services/export/__checks__/export-copy-gap-jl.check.ts
//
// Asserts: the schema keeps a repeat on a clip and a gap on a hold clip (a gap may hold longer than a
// freeze frame), and drops either where it does not belong; a sound kept with a moment follows the clip
// that keeps it, never a repeat (utils/editSounds.ts, the editor's own rule); a repeat plays its stretch
// again in the plan; a gap is a silent still stretch of the plan with nothing drawn (also on a person's own
// file) and empty space in an NLE timeline; a J-cut's rows (as frontend lib/edit/jlCut.ts makes them) are
// sliced and placed on the right samples.

import { sanitizeEditDoc, type EditDoc } from '../../../utils/editSchema';
import { anchoredAt } from '../../../utils/editSounds';
import { detachedLayers } from '../planClipAudio';
import { sliceCuts } from '../planAudio';
import { frameCuts, planSolo, planTimeline, SAMPLE_RATE, type PlanSource } from '../planTimeline';
import { buildTimeline } from '../timelineModel';
import type { EditSource } from '../../editSource';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) { pass++; process.stdout.write(`ok   ${name}\n`); } else { fail++; process.stdout.write(`FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}
function doc(input: unknown, duration = 600): EditDoc {
  const r = sanitizeEditDoc(input, duration);
  if (!r.ok) throw new Error(r.message);
  return r.doc;
}
const media = (trackId: string) => ({ trackId, url: '', format: 'video/mp4', duration: 600 });
const people: EditSource['people'] = [{ id: 'aaaaaaaaaaaaaaaaaaaaaaaa', name: 'Ann', video: media('va'), audio: media('aa') }];
const sources: PlanSource[] = [{ key: 'main', at: 0, title: 'Take', people }];

// The schema.
const stored = doc({ clips: [
  { id: 'a', start: 0, end: 10 }, { id: 'r', start: 0, end: 10, repeat: true }, { id: 'g', start: 5, end: 5, hold: 120, gap: true },
  { id: 'f', start: 5, end: 5, hold: 120 }, { id: 'x', start: 20, end: 30, repeat: 'yes' }, { id: 'y', start: 30, end: 40, gap: true },
] });
const by = (id: string) => stored.clips.find((c) => c.id === id);
check(by('r')?.repeat === true, 'a repeat is kept');
check(by('g')?.gap === true && by('g')?.hold === 120, 'a gap is kept, and may hold longer than a freeze frame (120 s)');
check(by('f')?.hold === 60 && by('f')?.gap === undefined, 'a freeze frame is still held to 60 s');
check(by('x')?.repeat === undefined && by('y')?.gap === undefined && by('y')?.hold === undefined, 'a repeat that is not true, and a gap on a playing clip, are dropped');
check(!('repeat' in (by('a') ?? {})) && !('gap' in (by('a') ?? {})), 'a plain clip is stored as before (no new keys)');

// Sounds kept with a moment follow the original.
const pasted = [{ id: 'a', start: 0, end: 10 }, { id: 'r', start: 0, end: 10, repeat: true }, { id: 'b', start: 20, end: 30 }];
check(anchoredAt(pasted, 5) === 5, 'a moment of the take is placed at its original, not at its repeat');
check(anchoredAt(pasted, 25) === 25, 'a later moment moves by the repeat\'s length (5 s into b at 25)');
const sounded = doc({ clips: pasted, sounds: [{ id: 's', src: 'https://x.test/a.mp3', name: 's', at: 0, start: 0, end: 1, volume: 1, anchor: 25 }] });
check(sounded.sounds[0].at === 25, 'the server places a kept sound the same way');

// A repeat in the plan.
const rep = doc({ clips: pasted });
const rc = frameCuts(rep, sources);
check(rc.length === 3 && rc[1].srcStart === 0 && rc[1].startFrame === 300 && rc[1].frames === 300, 'a repeat plays its stretch again, from 10 s', rc.map((c) => [c.startFrame, c.frames, c.srcStart]));

// A gap in the plan.
const gapped = doc({ clips: [{ id: 'a', start: 0, end: 10 }, { id: 'g', start: 10, end: 10, hold: 2.5, gap: true }, { id: 'b', start: 20, end: 30 }] });
const plan = planTimeline(gapped, sources);
const gapCut = plan.cuts[1];
check(gapCut.gap === true && gapCut.still === true && gapCut.startFrame === 300 && gapCut.frames === 75, 'a gap is a still cut of 2.5 s at 10 s', gapCut);
check(plan.totalFrames === 675, 'the edit keeps the gap\'s length (22.5 s)');
const seg = plan.segments.find((s) => s.startFrame === 300);
check(seg !== undefined && seg.tiles.length === 0 && seg.frames === 75, 'nothing is drawn in a gap', seg);
check(plan.segments.find((s) => s.startFrame === 375)?.tiles.length === 1, 'the clip after the gap is drawn from 12.5 s');
const heard = sliceCuts(plan.cuts);
check(!heard.some((c) => c.destSample >= 10 * SAMPLE_RATE && c.destSample < 12.5 * SAMPLE_RATE), 'nothing is heard in a gap', heard.map((c) => c.destSample / SAMPLE_RATE));
const solo = planSolo(gapped, 'va', { width: 1280, height: 720 }, people[0].id, sources);
check(solo.segments.find((s) => s.startFrame === 300)?.tiles.length === 0, 'a person\'s own file is black in a gap');
const nle = buildTimeline({ doc: gapped, sources, rate: { timebase: 30, ntsc: false }, name: 'Edit' });
const cam = nle.video.find((l) => l.id.endsWith(':camera'));
check(cam !== undefined && cam.clips.length === 2 && cam.clips[1].start === 375, 'an NLE timeline leaves the gap empty', cam?.clips.map((c) => c.start));

// A J-cut: b's row starts 0.5 s early (take 39.5 at 9.5), a's row ends 0.5 s early.
const jcut = doc({
  clips: [{ id: 'a', start: 10, end: 20, audio: { detached: true } }, { id: 'b', start: 40, end: 50, audio: { detached: true } }],
  sounds: [
    { id: 'ra', src: 'take', name: 'a', at: 0, start: 10, end: 19.5, volume: 1, anchor: 10, clip: 'a' },
    { id: 'rb', src: 'take', name: 'b', at: 9.5, start: 39.5, end: 50, volume: 1, anchor: 19.5, clip: 'b' },
  ],
});
check(jcut.sounds.find((s) => s.id === 'rb')?.at === 9.5, 'the server keeps the J-cut row where it starts (anchored inside clip a)');
const layers = detachedLayers(jcut, sources, 20 * SAMPLE_RATE);
const cuts = layers.flatMap((l) => l.cuts);
const rb = cuts.find((c) => c.destSample === 9.5 * SAMPLE_RATE);
check(rb !== undefined && rb.srcSample === 39.5 * SAMPLE_RATE && rb.samples === 10.5 * SAMPLE_RATE, 'the next clip\'s sound is read from 39.5 s and heard from 9.5 s', cuts);
check(cuts.some((c) => c.destSample === 0 && c.samples === 9.5 * SAMPLE_RATE), 'the first clip\'s sound stops at 9.5 s');
check(layers.length === 1, 'the two rows do not overlap, so one layer holds both');


process.stdout.write(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
