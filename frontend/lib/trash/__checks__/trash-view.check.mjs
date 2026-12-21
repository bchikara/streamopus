// Pins the words of the Library Trash and "Download all my content" (lib/trash/view.ts).
//   run (from frontend/):  node --experimental-strip-types --no-warnings lib/trash/__checks__/trash-view.check.mjs
import assert from 'node:assert/strict';
import { deletesIn, exportLine, kindLabel, sizeOf, trashLine } from '../view.ts';

let passed = 0;
const t = (name, fn) => { try { fn(); passed++; } catch (e) { console.error(`FAIL ${name}`); throw e; } };

t('days left read as a person would say them', () => {
  assert.equal(deletesIn(0), 'Deletes today');
  assert.equal(deletesIn(-3), 'Deletes today');
  assert.equal(deletesIn(1), 'Deletes tomorrow');
  assert.equal(deletesIn(30), 'Deletes in 30 days');
});

t('sizes', () => {
  assert.equal(sizeOf(0), '');
  assert.equal(sizeOf(950_000), '950 KB');
  assert.equal(sizeOf(12_400_000), '12 MB');
  assert.equal(sizeOf(1_400_000_000), '1.4 GB');
});

t('kinds', () => {
  assert.equal(kindLabel('take'), 'Take');
  assert.equal(kindLabel('episode'), 'Podcast episode');
  assert.equal(kindLabel('other'), 'Item');
});

t('a trashed take says where, its edits, who, size and when it goes', () => {
  assert.equal(trashLine({ kind: 'take', where: 'Weekly', deletedBy: 'Ana', daysLeft: 12, withEdits: 2, sizeBytes: 2_000_000_000 }), 'Take in Weekly · with 2 edits · deleted by Ana · 2.0 GB · Deletes in 12 days');
  assert.equal(trashLine({ kind: 'edit', where: 'Weekly', deletedBy: null, daysLeft: 1, withEdits: 0, sizeBytes: 0 }), 'Edit in Weekly · Deletes tomorrow');
});

t('the soft-deleted kinds read naturally', () => {
  assert.equal(trashLine({ kind: 'show', where: 'Library', deletedBy: 'Ana', daysLeft: 30, withEdits: 0, sizeBytes: 0 }), 'Show · deleted by Ana · Deletes in 30 days');
  assert.equal(trashLine({ kind: 'post', where: 'YouTube, Acme', deletedBy: null, daysLeft: 2, withEdits: 0, sizeBytes: 0 }), 'Post to YouTube, Acme · Deletes in 2 days');
  assert.equal(trashLine({ kind: 'memory', where: 'Weekly sync', deletedBy: null, daysLeft: 0, withEdits: 0, sizeBytes: 0 }), 'Memory item from Weekly sync · Deletes today');
  assert.equal(trashLine({ kind: 'memory', where: '', deletedBy: null, daysLeft: 1, withEdits: 0, sizeBytes: 0 }), 'Memory item · Deletes tomorrow');
  assert.equal(trashLine({ kind: 'meeting', where: 'Meetings', deletedBy: null, daysLeft: 3, withEdits: 0, sizeBytes: 0 }), 'Meeting · Deletes in 3 days');
  assert.equal(kindLabel('session'), 'Session');
});

t('the download in each state', () => {
  const base = { progress: null, totals: null, expiresAt: null, error: null };
  assert.match(exportLine({ ...base, status: 'queued' }), /email you/);
  assert.equal(exportLine({ ...base, status: 'building', progress: { done: 3, total: 10 } }), 'Preparing: 3 of 10 files. We will email you when it is ready.');
  assert.equal(exportLine({ ...base, status: 'failed', error: 'Nope.' }), 'Nope.');
  assert.match(exportLine({ ...base, status: 'expired' }), /expired/);
  const now = Date.parse('2026-12-06T00:00:00Z');
  assert.equal(exportLine({ ...base, status: 'ready', totals: { files: 40, bytes: 3_200_000_000 }, expiresAt: '2026-12-13T00:00:00Z' }, now), '40 files, 3.2 GB. Downloads work for 7 more days.');
  assert.equal(exportLine({ ...base, status: 'ready', totals: { files: 1, bytes: 5 }, expiresAt: '2026-12-05T00:00:00Z' }, now), '1 file, 1 KB. Downloads stop today.');
});

console.log(`${passed} passed`);
