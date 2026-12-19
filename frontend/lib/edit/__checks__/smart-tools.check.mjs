// Run: node --experimental-strip-types lib/edit/__checks__/smart-tools.check.mjs
// The smart editing tools (lib/edit/smartTools.ts with lib/edit/cleanup.ts):
// clean-up suggestions of two sources placed on the source axis and applied
// through cuts, a reordered clip and a clip at 2x; accept all as one change;
// never cutting into another speaker; shot ticks in edited time; Split at shots.
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const D = await import('../doc.ts');
const C = await import('../cleanup.ts');
const X = await import('../text.ts');
const M = await import('../smartTools.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const doc = (clips, more = {}) => ({ v: 1, format: 'landscape', clips: clips.map(([start, end, speed], i) => ({ id: `k${i}`, start, end, ...(speed ? { speed } : {}) })), people: {}, layouts: [{ id: 'l0', at: 0, kind: 'grid' }], overlays: [], sounds: [], captions: { on: false, style: 'default' }, audio: { loudness: '-16' }, ...more });
const shape = (d) => d.clips.map((c) => `${c.start}-${c.end}${c.speed ? `@${c.speed}` : ''}`).join(' ');
const S = D.SOURCE_STRIDE;
const TAKE = 'a'.repeat(24);
const B = 'b'.repeat(24);
const TAKE_LEN = 60;
const B_LEN = 30;
const w = (start, end, text, speaker = 'Host') => ({ start, end, text, speaker });

// The take: "So, um, I think it works." then 4 s of silence at 10-14, then more words.
const takeWords = [w(1, 1.4, 'So,'), w(1.6, 1.9, 'um,'), w(2.1, 2.3, 'I'), w(2.3, 2.6, 'think'), w(2.6, 2.9, 'it'), w(2.9, 3.3, 'works.'), w(15, 15.5, 'Next'), w(15.5, 16, 'part.')];
// File B: "We, uh, built it." with a guest talking over a host filler at 20 s, silence 5-9, and silence to its end.
const bWords = [w(1, 1.4, 'We,', 'Guest'), w(1.6, 1.9, 'uh,', 'Guest'), w(2.1, 2.5, 'built', 'Guest'), w(2.5, 2.9, 'it.', 'Guest'), w(19.8, 20.4, 'yes', 'Guest'), w(20, 20.3, 'um,', 'Host'), w(20.5, 21, 'right.', 'Host')];
// The combined list the transcript shows (captions/takeWords.ts combineWords): the take, then B at its slot.
const words = [...takeWords, ...bWords.map((x) => ({ ...x, start: x.start + S, end: x.end + S }))];
const parts = [{ id: TAKE, from: 0, count: takeWords.length }, { id: B, from: takeWords.length, count: bWords.length }];
const refs = [{ id: B, at: S, dur: B_LEN }];

const main = {
  fillers: [{ id: 'f-1', kind: 'filler', text: 'um,', start: 1.6, end: 1.9, speaker: 'Host', wordIndex: 1, wordCount: 1 }],
  silences: [{ id: 's-10000', start: 10, end: 14, cutStart: 10, cutEnd: 14 }, { id: 's-56000', start: 56, end: 60, cutStart: 56, cutEnd: 60 }],
  boring: [{ id: 'b-10000', start: 10, end: 14, cutStart: 10, cutEnd: 14 }], boringState: 'ready', fillersSupported: true, silencesSupported: true,
};
const added = [{
  id: B,
  fillers: [
    { id: 'f-1', kind: 'filler', text: 'uh,', start: 1.6, end: 1.9, speaker: 'Guest', wordIndex: 1, wordCount: 1 },
    // A filler the server would not send (it drops crosstalk), sent here to check the cut still never reaches the guest's word.
    { id: 'f-5', kind: 'filler', text: 'um,', start: 20, end: 20.3, speaker: 'Host', wordIndex: 5, wordCount: 1 },
    // A stale index (the transcript changed since): left out.
    { id: 'f-9', kind: 'filler', text: 'old', start: 7, end: 7.2, wordIndex: 3, wordCount: 1 },
  ],
  silences: [{ id: 's-5000', start: 5, end: 9, cutStart: 5, cutEnd: 9 }, { id: 's-26000', start: 26, end: 30, cutStart: 26, cutEnd: 30 }],
  boring: [], boringState: 'preparing', fillersSupported: true, silencesSupported: true,
}];

const placed = M.placeFound(main, added, { mainId: TAKE, duration: TAKE_LEN, refs, parts, words });
t('fillers of both sources, the stale one left out', placed.fillers.length === 3, JSON.stringify(placed.fillers.map((f) => [f.start, f.wordIndex])));
const bUh = placed.fillers.find((f) => f.text === 'uh,');
t('a source\'s filler moves to its slot and its words', bUh.start === S + 1.6 && bUh.wordIndex === takeWords.length + 1 && words[bUh.wordIndex].text === 'uh,');
t('ids stay apart across sources', new Set([...placed.fillers, ...placed.silences].map((x) => x.id)).size === placed.fillers.length + placed.silences.length);
t('silences of both sources, in source-axis order', placed.silences.map((s) => s.start).join(' ') === `10 56 ${S + 5} ${S + 26}`);
t('a silence at a source\'s end knows it', placed.silences[3].edgeEnd === true && placed.silences[2].edgeEnd === false);
t('the picture is still being read for one source: preparing', placed.boringState === 'preparing');

// The edit: B first at 2x (0-15 edited), then the take with 20-30 cut (15-65 edited).
const edit = doc([[S, S + B_LEN, 2], [0, 20], [30, 60]], { sources: refs });
const opts = { duration: TAKE_LEN, keepPauseSec: 0.4 };
const all = [...placed.fillers, ...placed.silences];
const before = D.totalLength(edit);
const done = C.applySuggestions(edit, words, all, opts);
// The host's "um" sits wholly inside the guest's "yes": there is nothing of it to cut without cutting the guest.
t('accept all is one document change; the filler under the guest stays', done && done.places === all.length - 1 && done.doc !== edit, done && `${done.places} of ${all.length}`);
t('the undo step names what it did', C.stepLabel(all, done.places) === `Removed ${all.length - 1} suggestions` && C.stepLabel(placed.silences, 4) === 'Removed 4 silences');
const map = X.mapWords(words, done.doc);
t('both sources\' fillers are out', map.state[1] === X.REMOVED && map.state[takeWords.length + 1] === X.REMOVED);
t('the guest talking over the host filler is never cut', map.state[takeWords.length + 4] === X.KEPT, `state ${map.state[takeWords.length + 4]}`);
t('every other word is kept', [0, 2, 3, 4, 5, 6, 7].every((i) => map.state[i] === X.KEPT) && [0, 2, 3, 6].every((i) => map.state[takeWords.length + i] === X.KEPT));
t('B keeps its play order first and its speed', done.doc.clips[0].start >= S && done.doc.clips.filter((c) => c.start >= S).every((c) => c.speed === 2));
const bSilence = done.doc.clips.filter((c) => c.start >= S);
t('B\'s silence is cut leaving the pause, its end silence cut to its end', bSilence.some((c) => Math.abs(c.end - (S + 5.2)) < 0.01) && bSilence.some((c) => Math.abs(c.start - (S + 8.8)) < 0.01) && bSilence.every((c) => c.end <= S + 26.2 + 0.001), shape(done.doc));
t('the take\'s silence at its end goes to its end', !done.doc.clips.some((c) => c.start < S && c.end > 56.3));
t('time saved counts the speed', done.seconds > 0 && Math.abs(before - D.totalLength(done.doc) - done.seconds) < 0.002 && done.seconds < 14, `${done.seconds}`);
t('every removed suggestion reads as applied, the one under the guest does not', all.filter((s) => !C.isApplied(done.doc, words, map, s, opts)).map((s) => s.text).join() === 'um,' && C.isApplied(done.doc, words, map, placed.fillers[0], opts));
const back = C.restoreSuggestion(done.doc, words, placed.silences[2], opts);
t('one suggestion can come back on its own', back && X.mapWords(words, back).state.length === words.length && back.clips.some((c) => c.start <= S + 6 && c.end >= S + 8));
t('restore names it', C.restoreLabel(placed.silences[2]) === 'Restored a silence' && C.restoreLabel({ ...placed.fillers[0], kind: 'retake' }) === 'Restored a retake' && C.restoreLabel({ ...main.boring[0] }) === 'Restored a long pause');

// Long pauses: Remove takes all of it, Shorten leaves a beat.
const pause = M.placeFound(main, [], { mainId: TAKE, duration: TAKE_LEN, refs: [], parts, words }).boring[0];
const plain = doc([[0, 60]]);
const gone = C.applySuggestion(plain, words, pause, { duration: TAKE_LEN, keepPauseSec: 0 });
const short = C.applySuggestion(plain, words, pause, { duration: TAKE_LEN, keepPauseSec: 1 });
t('remove a long pause: all of it but the 50 ms kept beside each word', Math.abs(D.totalLength(gone) - (60 - 4 + 0.1)) < 0.011, `${D.totalLength(gone)}`);
t('shorten a long pause: one second left', Math.abs(D.totalLength(short) - 57) < 0.001, `${D.totalLength(short)}`);
t('a long pause counts as one in the undo step', C.stepLabel([pause], 1) === 'Removed a long pause');

// Shot ticks: B changes shot at 10 s and 20 s of its own time, the take at 25 s and 40 s.
const shots = new Map([[null, [25, 40]], [B, [10, 20]]]);
const ticks = M.shotTicks(edit, shots);
// B at 2x fills 0-15: its shots at 5 and 10. The take starts at 15 with 0-20, then 30-60 from 35: 25 s was cut, 40 s is at 45.
t('ticks in edited time through speed, order and cuts', ticks.join(' ') === '5 10 45', ticks.join(' '));
t('a shot change on a join already there is no tick', M.shotTicks(doc([[0, 25], [25, 60]]), new Map([[null, [25]]])).length === 0);
t('a source no longer in the edit has no ticks', M.shotTicks(doc([[0, 60]]), new Map([[B, [3]]])).length === 0);
const split = M.splitAtShots(edit, ticks, 0, 15);
t('split at shots on the B clip: two splits, one change', split && split.count === 2 && shape(split.doc) === `${S}-${S + 10}@2 ${S + 10}-${S + 20}@2 ${S + 20}-${S + 30}@2 0-20 30-60`, split && shape(split.doc));
t('nothing moves in edited time', split && D.totalLength(split.doc) === D.totalLength(edit));
t('split on a stretch takes only what is inside', M.splitAtShots(edit, ticks, 8, 50)?.count === 2);
t('nothing inside: null', M.splitAtShots(edit, ticks, 11, 40) === null);

console.log(fail ? `${fail} FAILED` : 'ALL PASS');
process.exit(fail ? 1 : 0);
