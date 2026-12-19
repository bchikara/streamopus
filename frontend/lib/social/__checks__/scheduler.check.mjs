// The composer's and planner's pure parts: a picked time read in the chosen
// zone (DST both ways), each platform's limits checked live, and the month grid.
//   run (from frontend/):  node --experimental-strip-types --no-warnings lib/social/__checks__/scheduler.check.mjs
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const Z = await import('../zoned.ts');
const L = await import('../limits.ts');
const C = await import('../calendar.ts');

let passed = 0;
const t = (name, fn) => { try { fn(); passed++; } catch (e) { console.error(`FAIL ${name}`); throw e; } };
const iso = (ms) => new Date(ms).toISOString();
const NY = 'America/New_York';

t('a picked time is read in the chosen zone, not the browser', () => {
  assert.equal(iso(Z.localInputToUtc('2026-12-01T09:00', 'Asia/Tokyo')), '2026-12-01T00:00:00.000Z');
  assert.equal(iso(Z.localInputToUtc('2026-12-01T09:00', NY)), '2026-12-01T14:00:00.000Z');
  assert.equal(Z.utcToLocalInput(Date.UTC(2026, 11, 1, 14), NY), '2026-12-01T09:00');
});
t('DST: skipped time moves forward, doubled time takes the first', () => {
  assert.equal(iso(Z.localInputToUtc('2026-03-08T02:30', NY)), '2026-03-08T07:30:00.000Z');
  assert.equal(iso(Z.localInputToUtc('2026-11-01T01:30', NY)), '2026-11-01T05:30:00.000Z');
});
t('not a time, not a zone', () => {
  assert.ok(Number.isNaN(Z.localInputToUtc('', NY)));
  assert.ok(Number.isNaN(Z.localInputToUtc('2026-12-01T09:00', 'Moon/Base')));
  assert.equal(Z.minuteLabel(540), '9:00 AM');
  assert.equal(Z.minuteLabel(0), '12:00 AM');
  assert.equal(Z.minuteLabel(13 * 60 + 5), '1:05 PM');
});

const tiktok = { text: [{ key: 'caption', label: 'Caption', max: 2200 }], media: { maxBytes: 4 * 1024 ** 3, maxDurationSec: 600, minDurationSec: 3, aspects: [], bestAspect: '9:16' } };
const youtube = { text: [{ key: 'title', label: 'Title', max: 100, required: true }, { key: 'description', label: 'Description', max: 5000, maxHashtags: 60 }], media: { maxBytes: 256 * 1024 ** 3, maxDurationSec: 43200, minDurationSec: 1, aspects: [], noteOverSec: { sec: 900, note: 'verified' } } };

t('limits live: TikTok length, size, shape note', () => {
  const r = L.targetProblems('TikTok', tiktok, { sizeBytes: 5 * 1024 ** 3, durationSec: 700, aspect: '16:9' }, { caption: 'x'.repeat(2201) });
  assert.equal(r.errors.length, 3);
  assert.match(r.notes[0], /bars/);
  assert.deepEqual(L.targetProblems('TikTok', tiktok, { sizeBytes: 1e6, durationSec: 30, aspect: '9:16' }, { caption: 'ok #fine' }), { errors: [], notes: [] });
});
t('limits live: YouTube title required, 60 hashtags', () => {
  const tags = Array.from({ length: 61 }, (_, i) => `#t${i}`).join(' ');
  const r = L.targetProblems('YouTube', youtube, { sizeBytes: 1e6, durationSec: 1200, aspect: '16:9' }, { title: '', description: tags });
  assert.equal(r.errors.length, 2);
  assert.deepEqual(r.notes, ['verified']);
  assert.equal(L.hashtagCount('#a b #c d#e'), 2);
  assert.deepEqual(L.targetProblems('X', undefined, { sizeBytes: 1, aspect: '1:1' }, {}), { errors: [], notes: [] });
});

t('month grid: six weeks from Sunday, posts on their day in the zone', () => {
  const posts = [
    { id: 'a', scheduledAt: '2026-12-02T03:00:00.000Z', createdAt: '2026-11-20T00:00:00.000Z' },
    { id: 'b', scheduledAt: null, publishedAt: '2026-12-15T12:00:00.000Z', createdAt: '2026-12-15T11:00:00.000Z' },
  ];
  const cells = C.monthGrid(2026, 12, posts, NY, Date.UTC(2026, 11, 10, 17));
  assert.equal(cells.length, 42);
  assert.equal(cells[0].key, '2026-11-29');
  assert.equal(cells.find((c) => c.key === '2026-12-01').posts[0].id, 'a');
  assert.equal(cells.find((c) => c.key === '2026-12-15').posts[0].id, 'b');
  assert.ok(cells.find((c) => c.key === '2026-12-10').today);
  assert.equal(cells.filter((c) => c.inMonth).length, 31);
  const r = C.gridRange(2026, 12);
  assert.ok(r.from < '2026-11-29' && r.to > '2027-01-09');
});

console.log(`${passed} passed`);
