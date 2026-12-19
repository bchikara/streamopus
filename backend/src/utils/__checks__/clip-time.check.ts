// Standalone check for speed, reverse and freeze frames in the document (utils/clipTime.ts, utils/editSchema.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/clip-time.check.ts
//
// Asserts the time mapping (edited <-> source round trips at every speed, forwards and backwards, freeze
// frames), the schema (speed held to 0.25-4 and rounded, reverse only as true, freeze frames held to
// 0.1-60 s inside their source, plain clips stored and hashed exactly as before), the edit's length,
// sounds kept with a moment through a sped-up clip, transitions next to a retimed clip (no spare footage,
// edge frame held), and that the editor's twin (frontend/lib/edit/clipTime.ts) is the same code.

import fs from 'fs';
import path from 'path';
import { atempoChain } from '../../services/export/timing';
import { docHashOf } from '../docHash';
import { editedDuration, sanitizeEditDoc } from '../editSchema';
import { anchoredAt } from '../editSounds';
import { placeTransitions } from '../editTransitions';
import { continues, editedLength, entryOf, exitOf, offsetAt, partOf, pieceOf, sameRun, sourceAt, type ClipTiming } from '../clipTime';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}
const near = (a: number | null, b: number, e = 1e-9) => a !== null && Math.abs(a - b) < e;

// Mapping.
for (const speed of [0.25, 0.5, 1, 1.5, 2, 4]) {
  for (const reverse of [false, true]) {
    const c: ClipTiming = { start: 10, end: 14, speed, reverse };
    const len = editedLength(c);
    check(near(len, 4 / speed), `${speed}x${reverse ? ' reversed' : ''}: lasts the source length / speed`, len);
    let worst = 0;
    for (let k = 0; k <= 100; k++) {
      const off = (len * k) / 100;
      worst = Math.max(worst, Math.abs((offsetAt(c, sourceAt(c, off)) ?? NaN) - off));
    }
    check(worst < 1e-9, `${speed}x${reverse ? ' reversed' : ''}: edited -> source -> edited round trip`, worst);
    check(near(entryOf(c), reverse ? 14 : 10) && near(exitOf(c), reverse ? 10 : 14), `${speed}x${reverse ? ' reversed' : ''}: starts on ${reverse ? 'its end' : 'its start'}`);
    const p = pieceOf(c, 11, 12);
    check(p !== null && near(p.to - p.from, 1 / speed) && near(p.from, reverse ? 2 / speed : 1 / speed), `${speed}x${reverse ? ' reversed' : ''}: a source span is seen for its length / speed, at the right place`, p);
  }
}
const f: ClipTiming = { start: 7, end: 7, hold: 3 };
check(editedLength(f) === 3 && sourceAt(f, 0) === 7 && sourceAt(f, 2.9) === 7, 'a freeze frame lasts its hold and shows one moment throughout');
check(offsetAt(f, 7) === null, 'a freeze frame shows no stretch of the source (the moment is not "kept" by it)');
check(JSON.stringify(pieceOf(f, 6, 8)) === JSON.stringify({ from: 0, to: 3 }) && pieceOf(f, 8, 9) === null, 'what is on screen at the frozen moment stays while it holds');
const rp = partOf({ start: 10, end: 14, reverse: true, speed: 2 }, 0.5, 1.5);
check(rp.start === 11 && rp.end === 13 && rp.reverse === true && rp.speed === 2, 'a part of a reversed 2x clip keeps its timing and covers the right source', rp);
check(continues({ start: 0, end: 5 }, { start: 5, end: 9, speed: 2 }) && !sameRun({ start: 0, end: 5 }, { start: 5, end: 9, speed: 2 }), 'a speed change at a split plays straight on, but is a run of its own');
check(!continues({ start: 0, end: 5 }, { start: 5, end: 9, reverse: true }) && !continues({ start: 0, end: 5 }, { start: 5, end: 5, hold: 1 }), 'a reversed clip or a freeze frame never plays straight on');
check(JSON.stringify(atempoChain(4)) === '["atempo=2","atempo=2"]' && JSON.stringify(atempoChain(0.25)) === '["atempo=0.5","atempo=0.5"]' && JSON.stringify(atempoChain(1.5)) === '["atempo=1.5"]' && atempoChain(1).length === 0, 'atempo is chained in 0.5-2 steps', [atempoChain(4), atempoChain(0.25), atempoChain(3)]);

