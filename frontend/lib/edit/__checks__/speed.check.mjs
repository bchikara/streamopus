// Run: node --experimental-strip-types lib/edit/__checks__/speed.check.mjs
// Speed, reverse and freeze frames in the editor: the time mapping both ways (round trips at every
// speed, forwards and backwards, freeze frames), the document rules that keep a clip's timing (split,
// delete a range, cut words), the commands (speed on a clip or a range, reverse, freeze frame at the
// playhead, hold length), the player's jumps, captions at speed (none on silent parts), things anchored
// to source time (overlays, sounds), transitions at the right cut, and the timeline's trim mapping.
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const D = await import('../doc.ts');
const T = await import('../clipTime.ts');
const S = await import('../speedOps.ts');
const P = await import('../playback.ts');
const C = await import('../captions.ts');
const A = await import('../anchor.ts');
const X = await import('../text.ts');
const N = await import('../sounds.ts');
const R = await import('../transitions.ts');
let fail = 0;
let n = 0;
const t = (name, ok, extra = '') => { n++; if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra !== '' ? '  ' + JSON.stringify(extra) : '')); };
const near = (a, b, e = 1e-6) => a !== null && a !== undefined && Math.abs(a - b) < e;
const doc = (clips, more = {}) => ({ v: 1, format: 'landscape', clips: clips.map((c, i) => ({ id: `k${i}`, ...c })), people: {}, layouts: [{ id: 'l0', at: 0, kind: 'grid' }], overlays: [], sounds: [], captions: { on: false, style: 'default' }, audio: { loudness: '-16' }, ...more });

// A 100 s take: 0-10 plain, 20-30 at 2x, 40-46 reversed, a freeze of 43 for 3 s, 50-51 at 0.25x.
const d = doc([{ start: 0, end: 10 }, { start: 20, end: 30, speed: 2 }, { start: 40, end: 46, reverse: true }, { start: 43, end: 43, hold: 3 }, { start: 50, end: 51, speed: 0.25 }]);
t('the edit lasts each clip at its speed plus the hold', near(D.totalLength(d), 10 + 5 + 6 + 3 + 4), D.totalLength(d));
t('edited -> source: 2x', near(D.editedToSource(d, 12), 24));
t('edited -> source: reversed plays from its end', near(D.editedToSource(d, 15), 46) && near(D.editedToSource(d, 17), 44));
t('edited -> source: freeze frame holds its moment', near(D.editedToSource(d, 22), 43) && near(D.editedToSource(d, 23.9), 43));
t('edited -> source: 0.25x', near(D.editedToSource(d, 26), 50.5));
t('source -> edited: 2x, reversed, 0.25x', near(D.sourceToEdited(d, 24), 12) && near(D.sourceToEdited(d, 44), 17) && near(D.sourceToEdited(d, 50.5), 26));
let worst = 0;
for (let e = 0; e < D.totalLength(d); e += 0.37) {
  const s = D.editedToSource(d, e);
  const hit = D.locate(d, e);
  if (T.isFreeze(hit.clip)) continue;
  worst = Math.max(worst, Math.abs(D.sourceToEdited(d, s) - e));
}
t('edited -> source -> edited round trip over the whole edit', worst < 0.002, worst);
t('a freeze frame covers no source time: nothing is "removed" or doubled by it', JSON.stringify(D.removedSections(d, 100).map((r) => [r.start, r.end]).slice(0, 4)) === JSON.stringify([[10, 20], [30, 40], [46, 50], [51, 100]]), D.removedSections(d, 100));

