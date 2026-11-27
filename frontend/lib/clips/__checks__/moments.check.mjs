// Run: node --experimental-strip-types lib/clips/__checks__/moments.check.mjs
// Moment labels in the review: labels present with counts in a fixed order,
// filter by label, sort by score (AI score over the detector's) or by time,
// and malformed server rows dropped.
const M = await import('../moments.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };

const items = [
  { id: 'a', startSec: 50, score: 40 },
  { id: 'b', startSec: 10, score: 70 },
  { id: 'c', startSec: 30, score: 55 },
  { id: 'd', startSec: 5, score: 20 },
];
const moments = {
  a: { label: 'laugh', score: 92, reason: 'Big laugh.', source: 'ai' },
  b: { label: 'insight', score: 70, reason: 'Says "the key is"', source: 'transcript' },
  c: { label: 'laugh', score: 55, reason: 'Laughter in the transcript', source: 'transcript' },
};
const id = (x) => x;
const ids = (list) => list.map((x) => x.id).join('');

t('labels present, fixed order, counted', JSON.stringify(M.labelsIn(items.map((x) => x.id), moments)) === JSON.stringify([{ label: 'insight', count: 1 }, { label: 'laugh', count: 2 }]));
t('sort by score uses the AI score', ids(M.arrange(items, id, moments, 'all', 'score')) === 'abcd');
t('sort by time', ids(M.arrange(items, id, moments, 'all', 'time')) === 'dbca');
t('filter by label', ids(M.arrange(items, id, moments, 'laugh', 'score')) === 'ac');
t('filter drops unlabelled', !M.arrange(items, id, moments, 'insight', 'time').some((x) => x.id === 'd'));
t('time sorts by take first', ids(M.arrange([{ id: 'x', startSec: 1, score: 1, takeIndex: 2 }, { id: 'y', startSec: 90, score: 1, takeIndex: 1 }], id, {}, 'all', 'time')) === 'yx');
const read = M.readMoments({ a: moments.a, bad: { label: 'laugh' }, odd: { label: 'nope', score: 3, source: 'transcript', reason: 1 } });
t('malformed rows dropped, unknown label read as none', Object.keys(read).join() === 'a,odd' && read.odd.label === null && read.odd.reason === '');
t('names for every label', M.MOMENT_LABELS.every((l) => typeof M.LABEL_NAMES[l] === 'string'));

console.log(fail ? `${fail} failed` : 'ALL PASS');
process.exit(fail ? 1 : 0);
