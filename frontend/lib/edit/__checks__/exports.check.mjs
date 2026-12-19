// Run: node --experimental-strip-types lib/edit/__checks__/exports.check.mjs
// The export sheet's pure rules: what is offered, what is left out, who is in
// the file, every status in words, the poll and the top-bar sign.
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const X = await import('../exports.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };

const doc = (more = {}) => ({ v: 1, format: 'landscape', clips: [{ id: 'a', start: 0, end: 20 }], people: {}, layouts: [], overlays: [], sounds: [], captions: { on: false, style: 'default' }, audio: { loudness: '-16' }, ...more });
const cam = (w, h) => ({ width: w, height: h, hasAudio: false });
const A = { id: 'a', name: 'Ada', video: cam(1920, 1080), audio: {} };
const B = { id: 'b', name: 'Ben', video: cam(1280, 720), audio: {} };
const VIDEO = { audioOnly: false, people: [A, B] };
const SOUND = { audioOnly: true, people: [{ id: 'a', name: 'Ada', audio: {} }, { id: 'b', name: 'Ben', audio: {} }] };
const row = (more = {}) => ({ id: 'x1', editId: 'e1', recordingId: 'r1', name: 'Cut', kind: 'video', format: 'mp4', resolution: '720p', rev: 3, status: 'rendering', progress: 0.42, createdAt: '2026-11-19T10:00:00.000Z', ...more });

// What is offered
t('video is offered on a take with cameras', X.videoOffer(VIDEO, doc()).ok);
t('video is not offered on a sound-only take, with the reason', !X.videoOffer(SOUND, doc()).ok && /sound only/.test(X.videoOffer(SOUND, doc()).why));
t('video is not offered when everyone on camera is hidden', !X.videoOffer(VIDEO, doc({ people: { a: { hidden: true }, b: { hidden: true } } })).ok);
t('video is offered with one of two hidden', X.videoOffer(VIDEO, doc({ people: { a: { hidden: true } } })).ok);
t('4K needs every picture at 1440p', !X.offers4k(VIDEO) && X.offers4k({ audioOnly: false, people: [{ ...A, video: cam(2560, 1440) }] }) && !X.offers4k({ audioOnly: false, people: [{ ...A, screen: cam(3840, 2160) }] }) && X.offers4k({ audioOnly: false, people: [{ ...A, video: cam(3840, 2160), screen: cam(2560, 1600) }] }));
t('4K: a soft camera of a hidden person does not count; an angle does', X.offers4k({ audioOnly: false, people: [{ ...A, video: cam(3840, 2160) }, B] }, doc({ people: { b: { hidden: true } } })) && !X.offers4k({ audioOnly: false, people: [{ ...A, video: cam(3840, 2160), angles: [cam(1920, 1080)] }] }));
t('4K: sound only is never 4K', !X.offers4k({ audioOnly: true, people: [{ id: 'a', name: 'Ada', audio: {} }] }));
t('4K: a tall 1080 x 1920 phone camera is not enough', !X.offers4k({ audioOnly: false, people: [{ ...A, video: cam(1080, 1920) }] }));
t('canvas in words', X.canvasText('landscape', '720p') === 'Landscape 16:9, 1280 × 720' && X.canvasText('portrait', '1080p') === 'Portrait 9:16, 1080 × 1920' && X.canvasText('square', '4k') === 'Square 1:1, 2160 × 2160');

// What is left out (mirrors backend planTimeline.skippedOf and exportJobs)
const over = doc({ overlays: [{ id: 'o', start: 0, end: 2, layer: {} }], captions: { on: true, style: 'default' } });
t('video draws added sources and captions', X.willSkip(over, 'video').length === 0);
t('a layer that did not load is named, without "not yet"', X.skippedText(['web', 'missing-media'], true) === 'Made without a web page or widget that did not load and an image or video that could not be loaded.');
t('audio and tracks do not mention them', X.willSkip(over, 'audio').length === 0 && X.willSkip(over, 'tracks').length === 0);
t('sound clean-up is applied, so no export kind lists it as skipped', ['video', 'audio', 'tracks'].every((k) => X.willSkip(doc({ audio: { loudness: 'off', enhance: true } }), k).length === 0) && X.willSkip(doc({ captions: { on: true, style: 'default' } }), 'tracks').length === 0);
t('an export made before clean-up was applied still says it lacks it, without promising it for later', X.skippedText(['enhance'], true) === 'Made without sound clean-up.');
t('tracks say clean-up is left out on purpose', X.skippedText(['enhance'], false, 'tracks') === 'Sound clean-up is not applied to separate tracks: they are left as recorded.' && X.skippedText(['enhance'], true, 'tracks') === 'Made without sound clean-up: separate tracks are left as recorded.');
t('nothing to say when nothing is skipped', X.skippedText([]) === '' && X.skippedText(undefined) === '');
t('skipped, before starting', X.skippedText(['overlays', 'captions']) === 'What you added on top and captions are not included in exported files yet.', X.skippedText(['overlays', 'captions']));
t('skipped, one thing', X.skippedText(['overlays']) === 'What you added on top is not included in exported files yet.' && X.skippedText(['captions']) === 'Captions are not included in exported files yet.');
t('skipped, on a finished file', X.skippedText(['overlays', 'captions', 'enhance'], true) === 'Made without what you added on top, captions and sound clean-up. These are not put into exported files yet.');
t('an unknown skipped word is not shown raw', X.skippedText(['zz']) === '');

// Who is in it
const mixed = doc({ people: { a: { hidden: true }, b: { muted: true } } });
const lines = (take, d, kind) => X.peopleLines(take, d, kind).map((p) => `${p.name}:${p.note}:${p.out ? 'out' : 'in'}`).join(' | ');
t('video: hidden is heard only, muted is silent', lines(VIDEO, mixed, 'video') === 'Ada:Hidden, heard only:in | Ben:Muted, silent:in', lines(VIDEO, mixed, 'video'));
t('video: hidden and muted is left out', X.peopleLines(VIDEO, doc({ people: { a: { hidden: true, muted: true } } }), 'video')[0].out);
t('audio: muted is left out, hidden does not matter', lines(VIDEO, mixed, 'audio') === 'Ada:Included:in | Ben:Left out (muted):out', lines(VIDEO, mixed, 'audio'));
t('tracks: everyone gets a file whatever the mix', X.peopleLines(VIDEO, mixed, 'tracks').every((p) => !p.out) && X.peopleLines(SOUND, mixed, 'tracks')[0].note === 'Their own sound file');
t('plain take: everyone included', X.peopleLines(VIDEO, doc(), 'video').every((p) => p.note === 'Included'));

// Words
t('clock', X.clock(27.4) === '0:27' && X.clock(725) === '12:05' && X.clock(3729) === '1:02:09' && X.clock(-1) === '0:00');
t('size', X.sizeText(512) === '512 B' && X.sizeText(84_000) === '84 KB' && X.sizeText(4_230_000) === '4.2 MB' && X.sizeText(42_300_000) === '42 MB' && X.sizeText(2_340_000_000) === '2.34 GB');
t('time left is rounded up', X.etaText(170) === 'about 3 min left' && X.etaText(61) === 'about 2 min left' && X.etaText(40) === 'less than a minute left' && X.etaText(4) === 'a few seconds left' && X.etaText(3900) === 'about 1 h 5 min left');
t('no time left when it is not known', X.etaText(undefined) === '' && X.etaText(NaN) === '');
t('settings', X.settingsText(row()) === 'Video · 720p · MP4' && X.settingsText(row({ resolution: '4k' })) === 'Video · 4K · MP4' && X.settingsText(row({ kind: 'audio', format: 'mp3', resolution: undefined })) === 'Audio · MP3' && X.settingsText(row({ kind: 'tracks' })) === 'Separate tracks');
t('status: waiting', X.statusText(row({ status: 'queued', progress: 0 })) === 'Waiting');
t('status: rendering with time left', X.statusText(row({ etaSec: 170 })) === 'Rendering 42%, about 3 min left' && X.statusText(row()) === 'Rendering 42%');
t('status: ready, cancelled', X.statusText(row({ status: 'ready', progress: 1 })) === 'Ready' && X.statusText(row({ status: 'cancelled' })) === 'Cancelled');
t('status: failure carries the reason, without a doubled "Try again"', X.statusText(row({ status: 'error', error: 'A recording could not be read. Try again.' })) === 'Could not be made: A recording could not be read.' && X.statusText(row({ status: 'error' })) === 'Could not be made: The export could not be finished.');
t('loudness as measured', X.loudnessText({ target: -16, integrated: -16.08, truePeak: -1.5 }) === '-16.1 LUFS' && X.loudnessText({ target: -16, integrated: -16.08, truePeak: -1.5, reached: true }) === '-16.1 LUFS' && X.loudnessText(undefined) === '');
t('a target that could not be reached is said in full, not as a bare number', X.loudnessText({ target: -16, integrated: -17.2, truePeak: -1, reached: false }) === '' && X.loudnessNote({ target: -16, integrated: -17.2, truePeak: -1, reached: false }) === 'As loud as this recording can go without distortion: -17.2 LUFS (you asked for -16 LUFS).' && X.loudnessNote({ target: -16, integrated: -16.1, truePeak: -1, reached: true }) === '' && X.loudnessNote(undefined) === '');
t('percent is held to 0..100', X.percent(1.4) === 100 && X.percent(-1) === 0 && X.percent(0.416) === 42);

// Earlier version, again
t('earlier version, no fingerprints (older exports): a finished export older than the saved edit', X.isStale(row({ status: 'ready', rev: 3 }), { rev: 5, docHash: 'h2' }) && !X.isStale(row({ status: 'ready', rev: 5 }), { rev: 5, docHash: 'h2' }) && !X.isStale(row({ status: 'ready', rev: 3 }), null) && !X.isStale(row({ status: 'error', rev: 3 }), { rev: 5, docHash: 'h2' }));
t('earlier version: a rename (newer rev, same document) does not count', !X.isStale(row({ status: 'ready', rev: 3, docHash: 'h1' }), { rev: 9, docHash: 'h1' }));
t('earlier version: a changed document counts, and undoing back to it does not', X.isStale(row({ status: 'ready', rev: 3, docHash: 'h1' }), { rev: 4, docHash: 'h2' }) && !X.isStale(row({ status: 'ready', rev: 3, docHash: 'h1' }), { rev: 5, docHash: 'h1' }));
t('timeline in words', X.settingsText(row({ kind: 'timeline', format: 'fcpxml', resolution: undefined })) === 'Timeline · FCPXML' && X.settingsText(row({ kind: 'timeline', format: 'xml', resolution: undefined })) === 'Timeline · Premiere XML');
t('timeline body: the editor, media copied only when asked, chapters', JSON.stringify(X.bodyOf({ kind: 'timeline', resolution: '1080p', audioFormat: 'mp3', timelineFormat: 'xml' })) === '{"kind":"timeline","timelineFormat":"xml"}' && JSON.stringify(X.bodyOf({ kind: 'timeline', resolution: '1080p', audioFormat: 'mp3', withMedia: true, chapters: true })) === '{"kind":"timeline","timelineFormat":"fcpxml","withMedia":true,"chapters":true}');
t('timeline: export again keeps the editor and the media choice', JSON.stringify(X.bodyOf(X.choiceOf(row({ kind: 'timeline', format: 'xml', resolution: undefined, withMedia: true })))) === '{"kind":"timeline","timelineFormat":"xml","withMedia":true}');
t('export again keeps the settings', JSON.stringify(X.bodyOf(X.choiceOf(row()))) === '{"kind":"video","resolution":"720p"}' && JSON.stringify(X.bodyOf(X.choiceOf(row({ kind: 'audio', format: 'wav', resolution: undefined })))) === '{"kind":"audio","audioFormat":"wav"}' && JSON.stringify(X.bodyOf(X.choiceOf(row({ kind: 'tracks' })))) === '{"kind":"tracks"}');

// Not started
t('429 for five in progress', /already have 5 exports in progress/.test(X.startProblem(429, 'You have 5 exports in progress. Wait for one to finish, or cancel one.')));
t('429 from the request limit says to wait', /Wait a minute/.test(X.startProblem(429, 'Too many requests from the editor. Try again in a few minutes.')));
t('409 and 400 show the server reason', X.startProblem(409, 'These recordings are not sharp enough for 4K. Choose 1080p.') === 'These recordings are not sharp enough for 4K. Choose 1080p.' && X.startProblem(400, 'Choose 720p, 1080p or 4K.') === 'Choose 720p, 1080p or 4K.');
t('no connection, and anything else', /no connection/.test(X.startProblem(0)) && X.startProblem(500, 'boom') === 'The export did not start. Try again.' && /does not exist/.test(X.startProblem(404)));

// Socket nudges
const list = [row(), row({ id: 'x2', status: 'ready', progress: 1 })];
const nudged = X.applyProgress(list, { exportId: 'x1', editId: 'e1', kind: 'video', status: 'rendering', progress: 0.6, etaSec: 30 });
t('a nudge moves the bar and the time left', nudged[0].progress === 0.6 && nudged[0].etaSec === 30 && nudged[1] === list[1]);
t('a nudge never moves the bar back', X.applyProgress(list, { exportId: 'x1', editId: 'e1', kind: 'video', status: 'rendering', progress: 0.1 })[0].progress === 0.42);
t('a nudge cannot reopen an ended export', X.applyProgress(list, { exportId: 'x2', editId: 'e1', kind: 'video', status: 'rendering', progress: 0.2 })[1].status === 'ready');
t('a failure nudge carries its reason and drops the time left', (() => { const f = X.applyProgress([row({ etaSec: 9 })], { exportId: 'x1', editId: 'e1', kind: 'video', status: 'error', progress: 0.5, error: 'No space.' })[0]; return f.status === 'error' && f.error === 'No space.' && f.etaSec === undefined; })());

// Polling
t('poll only while something is in progress and the tab shows', X.pollDelay(list, false) === X.POLL_MS && X.pollDelay(list, true) === null && X.pollDelay([list[1]], false) === null && X.pollDelay([], false) === null);
t('polling stays far inside 1500 requests / 15 min', (15 * 60 * 1000) / X.POLL_MS <= 300);

// Spoken progress
t('progress is said at quarters only', X.progressNews(0.2, 0.24) === '' && X.progressNews(0.24, 0.26) === 'Rendering 25%' && X.progressNews(0.3, 0.8) === 'Rendering 75%' && X.progressNews(0.9, 1) === '');
t('news: a finish', X.newsOf([row()], [row({ status: 'ready', progress: 1 })]) === 'Video · 720p · MP4: ready to download.');
t('news: a failure', /Could not be made/.test(X.newsOf([row()], [row({ status: 'error', error: 'No space.' })])));
t('news: nothing for a small step or an old row', X.newsOf([row()], [row({ progress: 0.44 })]) === '' && X.newsOf([row({ status: 'ready' })], [row({ status: 'ready' })]) === '' && X.newsOf([], [row({ status: 'ready' })]) === '');

// Top-bar sign
const done = row({ id: 'x3', status: 'ready', progress: 1, readyAt: '2026-11-19T10:05:00.000Z' });
t('sign: working wins', X.badgeOf([row(), done], '') === 'working');
t('sign: done when one finished after the last look', X.badgeOf([done], '2026-11-19T10:00:00.000Z') === 'done' && X.badgeOf([done], '') === 'done');
t('sign: nothing once seen, or before the first look is known', X.badgeOf([done], '2026-11-19T10:05:00.000Z') === null && X.badgeOf([done], null) === null && X.badgeOf([], '') === null);
t('last finish', X.lastReady([row(), done]) === '2026-11-19T10:05:00.000Z' && X.lastReady([row()]) === '');
t('lead progress', X.leadProgress([row(), row({ id: 'q', status: 'queued', progress: 0 }), done]) === 0.42 && X.leadProgress([done]) === 0);

// Separate tracks
const files = [{ name: 'Cut - Ada.mp4', sizeBytes: 10, personId: 'a' }, { name: 'Cut - Ada screen.mp4', sizeBytes: 5, personId: 'a' }, { name: 'Cut - Ben.wav', sizeBytes: 3, personId: 'b' }, { name: 'Cut - Gone.wav', sizeBytes: 1, personId: 'zz' }];
const groups = X.filesByPerson(files, [A, B]);
t('files are grouped per person, in order, each keeping its number for the link', groups.length === 3 && groups[0].person === 'Ada' && groups[0].files.map((f) => f.index).join() === '0,1' && groups[1].files[0].index === 2);
t('a person no longer in the take keeps the file name', groups[2].person === 'Cut - Gone');

console.log(fail ? `\n${fail} FAILED` : '\nALL PASS');
process.exit(fail ? 1 : 0);
