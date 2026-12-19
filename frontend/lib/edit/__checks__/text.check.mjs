// Run: node --experimental-strip-types lib/edit/__checks__/text.check.mjs
// Editing by transcript (lib/edit/text.ts, textSearch.ts, cleanup.ts): which
// words are kept, where cut edges land, restore, search, and clean-up cuts.
// TEXT_CHECK_TRANSCRIPT=<file.json with {words:[{start,end,text}]}> also runs
// the cut-edge proof on that real transcript and prints the measured margins.
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const D = await import('../doc.ts');
const X = await import('../text.ts');
const S = await import('../textSearch.ts');
const C = await import('../cleanup.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const near = (a, b, e = 1e-6) => Math.abs(a - b) < e;
const doc = (clips) => ({ v: 1, format: 'landscape', clips: clips.map(([start, end], i) => ({ id: `k${i}`, start, end })), people: {}, layouts: [], overlays: [], sounds: [], captions: { on: false, style: 'default' }, audio: { loudness: '-16' } });
const shape = (d) => d.clips.map((c) => `${c.start}-${c.end}`).join(' ');
const ids = (d) => d.clips.map((c) => c.id).join(',');
const same = (a, b) => JSON.stringify(a.clips) === JSON.stringify(b.clips);
const W = (list) => list.map(([start, end, text, speaker]) => ({ start, end, text, ...(speaker ? { speaker } : {}) }));

// Ten words with every kind of gap: wide (0.4), narrow (0.06), tiny (0.02), none.
//            0            1             2            3              4             5              6             7             8            9
const WORDS = W([[1, 1.4, 'So,'], [1.8, 2.2, 'um,'], [2.6, 3, 'I'], [3.06, 3.5, 'think'], [3.52, 4, 'that'], [4, 4.5, 'this'], [4.5, 5, 'works.'], [6, 6.4, 'It'], [6.4, 6.9, 'really'], [7.5, 8, 'does.']]);
const WHOLE = doc([[0, 10]]);
const O = { duration: 10 };

// --- which words are kept, and where they play
let m = X.mapWords(WORDS, WHOLE);
t('everything kept in a whole take', m.state.every((s) => s === X.KEPT) && near(m.edited[3], 3.06));
const CUT = doc([[0, 2.4], [4, 10]]);
m = X.mapWords(WORDS, CUT);
t('words in a cut are removed, the rest kept', [...m.state].join('') === '0011100000');
t('a kept word after a cut plays earlier', near(m.edited[5], 2.4) && Number.isNaN(m.edited[3]));
m = X.mapWords(WORDS, doc([[0, 3.3], [4, 10]]));
t('a trim through a word makes it partial', m.state[3] === X.PARTIAL && near(m.edited[3], 3.06));
m = X.mapWords(WORDS, doc([[4, 10], [0, 2.4]]));
t('reordered clips: same words kept, edited times follow the play order', [...m.state].join('') === '0011100000' && near(m.edited[5], 0) && near(m.edited[0], 7));
t('a word across a split is kept', X.mapWords(WORDS, doc([[0, 3.2], [3.2, 10]])).state[3] === X.KEPT);
t('a word with no length follows its moment and goes with a cut that touches it', X.mapWords(W([[1, 1, 'a'], [5, 5, 'b'], [6, 6, 'c'], [7, 7, 'd']]), doc([[0, 2], [6, 7], [7, 9]])).state.join('') === '0110');

// --- where the edges go
t('wide gap: the middle', near(X.cutStartEdge(1.4, 1.8), 1.6) && near(X.cutEndEdge(2.2, 2.6), 2.4));
t('narrow gap (60 ms): 50 ms stays with the kept word', near(X.cutStartEdge(3, 3.06), 3.05) && near(X.cutEndEdge(3, 3.06), 3.01));
t('tiny gap (20 ms): all of it stays with the kept word', near(X.cutStartEdge(3.5, 3.52), 3.52) && near(X.cutEndEdge(3.5, 3.52), 3.5));
t('no gap: the boundary', near(X.cutStartEdge(4, 4), 4) && near(X.cutEndEdge(4.5, 4.5), 4.5));
t('the margin is adjustable and held to 30..80 ms', near(X.cutStartEdge(1, 1.12, { minKeepSec: 0.08 }), 1.08) && near(X.cutStartEdge(1, 1.12, { minKeepSec: 0.5 }), 1.08) && near(X.cutStartEdge(1, 1.05, { minKeepSec: 0 }), 1.03));
t('with a waveform, touching words cut at the quietest moment close by', near(X.cutStartEdge(4, 4, { quietest: () => 4.03 }), 4.03) && near(X.cutStartEdge(4, 4, { quietest: () => 4.5 }), 4));

// --- delete
let d = X.deleteWords(WHOLE, WORDS, 1, 1, O);
t('delete one word: cut in the middle of both gaps', shape(d) === '0-1.6 2.4-10');
t('the first half keeps its id', d.clips[0].id === 'k0' && d.clips[1].id !== 'k0');
t('delete with the ends swapped is the same', shape(X.deleteWords(WHOLE, WORDS, 4, 2, O)) === shape(X.deleteWords(WHOLE, WORDS, 2, 4, O)));
t('delete across narrow and tiny gaps', shape(X.deleteWords(WHOLE, WORDS, 3, 3, O)) === '0-3.05 3.5-10');
t('delete back-to-back words: exactly the words', shape(X.deleteWords(WHOLE, WORDS, 5, 5, O)) === '0-4 4.5-10');
t('delete the first word: half the lead-in stays', shape(X.deleteWords(WHOLE, WORDS, 0, 0, O)) === '0-0.5 1.6-10');
t('delete the last word: half the tail stays', shape(X.deleteWords(WHOLE, WORDS, 9, 9, O)) === '0-7.2 9-10');
t('without a take length the last cut stops at the word', shape(X.deleteWords(WHOLE, WORDS, 9, 9)) === '0-7.2 8-10');
const d2 = X.deleteWords(d, WORDS, 2, 2, O);
t('a delete beside a cut joins it', shape(d2) === '0-1.6 3.01-10');
t('already removed words are ignored', X.deleteWords(d, WORDS, 1, 1, O) === null && shape(X.deleteWords(d, WORDS, 1, 2, O)) === shape(d2));
t('deleting everything is refused', X.deleteWords(doc([[1, 8]]), WORDS, 0, 9, { duration: 8 }) === null);
const MIXED = doc([[4, 10], [0, 4]]);
d = X.deleteWords(MIXED, WORDS, 1, 1, O);
t('reordered clips: the cut lands in the clip that holds the word', shape(d) === '4-10 0-1.6 2.4-4');
const SPLIT = doc([[0, 2], [2, 10]]);
t('a cut across a split trims both clips', shape(X.deleteWords(SPLIT, WORDS, 1, 1, O)) === '0-1.6 2.4-10' && ids(X.deleteWords(SPLIT, WORDS, 1, 1, O)) === 'k0,k1');

// --- people talking over each other
const TALK = W([[1, 2, 'hello', 'a'], [1.5, 2.6, 'yeah', 'b'], [2.3, 3, 'there', 'a'], [3.4, 4, 'friend', 'a']]);
d = X.deleteWords(doc([[0, 5]]), TALK, 1, 1, { duration: 5 });
t('a word under two kept words loses only the part nobody else talks over', shape(d) === '0-2 2.3-5');
d = X.deleteWords(doc([[0, 5]]), TALK, 2, 2, { duration: 5 });
t('the cut stops at the other person\'s kept word', shape(d) === '0-2.6 3.2-5');
t('selecting both people removes the overlap', shape(X.deleteWords(doc([[0, 5]]), TALK, 0, 2, { duration: 5 })) === '0-0.5 3.2-5');

// --- restore
const before = X.deleteWords(WHOLE, WORDS, 6, 6, O);
d = X.deleteWords(before, WORDS, 1, 3, O);
t('restore gives back the exact clips', same(X.restoreWords(d, WORDS, 1, 3, O), before) && ids(X.restoreWords(d, WORDS, 1, 3, O)) === ids(before));
const snapCut = X.deleteWords(WHOLE, WORDS, 5, 5, { ...O, quietest: (a) => (a < 4.2 ? 4.03 : 4.46) });
t('a cut placed with a waveform restores whole without one', shape(snapCut) === '0-4.03 4.46-10' && same(X.restoreWords(snapCut, WORDS, 5, 5, O), WHOLE));
t('restoring kept words does nothing', X.restoreWords(before, WORDS, 1, 3, O) === null);
const part = X.restoreWords(d, WORDS, 2, 2, O);
t('restoring one word of a longer cut leaves the rest cut, with the margin beside it', [...X.mapWords(WORDS, part).state].join('') === '0101001000' && shape(part) === '0-1.6 2.4-3.05 3.5-4.5 5.5-10');
const rest = X.restoreWords(X.restoreWords(part, WORDS, 1, 1, O), WORDS, 3, 3, O);
t('then restoring the rest gives the same clips again', shape(rest) === shape(before) && rest.clips[0].id === 'k0');
d = X.deleteWords(MIXED, WORDS, 1, 1, O);
t('reordered: restore rejoins the clip it was cut from, in place', same(X.restoreWords(d, WORDS, 1, 1, O), MIXED));
const moved = D.moveClip(d, d.clips[2].id, 0);
t('halves moved apart: it returns after the part it followed in the take', shape(X.restoreWords(moved, WORDS, 1, 1, O)) === '2.4-4 4-10 0-2.4');
t('nothing touching: it returns after the nearest earlier part', shape(X.restoreRange(doc([[5, 10], [0, 1]]), 2, 3, O)) === '5-10 0-1 2-3');
const TAILS = W([[1, 2, 'one'], [2, 2.04, 'two'], [2.04, 2.04, 'x'], [2.04, 2.04, 'y']]);
d = X.deleteWords(doc([[0, 2.07]]), TAILS, 1, 1, { duration: 2.07 });
t('a sliver too short to keep goes with the cut and comes back with it', shape(d) === '0-2' && same(X.restoreWords(d, TAILS, 1, 1, { duration: 2.07 }), doc([[0, 2.07]])));
t('restore a cut by its number', shape(X.restoreCut(doc([[0, 1], [2, 3], [5, 10]]), 1, 10)) === '0-1 2-10' && X.restoreCut(WHOLE, 0, 10) === null);
t('restore a range only brings back what was removed', shape(X.restoreRange(doc([[0, 1], [2, 3], [5, 10]]), 0.5, 2.5, O)) === '0-3 5-10');
t('the removed run around a word', JSON.stringify(X.removedRun(X.mapWords(WORDS, CUT), 3)) === '{"from":2,"to":4}' && X.removedRun(X.mapWords(WORDS, CUT), 0) === null);
t('counting states', JSON.stringify(X.countStates(X.mapWords(WORDS, CUT), 0, 9)) === '{"kept":7,"removed":3,"partial":0}');

// --- turns, playhead, search, selection
const TWO = W([[0, 1, 'Hi', 'a'], [1, 2, 'there.', 'a'], [2, 3, 'Hello!', 'b'], [3, 4, 'How', 'a'], [4, 5, 'are', 'a'], [5, 6, 'you?', 'a'], [9, 10, 'Good.', 'a']]);
t('turns break on a new speaker and on a pause', S.toTurns(TWO).map((x) => `${x.from}-${x.to}`).join(' ') === '0-1 2-2 3-5 6-6');
t('turn of a word', S.turnOf(S.toTurns(TWO), 4) === 2 && S.turnOf(S.toTurns(TWO), 6) === 3 && S.turnOf([], 0) === -1);
t('word at the playhead', S.wordAtTime(WORDS, 1.2) === 0 && S.wordAtTime(WORDS, 1.9) === 1 && S.wordAtTime(WORDS, 0.2) === -1 && S.wordAtTime(WORDS, 5.2) === 6 && S.wordAtTime(WORDS, 5.6) === -1);
const IX = S.buildIndex(WORDS);
t('index text is plain', IX.text === 'so um i think that this works it really does');
t('search finds a word, any case or punctuation', JSON.stringify(S.findMatches(IX, 'UM,')) === '[{"from":1,"to":1}]');
t('search finds a phrase across words', JSON.stringify(S.findMatches(IX, 'think that')) === '[{"from":3,"to":4}]');
t('search finds part of a word', JSON.stringify(S.findMatches(IX, 'real')) === '[{"from":8,"to":8}]');
t('search with nothing to find', S.findMatches(IX, 'zebra').length === 0 && S.findMatches(IX, '  ').length === 0);
t('every match, in order', S.findMatches(S.buildIndex(W([[0, 1, 'a'], [1, 2, 'the'], [2, 3, 'the'], [3, 4, 'The.']])), 'the').length === 3);
t('next match from a place', S.matchFrom([{ from: 1, to: 1 }, { from: 5, to: 6 }], 3) === 1 && S.matchFrom([{ from: 1, to: 1 }], 9) === 0 && S.matchFrom([], 0) === -1);
t('a text selection becomes whole words', JSON.stringify(S.wordRangeFromChars(IX, 4, 10)) === '{"from":1,"to":3}' && JSON.stringify(S.wordRangeFromChars(IX, 2, 5)) === '{"from":1,"to":1}' && S.wordRangeFromChars(IX, 3, 3) === null);
t('expand to the sentence', JSON.stringify(S.expandToSentence(WORDS, 3, 3)) === '{"from":0,"to":6}' && JSON.stringify(S.expandToSentence(WORDS, 8, 8)) === '{"from":7,"to":9}');
t('a sentence stops at another speaker', JSON.stringify(S.expandToSentence(TWO, 4, 4)) === '{"from":3,"to":5}');
t('context around a suggestion', S.context(WORDS, 1, 1, 2).before === 'So,' && S.context(WORDS, 1, 1, 2).after === 'I think');

// --- clean-up
const UM = { id: 'f1', kind: 'filler', text: 'um,', start: 1.8, end: 2.2, wordIndex: 1, wordCount: 1 };
const PAUSE = { id: 's1', start: 5.02, end: 5.98, cutStart: 5.22, cutEnd: 5.78 };
const TAIL = { id: 's2', start: 8.1, end: 10, cutStart: 8.3, cutEnd: 9.8 };
t('a silence cut leaves the pause, half each side', JSON.stringify(C.silenceCut(PAUSE, 0.4)) === '{"start":5.22,"end":5.78}');
t('with no pause to keep, the margin still stays on each side', JSON.stringify(C.silenceCut(PAUSE, 0)) === '{"start":5.07,"end":5.93}');
t('a silence shorter than the pause to keep is left alone', C.silenceCut(PAUSE, 0.95) === null);
t('nothing is kept outside the take', JSON.stringify(C.silenceCut({ id: 'a', start: 0, end: 2, cutStart: 0, cutEnd: 0 }, 0.4, O)) === '{"start":0,"end":1.8}' && JSON.stringify(C.silenceCut(TAIL, 0.4, O)) === '{"start":8.3,"end":10}');
t('silences longer than', C.longSilences([PAUSE, TAIL], 1.2).length === 1);
const all = C.applySuggestions(WHOLE, WORDS, [TAIL, UM, PAUSE], { ...O, keepPauseSec: 0.4 });
t('apply a set: one cut each', shape(all.doc) === '0-1.6 2.4-5.22 5.78-8.3' && all.places === 3 && near(all.seconds, 3.06));
t('preview totals match and change nothing', C.previewTotals(WHOLE, WORDS, [TAIL, UM, PAUSE], { ...O, keepPauseSec: 0.4 }).places === 3 && shape(WHOLE) === '0-10');
{
  const P = [{ id: 'a', start: 1, end: 2, cutStart: 1, cutEnd: 2 }, { id: 'b', start: 3, end: 4, cutStart: 3, cutEnd: 4 }, { id: 'c', start: 5, end: 6, cutStart: 5, cutEnd: 6 }];
  t('every suggestion ticked at first', C.selectedOf(P, new Set()).length === 3);
  t('an unticked one is left out, order kept', C.selectedOf(P, new Set(['b'])).map((s) => s.id).join() === 'a,c');
  t('an untick of something no longer waiting changes nothing', C.selectedOf(P, new Set(['zz'])).length === 3);
  t('remove button names what it does', C.removeLabel(3, 3, 3) === 'Remove all' && C.removeLabel(2, 2, 3) === 'Remove all 2' && C.removeLabel(1, 3, 3) === 'Remove 1 selected' && C.removeLabel(0, 3, 3) === 'Remove 0 selected');
  const words = W([[0, 1, 'a']]);
  const chosen = C.selectedOf(P, new Set(['b']));
  const made = C.applySuggestions(doc([[0, 10]]), words, chosen, { duration: 10, keepPauseSec: 0 });
  t('remove selected cuts only the ticked ones, as one change', made && made.places === 2 && made.seconds > 1.5 && made.seconds <= 2 && made.doc.clips.some((c) => c.start <= 3 && c.end >= 4), made && shape(made.doc));
}
t('totals in words', C.totalsLabel({ places: 87, seconds: 134 }) === 'Removes 2 min 14 s in 87 places' && C.totalsLabel({ places: 1, seconds: 0.8 }) === 'Removes 0.8 s in 1 place');
t('step names', C.stepLabel([UM], 1) === 'Removed a filler word' && C.stepLabel([PAUSE, TAIL], 2) === 'Removed 2 silences' && C.stepLabel([UM, PAUSE], 2) === 'Removed 2 suggestions');
const am = X.mapWords(WORDS, all.doc);
t('applied suggestions are known', C.isApplied(all.doc, WORDS, am, UM) && C.isApplied(all.doc, WORDS, am, PAUSE) && !C.isApplied(WHOLE, WORDS, X.mapWords(WORDS, WHOLE), UM));
const one = C.restoreSuggestion(all.doc, WORDS, PAUSE, { ...O, keepPauseSec: 0.4 });
t('each is restorable on its own', shape(one) === '0-1.6 2.4-8.3' && shape(C.restoreSuggestion(one, WORDS, UM, O)) === '0-8.3');
t('applying again does nothing', C.applySuggestions(all.doc, WORDS, [UM, PAUSE, TAIL], { ...O, keepPauseSec: 0.4 }) === null);
t('"you know" is removed as two words', shape(C.applySuggestion(doc([[0, 5]]), W([[0, 1, 'well,'], [1.2, 1.5, 'you'], [1.5, 1.9, 'know,'], [2.1, 3, 'fine']]), { id: 'f', kind: 'filler', text: 'you know,', start: 1.2, end: 1.9, wordIndex: 1, wordCount: 2 }, { duration: 5 })) === '0-1.1 2-5');

// --- proof on a whole transcript: no edge inside a word, the margin is kept, restore is exact
function prove(words, duration, label, base = doc([[0, duration]])) {
  const keep = X.DEFAULT_KEEP_SEC;
  let cuts = 0, inside = 0, thin = 0, inexact = 0, zeroGap = 0, minMargin = Infinity;
  const margins = [];
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const ranges = [];
  for (let i = 0; i < words.length; i++) ranges.push([i, i]);
  for (let n = 0; n < Math.min(4000, words.length * 2); n++) { const a = Math.floor(rnd() * words.length); ranges.push([a, Math.min(words.length - 1, a + Math.floor(rnd() * 12))]); }
  for (const [a, b] of ranges) {
    const next = X.deleteWords(base, words, a, b, { duration });
    if (!next) continue;
    cuts++;
    const gap = X.cutsOf(next, duration)[0];
    for (const [edge, side] of [[gap.start, 'start'], [gap.end, 'end']]) {
      // Kept words: everything outside a..b. The edge must not be strictly inside one.
      for (let i = Math.max(0, a - 12); i <= Math.min(words.length - 1, b + 12); i++) {
        if (i >= a && i <= b) continue;
        if (edge > words[i].start + 1e-9 && edge < words[i].end - 1e-9) inside++;
      }
      // The neighbour that has sound: words with no length (real transcripts have runs of them) have nothing to clip.
      let nb = side === 'start' ? a - 1 : b + 1;
      while (nb >= 0 && nb < words.length && words[nb].end <= words[nb].start) nb += side === 'start' ? -1 : 1;
      if (nb < 0 || nb >= words.length) continue;
      const room = side === 'start' ? words[a].start - words[nb].end : words[nb].start - words[b].end;
      const margin = side === 'start' ? edge - words[nb].end : words[nb].start - edge;
      if (room <= 1e-9) zeroGap++;
      if (room >= 0) { margins.push(margin); minMargin = Math.min(minMargin, margin); if (margin < Math.min(keep, room) - 0.0011) thin++; }
    }
    const back = X.restoreWords(next, words, a, b, { duration });
    // Exact clips; when the cut ran across a join between reordered clips, the join itself cannot come back, so the kept time must.
    if (!back || !(same(back, base) || (base.clips.length > 1 && JSON.stringify(X.cutsOf(back, duration)) === JSON.stringify(X.cutsOf(base, duration)) && D.totalLength(back) === D.totalLength(base)))) inexact++;
  }
  margins.sort((x, y) => x - y);
  const withGap = margins.filter((x) => x > 1e-9);
  t(`${label}: no cut edge inside a kept word`, inside === 0, `${cuts} cuts, ${cuts * 2} edges`);
  t(`${label}: the kept side always keeps min(${keep * 1000} ms, the whole gap)`, thin === 0, `edges beside touching words: ${zeroGap}; edges with a gap: ${withGap.length}, smallest margin there ${withGap.length ? Math.round(withGap[0] * 1000) : '-'} ms, median ${withGap.length ? Math.round(withGap[withGap.length >> 1] * 1000) : '-'} ms`);
  t(`${label}: delete then restore returns the exact clips`, inexact === 0, `${cuts} round trips`);
}
const synth = [];
for (let i = 0, at = 0.5; i < 25000; i++) { const len = 0.12 + ((i * 37) % 40) / 100; const gap = [0, 0, 0, 0.02, 0.06, 0.1, 0.4, 1.8][(i * 13) % 8]; synth.push({ start: Math.round(at * 1000) / 1000, end: Math.round((at + len) * 1000) / 1000, text: `w${i}${i % 11 === 0 ? '.' : ''}` }); at += len + gap; }
const started = Date.now();
prove(synth.slice(0, 3000), synth[2999].end + 2, 'synthetic 3k words');
const big = doc([[0, synth[24999].end + 2]]);
const t0 = Date.now();
for (let i = 0; i < 20; i++) X.mapWords(synth, big);
const perMap = (Date.now() - t0) / 20;
t('mapping 25k words is fast', perMap < 25, `${perMap.toFixed(1)} ms each`);
const t1 = Date.now();
const idx = S.buildIndex(synth);
const found = S.findMatches(idx, 'w1234');
t('searching 25k words is fast', Date.now() - t1 < 200 && found.length === 11, `${Date.now() - t1} ms, ${found.length} matches`);
t('turns of 25k words', S.toTurns(synth).reduce((n, x) => n + x.to - x.from + 1, 0) === 25000);
if (process.env.TEXT_CHECK_TRANSCRIPT) {
  for (const file of process.env.TEXT_CHECK_TRANSCRIPT.split(',')) {
    const real = JSON.parse(readFileSync(file, 'utf8'));
    const length = Math.max(real.duration ?? 0, real.words[real.words.length - 1].end);
    const name = `${file.split('/').pop()} (${real.words.length} words)`;
    prove(real.words, length, `real transcript ${name}`);
    // The same take with its second half playing first.
    const mid = real.words[real.words.length >> 1].start;
    if (mid > 1 && length - mid > 1) prove(real.words, length, `reordered ${name}`, doc([[mid, length], [0, mid]]));
  }
}
console.log(`(${Date.now() - started} ms for the proofs)`);

console.log(fail ? `\n${fail} FAILED` : '\nALL PASS');
process.exit(fail ? 1 : 0);
