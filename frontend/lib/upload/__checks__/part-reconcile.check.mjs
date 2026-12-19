// Run: node --experimental-strip-types lib/upload/__checks__/part-reconcile.check.mjs
// A recovered segment sends only the parts the server does not hold (lib/upload/partReconcile.ts): never a part twice,
// never from 0 again, nothing at all for a segment the server finished.
import { serverPartsDone } from '../partReconcile.ts';

let fail = 0;
const t = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fail++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${ok ? '' : `  got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}\n`);
};
const P = 8; // part size (bytes) for the check
const parts = (...sizes) => sizes.map((size, i) => ({ partNumber: i + 1, size }));

t('nothing on the server: start at part 1', serverPartsDone({ status: 'uploading', parts: [] }, P, 20), { done: false, partsDone: 0 });
t('two full parts held: the third is next', serverPartsDone({ status: 'uploading', parts: parts(8, 8) }, P, 20), { done: false, partsDone: 2 });
t('the part in flight landed (response lost): it is not sent again', serverPartsDone({ status: 'uploading', parts: parts(8, 8, 4) }, P, 20), { done: false, partsDone: 3 });
t('a finished segment needs no part', serverPartsDone({ status: 'completed', parts: [] }, P, 20), { done: true, partsDone: 3 });
t('a hole: only the run from part 1 counts', serverPartsDone({ status: 'uploading', parts: [{ partNumber: 1, size: 8 }, { partNumber: 3, size: 4 }] }, P, 20), { done: false, partsDone: 1 });
t('a short part that is not the last is sent again', serverPartsDone({ status: 'uploading', parts: parts(8, 5) }, P, 20), { done: false, partsDone: 1 });
t('an exact multiple: the last full part ends the segment', serverPartsDone({ status: 'uploading', parts: parts(8, 8) }, P, 16), { done: false, partsDone: 2 });
t('more held than the journal knew of (journal behind): still only what matches', serverPartsDone({ status: 'uploading', parts: parts(8, 8, 8) }, P, 20), { done: false, partsDone: 2 });
t('failed upload with parts: they still count', serverPartsDone({ status: 'failed', parts: parts(8) }, P, 20), { done: false, partsDone: 1 });

process.stdout.write(fail ? `\n${fail} failed\n` : '\nall passed\n');
process.exit(fail ? 1 : 0);
