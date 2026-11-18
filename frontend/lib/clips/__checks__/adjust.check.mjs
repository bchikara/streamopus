// Run: node --experimental-strip-types lib/clips/__checks__/adjust.check.mjs
// The review sheet's pure rules: word, sentence and fine moves stay inside the
// limits and on word edges; the crop frame matches the renderer's sums.
const A = await import('../adjust.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const near = (a, b, e = 1e-6) => Math.abs(a - b) < e;

// "So here is why." (1.0-3.3)  "Nobody talks about it." (4.0-6.1)  "Then it ends!" (7.0-8.4)  "After." (9.0-9.5)
const W = [
  ['So', 1.0, 1.4], ['here', 1.5, 2.0], ['is', 2.1, 2.6], ['why.', 2.7, 3.3],
  ['Nobody', 4.0, 4.5], ['talks', 4.6, 5.0], ['about', 5.1, 5.5], ['it.', 5.6, 6.1],
  ['Then', 7.0, 7.4], ['it', 7.5, 7.7], ['ends!', 7.8, 8.4], ['After.', 9.0, 9.5],
].map(([text, start, end]) => ({ text, start, end }));
const L = { minSec: 3, maxSec: 180, takeSec: 10 };
const R = { startSec: 1.5, endSec: 6.1 };

t('start one word earlier lands on a word start', A.nudgeWord(W, R, 'start', -1, L)?.startSec === 1.0);
t('start one word later', A.nudgeWord(W, R, 'start', 1, L)?.startSec === 2.1);
t('end one word later lands on a word end', A.nudgeWord(W, R, 'end', 1, L)?.endSec === 7.4);
t('end one word earlier', A.nudgeWord(W, R, 'end', -1, L)?.endSec === 5.5);
t('moving the start leaves the end alone', A.nudgeWord(W, R, 'start', -1, L)?.endSec === 6.1);
t('no word before the first one', A.nudgeWord(W, { startSec: 1.0, endSec: 6.1 }, 'start', -1, L) === null);
t('no word after the last one', A.nudgeWord(W, { startSec: 4.0, endSec: 9.5 }, 'end', 1, L) === null);
t('a word move that makes the clip too short is refused', A.nudgeWord(W, { startSec: 1.5, endSec: 4.5 }, 'start', 1, L) === null);
t('a word move past the longest clip is refused', A.nudgeWord(W, R, 'end', 1, { ...L, maxSec: 5 }) === null);
t('an off-word start steps to the next word start', A.nudgeWord(W, { startSec: 1.72, endSec: 6.1 }, 'start', 1, L)?.startSec === 2.1);

t('fine step moves a tenth of a second', near(A.nudgeFine(R, 'end', 1, L).endSec, 6.2) && near(A.nudgeFine(R, 'start', -1, L).startSec, 1.4));
t('fine step stops at the start of the take', A.nudgeFine({ startSec: 0, endSec: 5 }, 'start', -1, L) === null);
t('fine step stops at the end of the take', A.nudgeFine({ startSec: 5, endSec: 10 }, 'end', 1, L) === null);
t('fine step is held to the end of the take', A.nudgeFine({ startSec: 5, endSec: 9.95 }, 'end', 1, L)?.endSec === 10);
t('fine step stops at the shortest clip', A.nudgeFine({ startSec: 2, endSec: 5 }, 'end', -1, L) === null && A.nudgeFine({ startSec: 2, endSec: 5 }, 'start', 1, L) === null);
t('fine step works when the take length is unknown', near(A.nudgeFine({ startSec: 5, endSec: 10 }, 'end', 1, { ...L, takeSec: 0 }).endSec, 10.1));

t('finish the sentence from mid-sentence', A.toSentence(W, { startSec: 1.0, endSec: 5.0 }, 'end', L)?.endSec === 6.1);
t('pressed again it takes in the next sentence', A.toSentence(W, R, 'end', L)?.endSec === 8.4);
t('start goes back to where the sentence begins', A.toSentence(W, { startSec: 5.1, endSec: 9.5 }, 'start', L)?.startSec === 4.0);
t('from a sentence start it takes in the one before', A.toSentence(W, { startSec: 4.0, endSec: 9.5 }, 'start', L)?.startSec === 1.0);
t('no sentence after the last', A.toSentence(W, { startSec: 4.0, endSec: 9.5 }, 'end', L) === null);
t('no sentence before the first', A.toSentence(W, { startSec: 1.0, endSec: 6.1 }, 'start', L) === null);

t('snap: start to nearest word start, end to nearest word end', A.snapToWord(W, 4.12, 'start') === 4.0 && A.snapToWord(W, 5.95, 'end') === 6.1);
t('snap: left alone in a pause', A.snapToWord(W, 3.7, 'end') === 3.7);
t('set start at the playhead snaps to the word', A.setEdgeAt(W, R, 'start', 2.18, L)?.startSec === 2.1);
t('set end at the playhead snaps to the word', A.setEdgeAt(W, { startSec: 1.0, endSec: 8.4 }, 'end', 6.0, L)?.endSec === 6.1);
t('set end too close to the start is refused', A.setEdgeAt(W, R, 'end', 2.0, L) === null);
t('setting an edge where it already is changes nothing', A.setEdgeAt(W, R, 'end', 6.1, L) === null);

t('rangeProblem: fine range', A.rangeProblem(R, L) === null);
t('rangeProblem: too short, too long, past the take', Boolean(A.rangeProblem({ startSec: 1, endSec: 2 }, L)) && Boolean(A.rangeProblem({ startSec: 0, endSec: 9 }, { ...L, maxSec: 5 })) && Boolean(A.rangeProblem({ startSec: 5, endSec: 11 }, L)));

t('words are placed before, in and after the clip', A.wordPlace(W[0], R) === 'before' && A.wordPlace(W[1], R) === 'in' && A.wordPlace(W[7], R) === 'in' && A.wordPlace(W[8], R) === 'after');
t('wordsAround keeps a little either side', A.wordsAround(W, { startSec: 4.0, endSec: 6.1 }, 1).map((w) => w.text).join(' ') === 'why. Nobody talks about it. Then');
t('wordAt finds the word being said', A.wordAt(W, 4.7) === 5 && A.wordAt(W, 3.6) === -1);
t('wordAt: at a word boundary it is the word that starts, not the one that ended', A.wordAt([{ text: 'a', start: 1, end: 2 }, { text: 'b', start: 2, end: 3 }], 2) === 1);

const f0 = A.cropFrame(1920, 1080, 0), f5 = A.cropFrame(1920, 1080, 0.5), f1 = A.cropFrame(1920, 1080, 1);
t('1920x1080 to 9:16: frame is 607.5 px wide and full height', near(f5.width * 1920, 607.5) && f5.height === 1 && f5.top === 0);
t('left, centre, right: x offsets 0, 656.25, 1312.5 px', f0.left === 0 && near(f5.left * 1920, 656.25) && near(f1.left * 1920, 1312.5));
t('the frame never leaves the picture', [0, 0.3, 1, 7, -2].every((p) => { const f = A.cropFrame(1280, 720, p); return f.left >= 0 && f.left + f.width <= 1 + 1e-9; }));
const tall = A.cropFrame(640, 1280, 0.2);
t('a source narrower than 9:16 keeps its full width and trims height', tall.width === 1 && tall.left === 0 && near(tall.height * 1280, 640 * 16 / 9) && near(tall.top, (1 - tall.height) / 2));
t('unknown size: whole picture', A.cropFrame(0, 0, 0.5).width === 1);
t('canMoveCrop: landscape yes, portrait and unknown no', A.canMoveCrop(1920, 1080) && !A.canMoveCrop(1080, 1920) && !A.canMoveCrop(0, 0));
t('pointer in the middle is the centre', A.positionFromPointer(0.5, f5.width) === 0.5);
t('pointer at the edges clamps to left and right', A.positionFromPointer(0, f5.width) === 0 && A.positionFromPointer(1, f5.width) === 1);
t('pointer round trip: frame centred under the pointer', (() => { const p = A.positionFromPointer(0.4, f5.width); const f = A.cropFrame(1920, 1080, p); return near(f.left + f.width / 2, 0.4, 1e-3); })());
t('no slack: position stays centred', A.positionFromPointer(0.9, 1) === 0.5);

t('stamp shows tenths', A.stamp(65.34) === '1:05.3' && A.stamp(0) === '0:00.0' && A.stamp(59.96) === '0:59.9');
t('lengthLabel', A.lengthLabel(29.44) === '29.4 sec' && A.lengthLabel(72) === '1 min 12 sec');
process.exit(fail ? 1 : 0);
