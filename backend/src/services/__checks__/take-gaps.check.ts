// Standalone check for segments a take is assembled around (services/takeGaps.ts). Pure: no database.
//
//   run (from backend/):  npx tsx src/services/__checks__/take-gaps.check.ts
//
// Asserts: `lost` is only accepted for declared streams and indexes, with sane
// timings, never for every segment of a stream; a missing segment that was not
// declared lost still blocks assembly; the stitch skips exactly the lost ones;
// each hole is reported where it sat on the take's timeline; and the stitcher
// pads a lost middle segment so the track keeps the take's length.

import { gapsOf, indexesToStitch, missingSegmentIndexes, parseLost, stillExpected } from '../takeGaps';
import { gapsBetween } from '../takeStitchService';

let n = 0;
let fail = 0;
const t = (name: string, ok: boolean, extra?: unknown): void => {
  n++;
  if (!ok) fail++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra !== undefined && !ok ? `  ${JSON.stringify(extra)}` : ''}\n`);
};

const streams = { camera: 4, wav: 2 };
const seg = (index: number, startMs: number, durationMs: number) => ({ index, startMs, durationMs });

// Parsing.
t('no lost field: nothing lost', JSON.stringify(parseLost(undefined, streams)) === '{}');
const lost = parseLost({ camera: [seg(2, 600_000, 300_000), seg(1, 300_000, 300_000)] }, streams);
t('lost segments are kept, sorted by index', JSON.stringify(lost?.camera?.map((l) => l.index)) === '[1,2]', lost);
t('an undeclared stream is refused', parseLost({ screen: [seg(0, 0, 10)] }, streams) === null);
t('an index past the declared count is refused', parseLost({ camera: [seg(4, 0, 10)] }, streams) === null);
t('a repeated index is refused', parseLost({ camera: [seg(1, 0, 10), seg(1, 0, 10)] }, streams) === null);
t('a negative or absurd timing is refused', parseLost({ camera: [seg(1, -5, 10)] }, streams) === null && parseLost({ camera: [seg(1, 0, 1e12)] }, streams) === null);
t('every segment of a stream lost is refused (nothing to assemble)', parseLost({ wav: [seg(0, 0, 10), seg(1, 10, 10)] }, streams) === null);
t('not an object: refused', parseLost([1, 2], streams) === null && parseLost('x', streams) === null);

// What blocks assembly.
const missing = missingSegmentIndexes([0, 3], 4);
t('segments 1 and 2 are missing', JSON.stringify(missing) === '[1,2]', missing);
t('missing but declared lost: nothing still expected', stillExpected(missing, lost?.camera).length === 0);
t('missing and only one declared lost: the other still blocks (409)', JSON.stringify(stillExpected(missing, [seg(1, 0, 10)])) === '[2]');
t('nothing lost: every missing segment blocks', JSON.stringify(stillExpected(missing, undefined)) === '[1,2]');

// What is stitched.
t('the stitch skips exactly the lost indexes', JSON.stringify(indexesToStitch(4, lost?.camera)) === '[0,3]');
t('nothing lost: every index is stitched', JSON.stringify(indexesToStitch(3, undefined)) === '[0,1,2]');

// Gap accounting.
const gaps = gapsOf('camera', lost?.camera);
t('each hole is reported with its place on the timeline', JSON.stringify(gaps) === JSON.stringify([
  { stream: 'camera', index: 1, fromSec: 300, toSec: 600 },
  { stream: 'camera', index: 2, fromSec: 600, toSec: 900 },
]), gaps);
t('no lost segments: no gaps', gapsOf('camera', undefined).length === 0);

// The stitcher pads the hole between the segments that remain: 0 (0-300 s) and 3 (900-1200 s).
const probe = (durationSec: number) => ({ path: 'x', durationSec });
const pad = gapsBetween([probe(300), probe(300)], [0, 900_000]);
t('the hole left by segments 1 and 2 is padded to its exact length (600 s)', JSON.stringify(pad) === '[0,600]', pad);
const total = 300 + 600 + 300;
t('so the track keeps the take length (1200 s)', pad.reduce((a, b) => a + b, 0) + 600 === total);

process.stdout.write(`\n${n - fail}/${n} passed\n`);
process.exit(fail ? 1 : 0);