// Splits and deletes keep the clip's timing.
const sp = D.splitAt(d, 17);
t('split inside a reversed clip: the first piece is the later source, both reversed', sp && JSON.stringify(sp.clips.slice(2, 4).map((c) => [c.start, c.end, c.reverse])) === JSON.stringify([[44, 46, true], [40, 44, true]]), sp?.clips.slice(2, 4));
const sp2 = D.splitAt(d, 12);
t('split inside a 2x clip keeps 2x on both pieces', sp2 && sp2.clips[1].end === 24 && sp2.clips[2].start === 24 && sp2.clips[1].speed === 2 && sp2.clips[2].speed === 2);
const sf = D.splitAt(d, 22);
t('split inside a freeze frame gives two holds', sf && sf.clips[3].hold === 1 && sf.clips[4].hold === 2);
const del = D.deleteRange(d, 11, 13);
t('deleting 2 s of a 2x clip removes 4 s of its source', del && del.clips[1].end === 22 && del.clips[2].start === 26 && del.clips[2].speed === 2, del?.clips);
const cutW = X.cutSource(d, 42, 43);
t('cutting words out of a reversed clip keeps it reversed, later piece first', cutW && JSON.stringify(cutW.clips.slice(2, 5).map((c) => [c.start, c.end, c.reverse ?? false, c.hold ?? 0])) === JSON.stringify([[43, 46, true, 0], [40, 42, true, 0], [43, 43, false, 3]]), cutW?.clips);

// Commands.
const base = doc([{ start: 0, end: 20 }]);
const sped = S.setSpeed(base, { kind: 'range', from: 5, to: 10 }, 2);
t('speed on a range splits at its ends and only the inside changes', sped && JSON.stringify(sped.clips.map((c) => [c.start, c.end, c.speed ?? 1])) === JSON.stringify([[0, 5, 1], [5, 10, 2], [10, 20, 1]]) && near(D.totalLength(sped), 17.5), sped?.clips);
const back1 = S.setSpeed(sped, { kind: 'clips', ids: [sped.clips[1].id] }, 1);
t('setting a clip back to 1x stores no speed key', back1 && !('speed' in back1.clips[1]), back1?.clips[1]);
t('speed is held to 0.25-4', S.setSpeed(base, { kind: 'clips', ids: ['k0'] }, 9).clips[0].speed === 4 && S.setSpeed(base, { kind: 'clips', ids: ['k0'] }, 0.1).clips[0].speed === 0.25);
t('the same speed again changes nothing', S.setSpeed(sped, { kind: 'clips', ids: [sped.clips[1].id] }, 2) === null);
const rv = S.setReverse(base, { kind: 'clips', ids: ['k0'] }, true);
t('reverse a clip, and back', rv?.clips[0].reverse === true && !('reverse' in S.setReverse(rv, { kind: 'clips', ids: ['k0'] }, false).clips[0]));
const fr = S.addFreeze(base, 7);
t('freeze frame at the playhead: split around a 3 s hold of that moment', fr && JSON.stringify(fr.doc.clips.map((c) => [c.start, c.end, c.hold ?? 0])) === JSON.stringify([[0, 7, 0], [7, 7, 3], [7, 20, 0]]) && near(D.totalLength(fr.doc), 23), fr?.doc.clips);
const frEdge = S.addFreeze(base, 0);
t('freeze frame at the very start goes before the clip', frEdge && frEdge.doc.clips[0].hold === 3 && frEdge.doc.clips[0].start === 0);
const frSped = S.addFreeze(sped, 6);
t('freeze frame inside a 2x clip holds the moment shown there', frSped && frSped.doc.clips[2].hold === 3 && frSped.doc.clips[2].start === 7, frSped?.doc.clips);
t('hold length: set, held to 0.1-60 s', D.setHold(fr.doc, fr.id, 5).clips[1].hold === 5 && D.setHold(fr.doc, fr.id, 500).clips[1].hold === 60 && D.setHold(fr.doc, 'k0', 5) === null);
const tm = S.timingOf(sped, { kind: 'range', from: 0, to: 17.5 });
t('what a range plays at: mixed speeds read as none', tm.speed === null && tm.clips === 3);

