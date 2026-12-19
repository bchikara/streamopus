/**
 * Word corrections merged word by word (utils/wordMerge.ts, collab-coediting
 * phase 2) and the save-log ranges (utils/cutRanges.ts).
 *
 *   run (from backend/):  npx tsx src/utils/__checks__/word-merge.check.ts
 */
import { mergeWordChanges, wordUpdate } from '../wordMerge';
import { cutRanges } from '../cutRanges';

let failed = 0;
const t = (name: string, ok: boolean, detail?: unknown): void => {
  if (!ok) { failed++; process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`); }
};
const J = JSON.stringify;

const words = [{ text: 'hello' }, { text: 'wrld', original: 'werld' }, { text: 'again' }];
const m = mergeWordChanges(words, [{ i: 0, from: 'hello', to: 'Hello' }, { i: 1, from: 'werld', to: 'world' }, { i: 2, from: 'again', to: 'again' }]);
t('a word still showing what the editor saw takes the change', J(m.apply) === J([{ i: 0, text: 'Hello', original: 'hello' }]), m.apply);
t('a word someone else changed first keeps theirs and is told', J(m.skipped) === J([{ i: 1, text: 'wrld', original: 'werld' }]), m.skipped);
t('a word already saying it needs nothing', J(m.same) === J([{ i: 2, text: 'again' }]), m.same);
const back = mergeWordChanges(words, [{ i: 1, from: 'wrld', to: 'werld' }]);
t('correcting back to the first text clears original', J(back.apply) === J([{ i: 1, text: 'werld' }]), back.apply);
t('the update unsets original then', J(wordUpdate(back.apply)) === J({ $set: { 'words.1.text': 'werld' }, $unset: { 'words.1.original': '' } }));
const dup = mergeWordChanges(words, [{ i: 0, from: 'hello', to: 'A' }, { i: 0, from: 'hello', to: 'B' }, { i: 9, from: 'x', to: 'y' }]);
t('one change per word, missing words ignored', dup.apply.length === 1 && dup.apply[0].text === 'A' && dup.skipped.length === 0);

const r = cutRanges([{ start: 0, end: 20 }], [{ start: 0, end: 4 }, { start: 6, end: 20 }, { start: 30, end: 30, hold: 2 }]);
t('cut ranges from the clips before and after', J(r) === J({ cut: [{ from: 4, to: 6 }], restored: [] }), r);
const rr = cutRanges([{ start: 0, end: 4 }, { start: 6, end: 10 }], [{ start: 0, end: 10 }, { start: 2, end: 3, repeat: true }]);
t('restores read, repeats ignored', J(rr) === J({ cut: [], restored: [{ from: 4, to: 6 }] }), rr);
t('junk clips are ignored', J(cutRanges('x', [{ start: 'a' }])) === J({ cut: [], restored: [] }));

process.stdout.write(`word-merge: ${failed ? `${failed} failed` : 'all passed'}\n`);
process.exit(failed ? 1 : 0);
