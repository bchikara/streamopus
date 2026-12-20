// Run: node --experimental-strip-types lib/clips/__checks__/keep-many.check.mjs
// Keep all / Keep top N on moments and the kept set carried into Drip clips.
const K = await import('../keepMany.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };

const sorted = [
  { id: 'a', status: 'suggested' },
  { id: 'b', status: 'ready' },
  { id: 'c', status: 'suggested', kind: 'audiogram' },
  { id: 'd', status: 'suggested' },
  { id: 'e', status: 'discarded' },
  { id: 'f', status: 'suggested' },
];

t('top 2 takes the best two still waiting', JSON.stringify(K.pickToKeep(sorted, 2)) === '["a","d"]');
t('all takes every waiting cut, skipping audiograms, kept and skipped', JSON.stringify(K.pickToKeep(sorted, 'all')) === '["a","d","f"]');
t('more than there are is all of them', K.pickToKeep(sorted, 10).length === 3);
t('zero or negative keeps nothing', K.pickToKeep(sorted, 0).length === 0 && K.pickToKeep(sorted, -3).length === 0);
const many = Array.from({ length: 50 }, (_, i) => ({ id: `m${i}`, status: 'suggested' }));
t('never more than KEEP_MAX in one go', K.pickToKeep(many, 'all').length === K.KEEP_MAX);
t('canKeep only for waiting cuts', K.canKeep({ id: 'x', status: 'suggested' }) && !K.canKeep({ id: 'x', status: 'rendering' }) && !K.canKeep({ id: 'x', status: 'suggested', kind: 'audiogram' }));

const all = [
  { id: 'a', status: 'ready' }, { id: 'd', status: 'rendering' }, { id: 'f', status: 'error' }, { id: 'g', status: 'queued' },
];
const s = K.keptState(['a', 'd', 'f', 'g', 'gone'], all);
t('kept state splits ready, cutting and failed', JSON.stringify(s) === '{"ready":["a"],"cutting":2,"failed":1}', JSON.stringify(s));
t('kept line', K.keptLine(s) === '3 kept, 2 still cutting, 1 could not be cut.', K.keptLine(s));
t('kept line, all ready', K.keptLine({ ready: ['a', 'b'], cutting: 0, failed: 0 }) === '2 kept.');
t('kept line empty when nothing kept', K.keptLine({ ready: [], cutting: 0, failed: 0 }) === '');

const clips = [{ id: 'x' }, { id: 'a' }, { id: 'y' }, { id: 'b' }];
const p = K.preselected(clips, ['b', 'a', 'missing', 'b']);
t('carried clips ticked in kept order, unknown and repeats dropped', JSON.stringify(p.picked) === '["b","a"]', JSON.stringify(p.picked));
t('carried clips listed first, the rest keep their order', p.list.map((c) => c.id).join('') === 'baxy', p.list.map((c) => c.id).join(''));
t('nothing carried leaves the list as it is', K.preselected(clips, []).list.map((c) => c.id).join('') === 'xayb');

console.log(fail ? `\n${fail} FAILED` : '\nall passed');
process.exit(fail ? 1 : 0);
