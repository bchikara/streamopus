// Run: node --experimental-strip-types lib/clips/__checks__/auto-frame.check.mjs
// The review's Auto-frame faces path (lib/clips/autoFrame.ts): the same straight lines between keys
// the renderer writes (backend utils/autoFrame frameAt, services/clipAutoFrame/filter.ts), with the
// numbers the backend check (utils/__checks__/auto-frame.check.ts) uses; when the review looks again;
// and the status line.
const A = await import('../autoFrame.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const near = (a, b, e = 1e-6) => Math.abs(a - b) <= e;

const keys = [[0, 0.2, 0.5], [1.5, 0.2, 0.5], [2.1, 0.8, 0.35], [6, 0.71, 0.6]];
t('held before the first key', near(A.frameAt(keys, -1).x, 0.2));
t('held after the last key', near(A.frameAt(keys, 9).x, 0.71) && near(A.frameAt(keys, 9).y, 0.6));
t('holds still between equal keys', near(A.frameAt(keys, 1).x, 0.2));
t('a straight line mid-move', near(A.frameAt(keys, 1.8).x, 0.5) && near(A.frameAt(keys, 1.8).y, 0.425), JSON.stringify(A.frameAt(keys, 1.8)));
t('moves on both axes', near(A.frameAt(keys, 4.05).y, 0.475), JSON.stringify(A.frameAt(keys, 4.05)));
t('no keys: nothing to apply', A.frameAt([], 3) === null);
// The backend check's clip-time case: keys [[10,0.2,0.5],[12,0.6,0.5]] at 11 is 0.4.
t('same number as the backend clip-time check', near(A.frameAt([[10, 0.2, 0.5], [12, 0.6, 0.5], [20, 0.6, 0.4]], 11).x, 0.4));

t('covers a range inside the window', A.covers({ window: { startSec: 8, endSec: 32 } }, { startSec: 10, endSec: 30 }));
t('a longer range is looked at again', !A.covers({ window: { startSec: 8, endSec: 32 } }, { startSec: 10, endSec: 40 }));
t('nothing looked at yet', !A.covers(null, { startSec: 0, endSec: 5 }));

const found = { found: true, engine: 'faces', window: { startSec: 0, endSec: 5 }, keys: {} };
t('off note', A.autoFrameNote(false, false, null, false).startsWith('Off'));
t('busy note', A.autoFrameNote(true, true, found, false) === 'Looking for faces in this clip.');
t('none found falls back', A.autoFrameNote(true, false, { ...found, found: false }, false).includes('stays as set'));
t('speaker note', A.autoFrameNote(true, false, found, true).includes('whoever is talking'));

console.log(fail ? `\n${fail} FAILED` : '\nall ok');
process.exit(fail ? 1 : 0);