// Player jumps.
const j = doc([{ start: 0, end: 10 }, { start: 10, end: 20, speed: 2 }, { start: 30, end: 40, reverse: true }]);
t('a speed change at a split plays straight on (no jump)', P.flowsInto(j.clips[0], j.clips[1]));
const jump = P.nextJump(j, 0);
t('the jump into a reversed clip is at the edited cut and goes to its end', jump && near(jump.at, 15) && jump.to === 40 && jump.index === 2, jump);
t('a freeze frame is always a jump', !P.flowsInto({ start: 0, end: 5 }, { start: 5, end: 5, hold: 1 }));

// Captions: at speed they follow the clock; reversed and frozen parts have none.
const words = [{ start: 1, end: 1.5, text: 'one' }, { start: 22, end: 22.5, text: 'two' }, { start: 42, end: 42.5, text: 'three' }, { start: 50.2, end: 50.4, text: 'four' }];
const cues = C.buildCues(words, d.clips, { on: true, style: 'default' }, 'landscape');
const cue = (w) => cues.find((c) => c.lines.some((l) => l.words.some((x) => x.text.toLowerCase() === w)));
t('a word in a 2x clip shows at half its time from the clip start', cue('two') && near(cue('two').lines[0].words[0].start, 11), cue('two')?.lines[0].words[0]);
t('no captions on reversed or frozen parts', !cue('three'));
t('a word in a 0.25x clip lasts four times as long', cue('four') && near(cue('four').lines[0].words[0].start, 24.8) && near(cue('four').lines[0].words[0].end, 25.6), cue('four')?.lines[0].words[0]);

// Things anchored to source time.
t('an overlay on 24-26 s is seen 12-13 s into the edit (2x)', JSON.stringify(A.pieces(d, 24, 26)) === JSON.stringify([{ from: 12, to: 13 }]), A.pieces(d, 24, 26));
const ov = A.pieces(d, 42.5, 43.5);
t('an overlay over the frozen moment is seen where the reversed clip passes it and for the whole hold', ov.length === 2 && near(ov[0].from, 17.5) && near(ov[0].to, 18.5) && near(ov[1].from, 21) && near(ov[1].to, 24), ov);
t('the source under an edited stretch of a reversed clip', JSON.stringify(A.sourceRanges(d, 16, 17)) === JSON.stringify([{ start: 44, end: 45 }]), A.sourceRanges(d, 16, 17));
t('a sound kept with 24 s plays at 12 s', N.anchoredAt(d, 24) === 12);
const map = X.mapWords(words, d);
t('transcript words map to where they play', map.edited[1] === 11 && map.edited[2] === 18.5 && near(map.edited[3], 24.8), Array.from(map.edited));

// Transitions land on the edited cut and hold a retimed side.
const tr = R.placeTransitions({ clips: j.clips, transitions: [{ clip: 'k2', kind: 'dissolve', dur: 1 }] }, [{ at: 0, end: 100 }]);
t('a transition into a reversed clip sits on its edited cut, both sides held', tr.length === 1 && tr[0].at === 15 && tr[0].bStart === 40 && tr[0].spareA === 0 && tr[0].spareB === 0, tr[0]);

// Timeline trims.
const e1 = D.sourceEdge({ id: 'x', start: 10, end: 20, reverse: true, speed: 2 }, 'start');
t('dragging a reversed 2x clip\'s left edge moves its source end, two seconds a second the other way', e1.edge === 'end' && e1.k === -2, e1);
t('a freeze frame is not trimmed through its source', D.trimBounds(fr.doc, fr.id, 'end', 20) === null);

// Plain edits are unchanged.
const plain = doc([{ start: 0, end: 10 }, { start: 20, end: 30 }]);
const ps = D.splitAt(plain, 5);
t('a split of a plain clip stores only id, start and end', ps && JSON.stringify(ps.clips[0]) === '{"id":"k0","start":0,"end":5}' && Object.keys(ps.clips[1]).join() === 'id,start,end');

console.log(`\n${n - fail} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
