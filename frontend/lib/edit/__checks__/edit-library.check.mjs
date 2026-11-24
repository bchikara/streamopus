// Run: node --experimental-strip-types lib/edit/__checks__/edit-library.check.mjs
// "All my edits" (lib/edit/library.ts): the request for a view, the view in the
// address, each row's export status in words, and making the last export again.
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const L = await import('../library.ts');
const X = await import('../exports.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + JSON.stringify(extra) : '')); };

// The request.
const D = L.DEFAULT_PARAMS;
t('defaults ask for the plain list', L.editListPath(D) === '/api/edits/all');
const p = { q: '  weekly & co ', show: 'abc', has: 'outdated', sort: 'name', page: 3 };
const path = L.editListPath(p, 24);
t('every choice is sent, search trimmed and encoded', path === '/api/edits/all?q=weekly+%26+co&show=abc&has=outdated&sort=name&page=3&limit=24', path);
t('the same view is the same path (cache key)', L.editListPath({ ...D, q: ' x ' }) === L.editListPath({ ...D, q: 'x' }));

// The address.
const sp = new URLSearchParams('tab=edits&q=intro&has=exported&sort=length&page=2&show=s1');
const read = L.paramsFromSearch(sp);
t('the view is read back from the address', read.q === 'intro' && read.has === 'exported' && read.sort === 'length' && read.page === 2 && read.show === 's1', read);
const junk = L.paramsFromSearch(new URLSearchParams('has=everything&sort=random&page=-4'));
t('unknown words and pages fall back', junk.has === 'all' && junk.sort === 'recent' && junk.page === 1 && junk.show === null, junk);
t('a huge page is capped', L.paramsFromSearch(new URLSearchParams('page=99999')).page === 500);
const written = L.searchWith('tab=edits&page=4', { ...D, q: 'a b', sort: 'name' });
t('writing the view keeps the tab and drops defaults', written === 'tab=edits&q=a+b&sort=name', written);
t('round trip', JSON.stringify(L.paramsFromSearch(new URLSearchParams(L.searchWith('tab=edits', p)))) === JSON.stringify({ ...p, q: p.q.trim() }));
t('filtered or not', !L.isFiltered(D) && L.isFiltered({ ...D, has: 'none' }) && L.isFiltered({ ...D, q: ' x' }) && !L.isFiltered({ ...D, q: '  ', sort: 'name', page: 2 }));

// Export status.
const last = { id: 'e1', kind: 'video', format: 'mp4', resolution: '1080p', outdated: false, readyAt: '2026-11-20T10:00:00Z' };
t('none', JSON.stringify(L.exportStatus({ state: 'none', ready: 0 })) === JSON.stringify({ tone: 'none', label: 'Not exported' }));
const ready = L.exportStatus({ state: 'ready', ready: 2, last });
t('ready names the last export and the count', ready.tone === 'ready' && ready.label === 'Exported' && ready.detail === 'Video 1080p · 2 exports', ready);
const out = L.exportStatus({ state: 'outdated', ready: 1, last: { ...last, outdated: true } });
t('out of date says which one and why', out.tone === 'outdated' && out.label === 'Export out of date' && out.detail === 'Video 1080p was made from an earlier version', out);
const busy = L.exportStatus({ state: 'rendering', ready: 1, last, rendering: { count: 2, progress: 0.456 } });
t('rendering shows progress and how many', busy.tone === 'rendering' && busy.label === 'Exporting 46% (2)' && busy.detail === 'Video 1080p', busy);
t('names', L.exportName({ kind: 'audio', format: 'mp3' }) === 'Audio MP3' && L.exportName({ kind: 'video', format: 'mp4', resolution: '4k' }) === 'Video 4K' && L.exportName({ kind: 'tracks', format: 'mp4' }) === 'Separate tracks');
t('download: one file direct, separate tracks via the editor, nothing when none', L.downloadKind({ state: 'ready', ready: 1, last }) === 'file' && L.downloadKind({ state: 'ready', ready: 1, last: { ...last, kind: 'tracks' } }) === 'editor' && L.downloadKind({ state: 'none', ready: 0 }) === null);

// Export again: the same settings.
const gif = L.againChoice({ ...last, kind: 'gif', format: 'gif', fps: 20, gifWidth: 320, range: { from: 2, to: 9 } });
const gifBody = X.bodyOf(gif);
t('a GIF again: same rate, width and part', gifBody.kind === 'gif' && gifBody.fps === 20 && gifBody.gifWidth === 320 && gifBody.range.to === 9, gifBody);
const vid = X.bodyOf(L.againChoice({ ...last, fps: 60, chapters: true, preset: 'youtube' }));
t('a video again: same resolution, rate, chapters and preset', vid.kind === 'video' && vid.resolution === '1080p' && vid.fps === 60 && vid.chapters === true && vid.preset === 'youtube', vid);
const mp3 = X.bodyOf(L.againChoice({ ...last, kind: 'audio', format: 'wav', resolution: undefined }));
t('audio again keeps its format', mp3.kind === 'audio' && mp3.audioFormat === 'wav', mp3);
const still = X.bodyOf(L.againChoice({ ...last, kind: 'still', format: 'png', at: 12.5 }));
t('a still again keeps its frame', still.kind === 'still' && still.at === 12.5, still);

// Words.
t('range text', L.rangeText({ page: 2, limit: 24, total: 50 }, 24) === '25-48 of 50' && L.rangeText({ page: 1, limit: 24, total: 0 }, 0) === '0 of 0');
const now = Date.parse('2026-11-24T12:00:00Z');
t('edited ago', L.editedAgo('2026-11-24T11:59:40Z', now) === 'Edited just now' && L.editedAgo('2026-11-24T11:55:00Z', now) === 'Edited 5 min ago'
  && L.editedAgo('2026-11-24T09:00:00Z', now) === 'Edited 3 h ago' && L.editedAgo('2026-11-23T08:00:00Z', now) === 'Edited yesterday'
  && L.editedAgo('2026-11-12T08:00:00Z', now) === 'Edited 12 Nov' && L.editedAgo('2025-11-12T08:00:00Z', now) === 'Edited 12 Nov 2025' && L.editedAgo('nope', now) === '');

console.log(fail ? `${fail} FAILED` : 'ALL PASS');
process.exit(fail ? 1 : 0);
