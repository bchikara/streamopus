// Run: node --experimental-strip-types lib/clips/__checks__/moments.check.mjs
// Moment labels in the review: labels present with counts in a fixed order,
// filter by label, sort by score (AI score over the detector's) or by time,
// and malformed server rows dropped; the score's why chips and the line
// saying what the scores are based on (clip-score-learns).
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
const withWhy = M.readMoments({ a: { ...moments.a, why: ['strong opening', 7, 'x'.repeat(60), 'back-and-forth'] } });
t('why chips read, junk dropped', JSON.stringify(withWhy.a.why) === JSON.stringify(['strong opening', 'back-and-forth']) && JSON.stringify(read.a.why) === '[]');
t('why chips first, detector reasons after, once each', JSON.stringify(M.whyChips({ why: ['strong opening', 'high energy'] }, ['laughter', 'strong opening line', 'marked by host'], 4)) === JSON.stringify(['strong opening', 'high energy', 'laughter', 'marked by host']));
const learned = M.readBasis({ clips: 12, learned: true, needed: 8, notes: ['Strong openings went with better results for you', 3] });
t('basis: learned says how many of your clips', M.basisLine(learned) === 'Scores are tuned to your results: based on 12 of your past clips.' && learned.notes.length === 1);
t('basis: not yet says how many more', /after 5 more posted clips/.test(M.basisLine(M.readBasis({ clips: 3, learned: false, needed: 8, notes: [] }))));
t('basis: none yet, and junk read as none', /learn from your results after 8/.test(M.basisLine(M.readBasis({ clips: 0, learned: false, needed: 8 }))) && M.readBasis({ clips: 'x' }) === null && M.basisLine(null) === '');

// Chat peaks (viral-chat-peaks): read when well formed, lead the chips, one plain line.
const chatRead = M.readMoments({ a: { ...moments.a, chat: { atSec: 40, ratio: 9.3, count: 14 } }, b: { ...moments.b, chat: { atSec: 'x' } } });
t('chat spike read; malformed dropped', chatRead.a.chat?.count === 14 && chatRead.b.chat === undefined);
t('"chat spiked here" leads the chips, once', JSON.stringify(M.whyChips({ why: ['chat spiked here', 'strong opening'], chat: chatRead.a.chat }, [], 4)) === JSON.stringify(['chat spiked here', 'strong opening']));
t('chat line', M.chatLine({ atSec: 40.6, ratio: 9.34, count: 14 }) === 'Chat spiked here: 9.3x its usual rate at 0:40 (14 messages in 10 seconds).');
console.log(fail ? `${fail} failed` : 'ALL PASS');
process.exit(fail ? 1 : 0);
