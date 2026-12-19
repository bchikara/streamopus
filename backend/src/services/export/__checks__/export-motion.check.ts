// Standalone check for entry and exit animations of added sources: how they are stored
// (../../../utils/overlayMotion.ts via editSchema) and how the export plans them (../planOverlays.ts).
//
//   run (from backend/):  npx tsx src/services/export/__checks__/export-motion.check.ts
//
// Asserts: bad values are dropped or clamped, in + out never outlast the overlay, typewriter is
// text-only, old edits come back unchanged; the planner draws animated frames one by one and
// holds the rest (a two-minute logo with a fade is 15 + 1 + 15 stretches, not 3600), an internal
// cut is not an entry, its frame-by-frame decision agrees with the editor's own rule
// (frontend/lib/edit/overlayMotion.ts motionAt) on every frame, and the painted area widens for
// a slide from the edge.

import { sanitizeEditDoc, type EditDoc } from '../../../utils/editSchema';
import { fitMotions, motionTimes, moving, sanitizeMotion, MAX_MOTION_SEC, MIN_MOTION_SEC, type OverlayMotion } from '../../../utils/overlayMotion';
import { clockAt, overlayTracks, paintedRect, planStretches } from '../planOverlays';
import { FPS, frameCuts } from '../planTimeline';

/** The editor's own rule (frontend/lib/edit/overlayMotion.ts), loaded by path so the backend build does not include frontend files. */
type MotionAt = (o: { enter?: OverlayMotion; exit?: OverlayMotion }, clock: number, total: number) => unknown;
const FRONTEND_MOTION = '../../../../../frontend/lib/edit/overlayMotion';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}
function doc(input: unknown, duration = 7200): EditDoc {
  const r = sanitizeEditDoc(input, duration);
  if (!r.ok) throw new Error(r.message);
  return r.doc;
}
const layer = (type: string, props: Record<string, unknown> = {}, at: Record<string, unknown> = {}) => ({ type, x: 10, y: 70, w: 30, h: 15, visible: true, props, ...at });

