// Standalone check for review comment anchors through cuts (utils/reviewAnchor.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/review-anchor.check.ts
//
// Asserts: a comment anchored to SOURCE time moves left when something before it is cut, stays put when the
// cut is after it, reads "cut" when its moment is removed, "media-removed" when its added source left the edit;
// ranges shrink to what is left; speed changes and reordering are followed; an export's time maps to the source
// and back through its own document and range offset.

import { SOURCE_STRIDE } from '../editSchema';
import { editedToSource, mediaPresent, placeAnchor, sourceToEdited, type AnchorDoc } from '../reviewAnchor';

let failed = 0;
let passed = 0;
const t = (name: string, ok: boolean): void => {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}\n`);
};
const near = (a: number | null | undefined, b: number) => typeof a === 'number' && Math.abs(a - b) < 1e-3;
const doc = (clips: Array<[number, number, number?]>, sources?: AnchorDoc['sources']): AnchorDoc =>
  ({ clips: clips.map(([start, end, speed]) => ({ start, end, ...(speed ? { speed } : {}) })), ...(sources ? { sources } : {}) });

const whole = doc([[0, 100]]);
t('untouched: same place', near(sourceToEdited(whole, 42), 42));
const cutBefore = doc([[0, 10], [20, 100]]);
t('cut before: moves left by the cut', near(sourceToEdited(cutBefore, 42), 32));
t('cut after: stays', near(sourceToEdited(doc([[0, 50], [60, 100]]), 42), 42));
t('moment cut: null', sourceToEdited(cutBefore, 15) === null);
const p1 = placeAnchor(cutBefore, 15);
t('placement of a cut moment', p1.state === 'cut');
const p2 = placeAnchor(cutBefore, 42);
t('placement follows the cut', p2.state === 'placed' && near(p2.at, 32));

const range = placeAnchor(cutBefore, 5, 30);
t('range over a cut shrinks to what is left', range.state === 'placed' && near(range.at, 5) && near(range.end, 20));
const rangeStartCut = placeAnchor(cutBefore, 12, 30);
t('range whose start is cut starts where it is seen again', rangeStartCut.state === 'placed' && near(rangeStartCut.at, 10) && near(rangeStartCut.end, 20));
t('range wholly cut', placeAnchor(cutBefore, 11, 19).state === 'cut');

const fast = doc([[0, 10], [10, 30, 2], [30, 100]]);
t('after a 2x clip: 10 s shorter', near(sourceToEdited(fast, 50), 40));
t('inside a 2x clip', near(sourceToEdited(fast, 20), 15));

const reordered = doc([[50, 100], [0, 50]]);
t('reordered: second half first', near(sourceToEdited(reordered, 60), 10) && near(sourceToEdited(reordered, 10), 60));

const slot = SOURCE_STRIDE;
const withSource = doc([[0, 20], [slot, slot + 10]], [{ id: 'r2', at: slot, dur: 30 }]);
t('added source present', mediaPresent(withSource, slot + 5));
t('take always present', mediaPresent(withSource, 5));
t('comment on added source placed', (() => { const p = placeAnchor(withSource, slot + 5); return p.state === 'placed' && near(p.at, 25); })());
const sourceGone = doc([[0, 20]], []);
t('added source removed: media-removed', placeAnchor(sourceGone, slot + 5).state === 'media-removed');

// An export of the part from 10 s to 40 s of the edit: file time 5 is edit time 15.
const exp = cutBefore;
const src = editedToSource(exp, 5 + 10);
t('export time to source', near(src, 25));
const back = placeAnchor(exp, src, undefined, 10);
t('and back onto the file', back.state === 'placed' && near(back.at, 5));
t('repeat clips do not own the moment', sourceToEdited({ clips: [{ start: 0, end: 10, repeat: true }, { start: 0, end: 10 }] }, 5) === 15);

process.stdout.write(`${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
