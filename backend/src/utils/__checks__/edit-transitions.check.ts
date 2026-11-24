// Standalone check for transitions between clips (utils/editTransitions.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/edit-transitions.check.ts
//
// Asserts the document rules (bad kinds and lengths, transitions into the first
// clip or a missing clip, duplicates; an edit without transitions is stored and
// hashed exactly as before), where each transition lands (half each side of the
// cut, whole frames, never longer than either clip, edge frames held where the
// source has no more footage or `hold` is on, dips need no footage, no
// transition where two clips play straight through), the blend maths shared by
// preview and export, and that the editor's twin (frontend/lib/edit/transitions.ts)
// is the same code.

import fs from 'fs';
import path from 'path';
import { sanitizeEditDoc, SOURCE_STRIDE, type EditDoc } from '../editSchema';
import { docHashOf } from '../docHash';
import { placeTransitions, transitionAt, transitionAtTime, transitionGains } from '../editTransitions';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}
const near = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) <= eps;
const OTHER = '2'.repeat(24);
function clean(input: Record<string, unknown>, duration = 60): EditDoc {
  const r = sanitizeEditDoc(input, duration, new Map([[OTHER, 10]]), '1'.repeat(24));
  if (!r.ok) throw new Error(r.message);
  return r.doc;
}
const clips = [{ id: 'a', start: 0, end: 10 }, { id: 'b', start: 20, end: 30 }, { id: 'c', start: 30, end: 40 }, { id: 'd', start: 50, end: 60 }];

// Stored as before when unused.
const plain = clean({ clips, layouts: [{ id: 'g', at: 0, kind: 'grid' }] });
const empty = clean({ clips, layouts: [{ id: 'g', at: 0, kind: 'grid' }], transitions: [], transitionDefault: 'x' });
check(!('transitions' in plain) && !('transitionDefault' in plain), 'no transitions: no keys');
check(docHashOf(plain) === docHashOf(empty), 'an empty or broken transition list hashes like none');

// Cleaning.
const messy = clean({
  clips, layouts: [{ id: 'g', at: 0, kind: 'grid' }],
  transitions: [
    { clip: 'a', kind: 'dissolve', dur: 0.5 }, { clip: 'b', kind: 'spin', dur: 0.5 }, { clip: 'zz', kind: 'black', dur: 1 },
    { clip: 'b', kind: 'push', dur: 99 }, { clip: 'b', kind: 'wipe', dur: 0.5 }, { clip: 'c', kind: 'white', dur: -3, hold: 'yes' },
    { clip: 'd', kind: 'dissolve', dur: Number.NaN, hold: true, extra: 1 }, 'junk', null,
  ],
  transitionDefault: { kind: 'black', dur: 0.01 },
});
check(JSON.stringify(messy.transitions) === JSON.stringify([
  { clip: 'b', kind: 'push', dur: 2 }, { clip: 'c', kind: 'white', dur: 0.1 }, { clip: 'd', kind: 'dissolve', dur: 0.5, hold: true },
]), 'first clip, unknown clip, unknown kind, duplicate dropped; length held to 0.1-2 s (missing: 0.5); hold only when true; extra keys dropped', messy.transitions);
check(JSON.stringify(messy.transitionDefault) === JSON.stringify({ kind: 'black', dur: 0.1 }), 'default transition cleaned', messy.transitionDefault);

// Placing.
const ranges = [{ at: 0, end: 60 }];
const placed = placeTransitions({ clips, transitions: [{ clip: 'b', kind: 'dissolve', dur: 0.5 }, { clip: 'c', kind: 'dissolve', dur: 0.5 }, { clip: 'd', kind: 'black', dur: 1 }] }, ranges);
check(placed.length === 2 && placed[0].clip === 'b' && placed[1].clip === 'd', 'clips that play straight through (b then c) have no cut, so no transition', placed.map((p) => p.clip));
const [ab, cd] = placed;
check(ab.at === 10 && ab.halfFrames === 8 && near(ab.half, 8 / 30), '0.5 s is 8 frames each side of the cut (nearest whole frames)', ab);
check(ab.aLimit === 60 && ab.bLimit === 0 && near(ab.spareA, 8 / 30, 0.001) && near(ab.spareB, 8 / 30, 0.001) && ab.heldA === 0, 'a dissolve uses cut footage each side when the take has it', ab);
check(cd.at === 30 && cd.halfFrames === 15 && cd.spareA === 0 && cd.heldA === 0 && cd.aLimit === 40 && cd.bLimit === 50, 'a dip needs no footage past the cut', cd);

