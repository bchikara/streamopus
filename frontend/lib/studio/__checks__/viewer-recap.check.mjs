// Run: node --experimental-strip-types lib/studio/__checks__/viewer-recap.check.mjs
// Viewer numbers (lib/studio/viewers.ts): parsing the live push and the recap, words, the chart line.
import { linePath, parseLiveViewers, parseRecaps, statNumber, watchingText, watchTimeText } from '../viewers.ts';
let fail = 0;
const t = (name, got, want) => { const g = JSON.stringify(got), w = JSON.stringify(want); if (g !== w) { fail++; console.log('FAIL', name, 'got', g, 'want', w); } else console.log('ok  ', name); };

t('junk is not a count', parseLiveViewers(null), null);
t('live push parsed', parseLiveViewers({ sessionId: 's', live: true, total: 12, dests: [{ key: 'youtube', label: 'YouTube', status: 'counting', n: 10 }, { key: 'x', status: 'weird', n: 'no' }, { nope: 1 }] }),
  { sessionId: 's', live: true, total: 12, dests: [{ key: 'youtube', label: 'YouTube', status: 'counting', n: 10 }, { key: 'x', label: 'x', status: 'unsupported', n: null }] });
const recaps = parseRecaps([
  { startedAt: '2026-11-27T10:00:00Z', endedAt: '2026-11-27T11:00:00Z', dests: [{ key: 'cue-watch', label: 'Cue watch page', status: 'counting', summary: { avg: 3.5, peak: 9, peakAt: 600000, watchSec: 7200, unique: 14 }, points: [{ at: 0, n: 1 }, { at: 'x', n: 2 }, { at: 30000, n: -1 }] }] },
  { endedAt: 'no start' },
]);
t('recap rows with a start only', recaps.length, 1);
t('bad points dropped', recaps[0].dests[0].points, [{ at: 0, n: 1 }]);
t('summary kept', recaps[0].dests[0].summary.unique, 14);
t('watching words', [watchingText(1), watchingText(1234), watchingText(25000)], ['1 watching', '1.2K watching', '25K watching']);
t('watch time words', [watchTimeText(20), watchTimeText(45 * 60), watchTimeText(200 * 60), watchTimeText(120 * 60)], ['under a minute', 'about 45 min', 'about 3 h 20 min', 'about 2 h']);
t('stat numbers', [statNumber(3.5), statNumber(12.4), statNumber(4)], ['3.5', '12', '4']);
t('empty line', linePath([], 1000, 100, 40), '');
t('one point is a flat line', linePath([{ at: 0, n: 5 }], 1000, 100, 40), 'M0 0.0 H100');
t('line spans the box', linePath([{ at: 0, n: 0 }, { at: 500, n: 10 }, { at: 1000, n: 5 }], 1000, 100, 40), 'M0.0 40.0 L50.0 0.0 L100.0 20.0');

console.log(fail ? `\n${fail} failed` : '\nall passed');
process.exit(fail ? 1 : 0);
