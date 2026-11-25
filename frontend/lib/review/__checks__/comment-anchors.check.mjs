// Run: node --experimental-strip-types lib/review/__checks__/comment-anchors.check.mjs
// Review comments on an edit are anchored to SOURCE time and placed through the
// document as it is now (lib/review/anchors.ts): they follow cuts made earlier,
// read "on a removed part" when their moment is cut and "on removed media" when
// their added source left the edit; threads sort by where they play; mentions
// are highlighted by the same rule as the server.
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const A = await import('../anchors.ts');
const M = await import('../mentions.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const near = (a, b, e = 1e-3) => a !== null && a !== undefined && Math.abs(a - b) < e;
const doc = (clips, more = {}) => ({ v: 1, format: 'landscape', clips: clips.map(([start, end, speed], i) => ({ id: `k${i}`, start, end, ...(speed ? { speed } : {}) })), people: {}, layouts: [], overlays: [], sounds: [], captions: { on: false, style: 'default' }, audio: { loudness: '-16' }, ...more });
const DUR = 100;
const STRIDE = 100000;

// ---- one moment through cuts
t('untouched', near(A.placeInEdit(doc([[0, 100]]), DUR, 42).time, 42));
t('cut before moves it left', near(A.placeInEdit(doc([[0, 10], [20, 100]]), DUR, 42).time, 32));
t('cut after leaves it', near(A.placeInEdit(doc([[0, 50], [60, 100]]), DUR, 42).time, 42));
const cut = A.placeInEdit(doc([[0, 40], [45, 100]]), DUR, 42);
t('its moment cut: on a removed part', cut.state === 'cut' && cut.time === null);
t('two cuts before', near(A.placeInEdit(doc([[0, 10], [20, 30], [40, 100]]), DUR, 50).time, 30));
t('after a 2x clip', near(A.placeInEdit(doc([[0, 10], [10, 30, 2], [30, 100]]), DUR, 50).time, 40));
t('moved clip carries it', near(A.placeInEdit(doc([[50, 100], [0, 50]]), DUR, 60).time, 10));
t('cut brought back: placed again', near(A.placeInEdit(doc([[0, 100]]), DUR, 42).time, 42));

// ---- ranges
const r = A.placeInEdit(doc([[0, 10], [20, 100]]), DUR, 5, 30);
t('range over a cut shrinks', r.state === 'placed' && near(r.time, 5) && near(r.end, 20));
const r2 = A.placeInEdit(doc([[0, 10], [20, 100]]), DUR, 12, 30);
t('range start cut: starts where seen again', near(r2.time, 10) && near(r2.end, 20));
t('range wholly cut', A.placeInEdit(doc([[0, 10], [20, 100]]), DUR, 11, 19).state === 'cut');

// ---- added sources
const withSource = doc([[0, 20], [STRIDE, STRIDE + 10]], { sources: [{ id: 'r2', at: STRIDE, dur: 30 }] });
t('comment on an added source placed', near(A.placeInEdit(withSource, DUR, STRIDE + 5).time, 25));
const removed = A.placeInEdit(doc([[0, 20]], { sources: [] }), DUR, STRIDE + 5);
t('added source removed: on removed media', removed.state === 'media-removed');
t('labels', A.REMOVED_LABEL.cut === 'On a removed part' && A.REMOVED_LABEL['media-removed'] === 'On removed media');

// ---- threads
const c = (id, at, extra = {}) => ({ id, parentId: null, at, end: null, body: id, author: { name: 'A', kind: 'owner', mine: true }, mentions: [], resolved: false, resolvedBy: null, createdAt: `2026-11-25T00:00:0${id.length}Z`, editedAt: null, canDelete: true, canResolve: true, ...extra });
const d = doc([[0, 10], [20, 100]]);
const threads = A.threadsOf([c('late', 80), c('gone', 15), c('early', 2), c('re', null, { parentId: 'late' })], (x) => A.placeInEdit(d, DUR, x.at, x.end));
t('threads sorted by where they play, removed last', threads.map((x) => x.root.id).join(',') === 'early,late,gone');
t('replies grouped', threads[1].replies.length === 1 && threads[1].replies[0].id === 're');
t('server placement used on exports', A.placeFromServer(c('x', 100005, { place: { state: 'placed', at: 7 } })).time === 7);
t('server says cut', A.placeFromServer(c('x', 3, { place: { state: 'cut' } })).state === 'cut');

// ---- mentions (same rule as the server)
const people = [{ id: 'u1', name: 'Sam' }, { id: 'u2', name: 'Sam Lee' }];
const seg = M.segments('hi @Sam Lee and @sam, mail x@Sam.com', people);
t('mention segments', seg.filter((s) => s.mention).map((s) => s.mention).join(',') === 'u2,u1' && seg.map((s) => s.text).join('') === 'hi @Sam Lee and @sam, mail x@Sam.com');
t('typing a mention', JSON.stringify(M.typingMention('hello @Sa', 9)) === JSON.stringify({ start: 6, query: 'Sa' }));
t('not typing one inside a word', M.typingMention('x@Sa', 4) === null);
t('suggest by word start', M.suggest(people, 'lee').map((p) => p.id).join(',') === 'u2');

console.log(fail ? `${fail} failed` : 'ALL PASS');
process.exit(fail ? 1 : 0);