// Schema.
const clean = (clips: unknown[]) => { const r = sanitizeEditDoc({ clips }, 60); if (!r.ok) throw new Error(r.message); return r.doc; };
const d = clean([{ id: 'a', start: 0, end: 10, speed: 9 }, { id: 'b', start: 10, end: 20, speed: 0.1, reverse: 'yes' }, { id: 'c', start: 20, end: 30, speed: 1.234, reverse: true }, { id: 'd', start: 99, end: 0, hold: 500 }, { id: 'e', start: 5, hold: -1 }, { id: 'g', start: 30, end: 40, speed: 1 }]);
check(JSON.stringify(d.clips) === JSON.stringify([
  { id: 'a', start: 0, end: 10, speed: 4 }, { id: 'b', start: 10, end: 20, speed: 0.25 }, { id: 'c', start: 20, end: 30, speed: 1.23, reverse: true },
  { id: 'e', start: 5, end: 5, hold: 0.1 }, { id: 'g', start: 30, end: 40 },
]), 'speed held to 0.25-4 and rounded, reverse only when true, a freeze frame past the take dropped, holds held to 0.1-60 s, 1x not stored', d.clips);
check(clean([{ start: 0, end: 5 }, { id: 'h', start: 60, hold: 90 }]).clips[1].hold === 60, 'a freeze frame of the take\'s last moment is kept, its hold held to 60 s');
check(near(editedDuration(d), 10 / 4 + 10 / 0.25 + 10 / 1.23 + 0.1 + 10, 0.0006), 'the edit lasts its clips at their speeds plus the holds', editedDuration(d));
const layouts = [{ id: 'l0', at: 0, kind: 'grid' }];
const plainA = sanitizeEditDoc({ clips: [{ id: 'x', start: 0, end: 5 }, { id: 'y', start: 8, end: 12 }], layouts }, 60);
const plainB = sanitizeEditDoc({ clips: [{ id: 'x', start: 0, end: 5, speed: 1, reverse: false }, { id: 'y', start: 8, end: 12 }], layouts }, 60);
check(plainA.ok && plainB.ok && docHashOf(plainA.doc) === docHashOf(plainB.doc) && JSON.stringify(plainA.doc.clips) === '[{"id":"x","start":0,"end":5},{"id":"y","start":8,"end":12}]', 'an edit without speed changes is stored and hashed exactly as before');

// A sound kept with a moment follows the moment through a sped-up clip.
check(anchoredAt([{ start: 0, end: 10, speed: 2 }, { start: 20, end: 30 }], 24) === 9 && anchoredAt([{ start: 0, end: 10, speed: 2 }, { start: 3, end: 3, hold: 2 }, { start: 20, end: 30 }], 4) === 2, 'anchored sounds land where their moment plays (speed and freeze frames counted in)');

// Transitions next to retimed clips.
const placed = placeTransitions({ clips: [{ id: 'a', start: 0, end: 10, speed: 2 }, { id: 'b', start: 20, end: 30, reverse: true }, { id: 'c', start: 40, end: 50 }], transitions: [{ clip: 'b', kind: 'dissolve', dur: 1 }, { clip: 'c', kind: 'dissolve', dur: 1 }] }, [{ at: 0, end: 60 }]);
check(placed.length === 2 && placed[0].at === 5 && placed[1].at === 15, 'transitions land on cuts placed at the clips\' edited lengths', placed.map((p) => p.at));
check(placed[0].aEnd === 10 && placed[0].bStart === 30 && placed[0].spareA === 0 && placed[0].spareB === 0 && placed[0].heldA === 0.5, 'a reversed clip starts on its end; a retimed side shows no cut footage, its edge frame holds', placed[0]);
check(placed[1].aEnd === 20 && placed[1].spareB === 0.5, 'a reversed clip ends on its start; the plain side still plays on', placed[1]);

// The editor's twin is the same code.
const body = (file: string) => { const s = fs.readFileSync(file, 'utf8'); return s.slice(s.indexOf('\n */\n') + 4); };
check(body(path.resolve(__dirname, '../clipTime.ts')) === body(path.resolve(__dirname, '../../../../frontend/lib/edit/clipTime.ts')), 'frontend/lib/edit/clipTime.ts is the same code below its header');

process.stdout.write(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
