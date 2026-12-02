// Run (from frontend/): node --experimental-strip-types lib/nav/__checks__/old-routes.check.mjs
// Retired addresses (old show page, old editor) and the page each lands on now.
const R = await import('../oldRoutes.ts');
let fail = 0;
const t = (name, got, want) => { const ok = got === want; if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (ok ? '' : `  got ${got}, want ${want}`)); };
const show = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const rec = 'bbbbbbbbbbbbbbbbbbbbbbbb';

t('show page -> the show in the Library', R.oldShowTarget(show), `/dashboard/library?show=${show}`);
t('not an id -> the Library', R.oldShowTarget('nope'), '/dashboard/library');
t('upper-case id is kept as the same show', R.oldShowTarget(show.toUpperCase()), `/dashboard/library?show=${show}`);
t('?tab=upload opens Add recordings in that show', R.oldShowTarget(show, { tab: 'upload' }), `/dashboard/library?show=${show}&add=1`);
t('?upload=1 opens Add recordings', R.oldShowTarget(show, { upload: '1' }), `/dashboard/library?show=${show}&add=1`);
t('a tab without a take stays on the show', R.oldShowTarget(show, { tab: 'transcript' }), `/dashboard/library?show=${show}`);
t('?recording= opens that take', R.oldShowTarget(show, { recording: rec }), `/dashboard/library/rec-${rec}`);
t('?recording=&tab=transcript', R.oldShowTarget(show, { recording: rec, tab: 'transcript' }), `/dashboard/library/rec-${rec}?tab=transcript`);
t('translate lives in the transcript tab', R.oldShowTarget(show, { recordingId: rec, tab: 'translate' }), `/dashboard/library/rec-${rec}?tab=transcript`);
t('AI voice lives in the transcript tab', R.oldShowTarget(show, { take: rec, tab: 'ai-voice' }), `/dashboard/library/rec-${rec}?tab=transcript`);
t('tracks -> files', R.oldShowTarget(show, { recording: rec, tab: 'tracks' }), `/dashboard/library/rec-${rec}?tab=files`);
t('clips -> moments', R.oldShowTarget(show, { recording: rec, tab: ['clips'] }), `/dashboard/library/rec-${rec}?tab=moments`);
t('unknown tab is dropped', R.oldShowTarget(show, { recording: rec, tab: 'zzz' }), `/dashboard/library/rec-${rec}`);
t('bad recording id falls back to the show', R.oldShowTarget(show, { recording: 'x' }), `/dashboard/library?show=${show}`);

t('session tab names', [R.sessionTabOf('Transcript'), R.sessionTabOf('dubbing'), R.sessionTabOf('files'), R.sessionTabOf(''), R.sessionTabOf(null), R.sessionTabOf('zzz')].join(','), 'transcript,transcript,files,,,');

t('editor: not an id -> the Library', R.oldEditorTarget('x', null), '/dashboard/library');
t('editor: not a take of yours -> try it as an edit', R.oldEditorTarget(rec, null), `/dashboard/edit/${rec}`);
t('editor: a take with no edits -> its Library page', R.oldEditorTarget(rec, []), `/dashboard/library/rec-${rec}`);
t('editor: newest edit opens', R.oldEditorTarget(rec, [{ id: 'e1', updatedAt: '2026-01-01T00:00:00Z' }, { id: 'e2', updatedAt: '2026-03-01T00:00:00Z' }, { id: 'e3', updatedAt: '2026-02-01T00:00:00Z' }]), '/dashboard/edit/e2');

// Posts, Comments and Results moved to Publish (2026-12-01).
t('library posts tab -> Publish', R.libraryToPublish({ tab: 'posts' }), '/dashboard/publish');
t('library posts tab keeps #publisher', R.libraryToPublish({ tab: 'posts' }, '#publisher'), '/dashboard/publish#publisher');
t('library comments tab keeps the comment', R.libraryToPublish({ tab: 'comments', c: 'abc123' }), '/dashboard/publish?tab=comments&c=abc123');
t('library results tab -> Publish results', R.libraryToPublish({ tab: ['Results'] }), '/dashboard/publish?tab=results');
t('other library tabs stay', [R.libraryToPublish({ tab: 'edits' }), R.libraryToPublish({ tab: 'meetings' }), R.libraryToPublish({})].join(','), ',,');
t('publish tab names', [R.publishTabOf('comments'), R.publishTabOf('RESULTS'), R.publishTabOf('zzz'), R.publishTabOf(null)].join(','), 'comments,results,posts,posts');
t('grow and analytics targets', `${R.GROW_TARGET} ${R.ANALYTICS_TARGET}`, '/dashboard/publish#publisher /dashboard/publish?tab=results');

console.log(fail ? `\n${fail} FAILED` : '\nALL PASS');
process.exit(fail ? 1 : 0);