const short = placeTransitions({ clips: [{ id: 'a', start: 0, end: 0.4 }, { id: 'b', start: 5, end: 30 }], transitions: [{ clip: 'b', kind: 'dissolve', dur: 2 }] }, ranges)[0];
check(short.halfFrames === 6 && short.clipped, 'never longer than the shorter clip: a 0.4 s clip allows 0.2 s each side', short);
const tiny = placeTransitions({ clips: [{ id: 'a', start: 0, end: 0.05 }, { id: 'b', start: 5, end: 30 }], transitions: [{ clip: 'b', kind: 'dissolve', dur: 1 }] }, ranges)[0];
check(tiny.halfFrames === 0, 'a clip too short for one frame each side plays a plain cut', tiny);

const edge = placeTransitions({ clips: [{ id: 'a', start: 50, end: 60 }, { id: 'b', start: 0, end: 10 }], transitions: [{ clip: 'b', kind: 'dissolve', dur: 1 }] }, ranges)[0];
check(edge.spareA === 0 && edge.spareB === 0 && near(edge.heldA, 0.5) && near(edge.heldB, 0.5), 'no footage past the end of the take or before its start: the edge frames hold', edge);
const held = placeTransitions({ clips, transitions: [{ clip: 'b', kind: 'wipe', dur: 1, hold: true }] }, ranges)[0];
check(held.aLimit === 10 && held.bLimit === 20 && held.spareA === 0 && near(held.heldB, 0.5), '`hold` never shows cut footage', held);

const S = SOURCE_STRIDE;
const cross = placeTransitions({ clips: [{ id: 'a', start: 50, end: 59.9 }, { id: 'b', start: S + 0.1, end: S + 8 }], transitions: [{ clip: 'b', kind: 'push', dur: 1 }] }, [{ at: 0, end: 60 }, { at: S, end: S + 10 }])[0];
check(near(cross.spareA, 0.1, 0.001) && near(cross.spareB, 0.1, 0.001) && near(cross.heldA, 0.4, 0.001) && cross.aLimit === 60 && cross.bLimit === S, 'between sources each side uses its own source\'s footage, then holds', cross);

// Blend maths (the same numbers in preview and export).
check(JSON.stringify([0, 4, 8, 12, 15].map((k) => transitionAt(8, k))) === JSON.stringify([{ mix: 0, level: 1 }, { mix: 0.25, level: 0.5 }, { mix: 0.5, level: 0 }, { mix: 0.75, level: 0.5 }, { mix: 15 / 16, level: 7 / 8 }]), 'frame k of 16: mix k/16, dip level |k-8|/8');
const p = { at: 10, half: 8 / 30 };
const byTime = [0, 4, 8, 12].map((k) => transitionAtTime(p, 10 - 8 / 30 + k / 30));
check(byTime.every((v, k) => near(v.mix, transitionAt(8, [0, 4, 8, 12][k]).mix, 1e-9) && near(v.level, transitionAt(8, [0, 4, 8, 12][k]).level, 1e-9)), 'the preview clock gives the export\'s frame values at frame times', byTime);
const g = [0, 0.25, 0.5, 0.75, 1].map((m) => transitionGains('dissolve', m, 0, true));
check(g.every((x) => near(x.a ** 2 + x.b ** 2, 1, 1e-9)) && near(g[2].a, Math.SQRT1_2), 'sound under a dissolve is equal power (a^2 + b^2 = 1)', g);
check(JSON.stringify(transitionGains('black', 0.2, 0.6, true)) === JSON.stringify({ a: 0.6, b: 0 }) && JSON.stringify(transitionGains('white', 0.8, 0.6, false)) === JSON.stringify({ a: 0, b: 0.6 }), 'under a dip only the side on screen is heard, at the picture\'s level');

// The editor's twin is the same code.
const body = (file: string) => { const s = fs.readFileSync(file, 'utf8'); return s.slice(s.indexOf('\n */\n') + 4); };
const twin = path.resolve(__dirname, '../../../../frontend/lib/edit/transitions.ts');
check(body(path.resolve(__dirname, '../editTransitions.ts')) === body(twin), 'frontend/lib/edit/transitions.ts is the same code below its header');

process.stdout.write(`edit-transitions: ${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
