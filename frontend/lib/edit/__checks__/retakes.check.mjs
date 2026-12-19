// Run: node --experimental-strip-types lib/edit/__checks__/retakes.check.mjs
// Find retakes and Tighten as cuts (lib/edit/retakes.ts): accepting removes
// the earlier attempt and the cue words, never a word of the kept one; "Use
// this one instead" keeps another attempt; existing cuts are respected (an
// attempt already partly cut, the keeper cut = blocked, a reordered clip);
// accept all is one change; restore brings back exactly that; tightening
// cuts only inside pauses; placement of an added source's groups.
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const D = await import('../doc.ts');
const X = await import('../text.ts');
const R = await import('../retakes.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const doc = (clips) => ({ v: 1, format: 'landscape', clips: clips.map(([start, end], i) => ({ id: `k${i}`, start, end })), people: {}, layouts: [{ id: 'l0', at: 0, kind: 'grid' }], overlays: [], sounds: [], captions: { on: false, style: 'default' }, audio: { loudness: '-16' } });

// "So the thing is— | let me start again. | So the thing is, we shipped it. Then more." 0.3 s words, 0.5 s pauses between parts.
const texts = ['So', 'the', 'thing', 'is—', 'let', 'me', 'start', 'again.', 'So', 'the', 'thing', 'is,', 'we', 'shipped', 'it.', 'Then', 'more.'];
const words = [];
let at = 1;
texts.forEach((x, i) => { if (i === 4 || i === 8) at += 0.5; words.push({ start: Math.round(at * 1000) / 1000, end: Math.round((at + 0.3) * 1000) / 1000, text: x, speaker: 'Host' }); at += 0.3; });
const DUR = 12;
const opts = { duration: DUR };
const group = {
  id: 'rt-0', speaker: 'Host', reason: 'cue', confidence: 'high', similarity: 1, cue: 'let me start again', keeper: 1,
  attempts: [{ from: 0, to: 3, start: words[0].start, end: words[3].end, complete: false }, { from: 8, to: 14, start: words[8].start, end: words[14].end, complete: true }],
};
const states = (d) => Array.from(X.mapWords(words, d).state);
const removedIdx = (d) => states(d).map((s, i) => (s === X.REMOVED ? i : -1)).filter((i) => i >= 0);

// 1. Accept: words 0-7 out (attempt and the cue), 8-16 kept.
{
  const d0 = doc([[0, DUR]]);
  const d1 = R.acceptRetake(d0, words, X.mapWords(words, d0), group, 1, opts);
  t('accept: earlier attempt and cue removed', JSON.stringify(removedIdx(d1)) === JSON.stringify([0, 1, 2, 3, 4, 5, 6, 7]), JSON.stringify(removedIdx(d1)));
  t('accept: state applied after', R.retakeState(X.mapWords(words, d1), group, 1) === 'applied');
  const back = R.restoreRetake(d1, words, group, 1, opts);
  t('restore: everything back', removedIdx(back).length === 0, JSON.stringify(back?.clips));
}

// 2. Use this one instead: keep the false start, cut the cue and the later attempt (words 4-14).
{
  const d0 = doc([[0, DUR]]);
  const d1 = R.acceptRetake(d0, words, X.mapWords(words, d0), group, 0, opts);
  t('use this one: later attempt removed, earlier and the rest kept', JSON.stringify(removedIdx(d1)) === JSON.stringify([4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]), JSON.stringify(removedIdx(d1)));
}

// 3. Existing cuts: the cue already cut by hand; accepting cuts the rest and joins with it.
{
  const d0 = X.deleteWords(doc([[0, DUR]]), words, 4, 7, opts);
  const before = d0.clips.length;
  const d1 = R.acceptRetake(d0, words, X.mapWords(words, d0), group, 1, opts);
  t('existing cut: accept joins it (no extra clip)', d1 && d1.clips.length === before, `${before} -> ${d1?.clips.length}`);
  t('existing cut: same words out as a fresh accept', JSON.stringify(removedIdx(d1)) === JSON.stringify([0, 1, 2, 3, 4, 5, 6, 7]));
}

// 4. The keeper is already cut: blocked, nothing changes.
{
  const d0 = X.deleteWords(doc([[0, DUR]]), words, 8, 14, opts);
  const map = X.mapWords(words, d0);
  t('keeper cut: blocked', R.retakeState(map, group, 1) === 'blocked');
  t('keeper cut: accept does nothing', R.acceptRetake(d0, words, map, group, 1, opts) === null);
  t('keeper cut: the earlier attempt can still be chosen', R.retakeState(map, group, 0) === 'applied' || R.retakeState(map, group, 0) === 'pending');
}

// 5. Clips played in another order: accept removes the same source words.
{
  const d0 = doc([[6, DUR], [0, 6]]);
  const d1 = R.acceptRetake(d0, words, X.mapWords(words, d0), group, 1, opts);
  t('reordered clips: same words removed', JSON.stringify(removedIdx(d1)) === JSON.stringify([0, 1, 2, 3, 4, 5, 6, 7]), JSON.stringify(d1?.clips));
  t('reordered clips: play order kept', d1 && d1.clips[0].start >= 6 - 0.01);
}

// 6. Accept all: two groups, one change; one blocked is skipped and counted.
{
  const g2 = { ...group, id: 'rt-15', attempts: [{ from: 15, to: 15, start: words[15].start, end: words[15].end, complete: false }, { from: 16, to: 16, start: words[16].start, end: words[16].end, complete: true }] };
  const d0 = doc([[0, DUR]]);
  const all = R.acceptAll(d0, words, [{ group, keeper: 1 }, { group: g2, keeper: 1 }], opts);
  t('accept all: two places', all?.places === 2 && all.skipped === 0, JSON.stringify(all && { places: all.places, skipped: all.skipped }));
  t('accept all: words 0-7 and 15 out', JSON.stringify(removedIdx(all.doc)) === JSON.stringify([0, 1, 2, 3, 4, 5, 6, 7, 15]));
  const cutKeeper = X.deleteWords(d0, words, 16, 16, opts);
  const some = R.acceptAll(cutKeeper, words, [{ group, keeper: 1 }, { group: g2, keeper: 1 }], opts);
  t('accept all: a group whose keeper is cut is skipped', some?.places === 1 && some.skipped === 1);
}

// 7. Highlights: earlier words marked 1, kept attempt 2, none once applied.
{
  const d0 = doc([[0, DUR]]);
  const marks = R.retakeMarks(words.length, X.mapWords(words, d0), [{ group, keeper: 1 }]);
  t('marks: earlier and kept', marks[0] === R.RETAKE_EARLIER && marks[5] === R.RETAKE_EARLIER && marks[8] === R.RETAKE_KEPT && marks[15] === 0);
  const d1 = R.acceptRetake(d0, words, X.mapWords(words, d0), group, 1, opts);
  const after = R.retakeMarks(words.length, X.mapWords(words, d1), [{ group, keeper: 1 }]);
  t('marks: cleared once accepted', after.every((v) => v === 0));
}

// 8. Tighten: cuts only inside pauses, savings match, restore undoes, applied state; partly cut before.
{
  const dull = { id: 'd-0', kind: 'slow', start: 1, end: 11, wordFrom: 0, wordTo: 16, wpm: 90, pauseSec: 1, speakers: ['Host'], cuts: [{ start: words[3].end + 0.15, end: words[4].start - 0.15 }, { start: words[7].end + 0.15, end: words[8].start - 0.15 }], saves: 0.4 };
  const d0 = doc([[0, DUR]]);
  const d1 = R.tightenDull(d0, dull);
  t('tighten: no word touched', removedIdx(d1).length === 0 && Array.from(X.mapWords(words, d1).state).every((s) => s === X.KEPT));
  t('tighten: saves what it says', Math.abs(D.totalLength(d0) - D.totalLength(d1) - 0.4) < 0.002, String(D.totalLength(d0) - D.totalLength(d1)));
  t('tighten: applied', R.dullApplied(d1, dull) && !R.dullApplied(d0, dull));
  const back = R.restoreDull(d1, dull, opts);
  t('tighten: restore', back && Math.abs(D.totalLength(back) - D.totalLength(d0)) < 0.001);
  const partly = X.deleteWords(d0, words, 4, 7, opts);
  t('tighten: a pause already cut saves nothing again', R.dullSaves(partly, dull) <= 0.2 + 0.002, String(R.dullSaves(partly, dull)));
}

// 9. Placement: an added source's group moves to its slot and word offset; a moved transcript is left out.
{
  const S = D.SOURCE_STRIDE;
  const B = 'b'.repeat(24);
  const bWords = words.map((w) => ({ ...w, start: w.start + S, end: w.end + S }));
  const all = [...words, ...bWords];
  const parts = [{ id: 'take', from: 0, count: words.length }, { id: B, from: words.length, count: words.length }];
  const placed = R.placeRetakes({ retakes: [group], dull: [], version: 'v1' }, [{ id: B, retakes: [group], dull: [], version: 'v2' }], { mainId: 'take', refs: [{ id: B, at: S, dur: DUR }], parts, words: all });
  t('place: both sources', placed.retakes.length === 2 && placed.version === 'v1.v2');
  const b = placed.retakes[1];
  t('place: added source shifted', b.attempts[0].from === words.length && Math.abs(b.attempts[0].start - (words[0].start + S)) < 0.001);
  const moved = R.placeRetakes({ retakes: [], dull: [] }, [{ id: B, retakes: [group], dull: [] }], { mainId: 'take', refs: [{ id: B, at: S, dur: DUR }], parts, words: [...words, ...bWords.map((w) => ({ ...w, start: w.start + 1 }))] });
  t('place: words moved since -> left out', moved.retakes.length === 0);
}

if (fail) { console.log(`${fail} failed`); process.exit(1); }
console.log('retakes: all ok');