async function main(): Promise<void> {
const { motionAt } = (await import(FRONTEND_MOTION)) as { motionAt: MotionAt };

// 1. Sanitizing.
check(sanitizeMotion({ kind: 'spin', sec: 1 }, 'text') === undefined && sanitizeMotion('fade', 'text') === undefined && sanitizeMotion({ kind: 'fade' }, 'text') === undefined && sanitizeMotion({ kind: 'fade', sec: Number.NaN }, 'text') === undefined, 'unknown preset, no length or NaN: no animation');
check(sanitizeMotion({ kind: 'fade', sec: 99 }, 'image')?.sec === MAX_MOTION_SEC && sanitizeMotion({ kind: 'fade', sec: -3 }, 'image')?.sec === MIN_MOTION_SEC, 'length clamped to 0.1..5 s');
check(sanitizeMotion({ kind: 'typewriter', sec: 1 }, 'image')?.kind === 'fade' && sanitizeMotion({ kind: 'typewriter', sec: 1 }, 'text')?.kind === 'typewriter', 'typewriter is for text; elsewhere a fade');
check(sanitizeMotion({ kind: 'slide', sec: 1, dir: 'diagonal' }, 'image')?.dir === 'left' && sanitizeMotion({ kind: 'wipe', sec: 1, dir: 'top' }, 'image')?.dir === 'top' && !('dir' in (sanitizeMotion({ kind: 'fade', sec: 1, dir: 'top' }, 'image') ?? {})), 'side kept for slide and wipe only, default left');
check(JSON.stringify(Object.keys(sanitizeMotion({ kind: 'pop', sec: 0.5, evil: '<script>' }, 'image') ?? {})) === '["kind","sec"]', 'unknown keys dropped');
const f = fitMotions({ kind: 'fade', sec: 2 }, { kind: 'fade', sec: 2 }, 1);
check(f.enter?.sec === 0.5 && f.exit?.sec === 0.5, 'in + out longer than the overlay: shortened in proportion', f);
const d1 = doc({ clips: [{ start: 0, end: 100 }], overlays: [
  { start: 10, end: 11, layer: layer('text', { text: 'Hi' }), enter: { kind: 'typewriter', sec: 3 }, exit: { kind: 'fade', sec: 1 } },
  { start: 20, end: 30, layer: layer('image', { src: 'https://a.b/c.png' }), enter: { kind: 'typewriter', sec: 0.5 }, exit: { kind: 'rocket', sec: 1 } },
  { start: 40, end: 45, layer: layer('image', { src: 'https://a.b/c.png' }) },
] }, 100);
check(d1.overlays[0].enter?.sec === 0.75 && d1.overlays[0].exit?.sec === 0.25, 'stored in + out fit the overlay (3 + 1 into 1 s)', d1.overlays[0]);
check(d1.overlays[1].enter?.kind === 'fade' && !('exit' in d1.overlays[1]), 'image: typewriter stored as fade, unknown exit dropped', d1.overlays[1]);
check(!('enter' in d1.overlays[2]) && !('exit' in d1.overlays[2]), 'an old overlay comes back exactly as it was (no new keys)', d1.overlays[2]);
const again = doc(JSON.parse(JSON.stringify(d1)), 100);
check(JSON.stringify(again.overlays) === JSON.stringify(d1.overlays), 'sanitizing twice changes nothing');

// 2. Planner: a two-minute logo with a 0.5 s fade in and out.
const d2 = doc({ clips: [{ start: 0, end: 120 }], overlays: [{ start: 0, end: 120, layer: layer('image', { src: 'https://a.b/c.png' }), enter: { kind: 'fade', sec: 0.5 }, exit: { kind: 'slide', sec: 0.5, dir: 'right' } }] }, 120);
const cuts2 = frameCuts(d2);
const tr2 = overlayTracks(d2, cuts2, []);
const st2 = planStretches(tr2, 0, 3600);
check(st2.length === 30 && st2[15].frames === 3600 - 29 && st2.slice(0, 15).every((s) => s.frames === 1) && st2.slice(16).every((s) => s.frames === 1), 'animated frames one by one (15 in, 14 out: the frame a full length before the end is still in place), the rest one held stretch', st2.length);
check(st2[0].items[0].anim?.at === 0 && st2[0].items[0].anim?.total === 120 && st2[16].items[0].anim !== undefined, 'each item carries its animation clock');
const plain = doc({ clips: [{ start: 0, end: 120 }], overlays: [{ start: 0, end: 120, layer: layer('image', { src: 'https://a.b/c.png' }) }] }, 120);
const stPlain = planStretches(overlayTracks(plain, frameCuts(plain), []), 0, 3600);
check(stPlain.length === 1 && stPlain[0].items[0].anim === undefined, 'no animation: one stretch, no clock sent (as before)');

// 3. Through cuts: one entry at the real start, none at a cut inside, one exit at the real end; every frame agrees with the editor.
const d3 = doc({ clips: [{ start: 0, end: 4 }, { start: 6, end: 12 }, { start: 13, end: 20 }], overlays: [{ start: 2, end: 15, layer: layer('text', { text: 'Title' }), enter: { kind: 'pop', sec: 1 }, exit: { kind: 'wipe', sec: 0.7, dir: 'left' } }] }, 20);
const cuts3 = frameCuts(d3);
const tr3 = overlayTracks(d3, cuts3, []);
const total3 = cuts3.reduce((n, c) => n + c.frames, 0);
const st3 = planStretches(tr3, 0, total3);
const animatedFrames = st3.filter((s) => s.items.length && s.frames === 1 && s.key.includes(':m')).map((s) => s.startFrame);
const seen3 = tr3[0].seen;
check(Math.abs(seen3 - (2 + 6 + 2)) < 1e-9, 'seen time adds the kept pieces only', seen3);
check([50, 51].includes(animatedFrames.length) && animatedFrames[0] === 60 && !animatedFrames.includes(120) && !animatedFrames.includes(300), 'animates 30 frames in, about 21 out, nothing at the two cuts', animatedFrames.length);
let disagree = 0;
for (let fr = 0; fr < total3; fr++) {
  const clock = clockAt(tr3[0].pieces, fr / FPS);
  const on = tr3[0].runs.some((r) => fr >= r.from && fr < r.to);
  if (!on) continue;
  if (moving(tr3[0].overlay, clock, seen3) !== (motionAt(tr3[0].overlay, clock, seen3) !== null)) disagree++;
}
check(disagree === 0, 'planner and editor agree on every frame which ones move', disagree);
check(JSON.stringify(motionTimes({ enter: { kind: 'fade', sec: 4 }, exit: { kind: 'fade', sec: 4 } }, 2)) === JSON.stringify({ enter: 1, exit: 1 }), 'cut shorter than in + out: both fit what is seen');

// 4. Painted area: a slide from the right reaches the right edge; a fade stays on the box.
const canvas = { w: 1920, h: 1080 };
const r0 = paintedRect([d2.overlays[0].layer], canvas);
const r1 = paintedRect([d2.overlays[0].layer], canvas, [d2.overlays[0]]);
check(Boolean(r0 && r1) && r1!.x === r0!.x && r1!.x + r1!.w === 1920 && r0!.x + r0!.w < 1920, 'slide from the right: capture reaches the right edge', [r0, r1]);
const rise = doc({ clips: [{ start: 0, end: 10 }], overlays: [{ start: 0, end: 10, layer: layer('image', { src: 'https://a.b/c.png' }), enter: { kind: 'rise', sec: 0.5 } }] }, 10).overlays[0];
const r2 = paintedRect([rise.layer], canvas, [rise]);
check(Boolean(r2 && r0) && r2!.y + r2!.h >= r0!.y + r0!.h + 0.05 * 1080 - 2, 'rise: capture reaches below the box', r2);

process.stdout.write(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
}

void main();
