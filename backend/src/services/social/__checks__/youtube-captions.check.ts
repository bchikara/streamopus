// Standalone check for caption tracks sent to YouTube with a long video (no network, no database).
//
//   run (from backend/):  npx tsx src/services/social/__checks__/youtube-captions.check.ts
//
// Asserts: the transcript's words become SRT cues on the export's clock (a cut drops its words, a
// cue cut in half keeps the part seen, an exported range starts at 0, the file's length ends it);
// the editor's own caption cues win for the original language; a translation's timed lines become
// its track and right-to-left lines carry RLE..PDF (the caption export's writer); languages are
// offered transcript first; asked languages are cleaned and capped; YouTube units per upload count
// 400 per caption track; captions.insert sends a multipart body (snippet JSON, then the SRT) that
// the fake YouTube (SOCIAL_STUB) reads back, refuses an unknown video, and maps quota errors; and
// the post's note says what was and was not added.

import assert from 'node:assert/strict';
import { captionLanguages, captionNote, captionTracks, onExportClock, type TranscriptForCaptions } from '../captionTracks';
import { insertCaption, youtubeCaptionLanguage, YT_UNITS } from '../youtubeApi';
import { CHUNK_UNIT, resumableUpload } from '../youtubeUpload';
import { cleanCaptionLanguages, checkYoutube } from '../postRules';
import { uploadCost } from '../quota';
import { SocialError } from '../types';
import { fakePlatformHttp, resetStub, stubCaptions } from '../stub/fakePlatforms';
import { RLE, PDF } from '../../../utils/subtitleFile';
import { check, done, stubHttp } from './stub';

const words = (text: string, from: number, step = 0.5) => text.split(' ').map((w, i) => ({ text: w, start: from + i * step, end: from + i * step + 0.4 }));

const T: TranscriptForCaptions = {
  language: 'en',
  words: [...words('Hello and welcome to the show.', 0), ...words('This part is cut out.', 10), ...words('We talk about pricing today.', 20)],
  translations: [
    { language: 'ar', lines: [{ start: 0, end: 3, text: 'مرحبا بكم في البرنامج.' }, { start: 20, end: 23, text: 'نتحدث عن الأسعار اليوم.' }] },
    { language: 'es', lines: [{ start: 0, end: 3, text: 'Hola y bienvenidos.' }] },
    { language: 'fr', lines: [] },
  ],
};
// The edit keeps 0-5 s and 20-25 s of the take: 10 s long, the middle cut.
const DOC = { clips: [{ start: 0, end: 5 }, { start: 20, end: 25 }] };

async function cues(): Promise<void> {
  await check('words on the export clock: cuts drop their words, later words move up', () => {
    const { tracks } = captionTracks(T, { doc: DOC, durationSec: 10 }, ['en']);
    assert.equal(tracks.length, 1);
    const srt = tracks[0].srt;
    assert.match(srt, /^1\n00:00:00,000 --> /);
    assert.ok(!srt.includes('cut out'), 'a cut part has no captions');
    assert.match(srt, /00:00:05,000 --> 00:00:0\d,\d{3}\nWe talk about pricing today\./);
  });
  await check('a range starts at 0 and the file length ends it', () => {
    const out = onExportClock([{ start: 21, end: 23, text: 'x' }, { start: 24, end: 40, text: 'y' }], { doc: DOC, range: { from: 5, to: 10 }, durationSec: 5 });
    assert.deepEqual(out.map((c) => [c.start, c.end, c.text]), [[1, 3, 'x'], [4, 5, 'y']]);
  });
  await check('no document: the take clock as is', () => {
    assert.deepEqual(onExportClock([{ start: 2, end: 3, text: 'a' }], {}).map((c) => c.start), [2]);
  });
  await check("the editor's own caption cues are the original track", () => {
    const { tracks } = captionTracks(T, { doc: DOC, durationSec: 10, subtitles: { language: 'en' }, subtitleCues: [{ start: 0, end: 2, text: 'Edited line' }] }, ['en']);
    assert.match(tracks[0].srt, /Edited line/);
  });
  await check('translations: timed lines, RTL wrapped, missing ones reported', () => {
    const { tracks, missing } = captionTracks(T, { doc: DOC, durationSec: 10 }, ['ar', 'es', 'fr', 'de']);
    assert.deepEqual(tracks.map((t) => t.language), ['ar', 'es']);
    assert.deepEqual(missing, ['fr', 'de']);
    const ar = tracks[0].srt;
    assert.ok(ar.includes(`${RLE}مرحبا بكم في البرنامج.${PDF}`), 'Arabic line wrapped in RLE..PDF');
    assert.match(ar, /\n00:00:05,000 --> 00:00:08,000\n/);
  });
  await check('languages offered: transcript first, translations with lines', () => {
    assert.deepEqual(captionLanguages(T), [{ language: 'en', original: true }, { language: 'ar', original: false }, { language: 'es', original: false }]);
    assert.deepEqual(captionLanguages({ language: 'en', words: [] }), []);
  });
}

async function rules(): Promise<void> {
  await check('asked languages are cleaned and capped', () => {
    assert.deepEqual(cleanCaptionLanguages(['en', 'en', 'zh-TW', '<b>', 3]), ['en', 'zh-TW']);
    assert.equal(cleanCaptionLanguages(['en', 'es', 'fr', 'de', 'it', 'pt', 'nl']), null);
    const c = checkYoutube({ title: 'T', madeForKids: false, captions: ['en', 'es'] }, false);
    assert.ok(c.ok && c.value.captions?.join() === 'en,es');
    const none = checkYoutube({ title: 'T', madeForKids: false }, false);
    assert.ok(none.ok && none.value.captions === undefined);
  });
  await check('quota: 400 units a caption track', () => {
    assert.equal(YT_UNITS.captions, 400);
    assert.equal(uploadCost(1600, true, 2) - uploadCost(1600, true), 800);
    assert.equal(youtubeCaptionLanguage('zh'), 'zh-Hans');
    assert.equal(youtubeCaptionLanguage('zh-TW'), 'zh-Hant');
  });
  await check('the note on the post', () => {
    assert.equal(captionNote(['en', 'es'], [], [], false), null);
    assert.match(String(captionNote(['en'], ['es'], [], true)), /Captions added: English\. Captions in Spanish were not added: YouTube's daily limit/);
    assert.match(String(captionNote(['en'], [], ['fr'], false)), /No captions in French/);
  });
}

async function api(): Promise<void> {
  const http = fakePlatformHttp();
  resetStub();
  const token = 'stub-youtube-access-1';
  const read = async (a: number, b: number) => Buffer.alloc(b - a + 1);
  const videoId = await resumableUpload({ http, token: async () => token, read, chunkBytes: CHUNK_UNIT }, {
    meta: { title: 'Long one', description: '', tags: [], categoryId: '22', privacy: 'private', madeForKids: false }, total: 300_000, contentType: 'video/mp4', saveSession: async () => undefined,
  });
  await check('captions.insert: multipart snippet + SRT, read back by the fake YouTube', async () => {
    const { tracks } = captionTracks(T, { doc: DOC, durationSec: 10 }, ['en', 'ar']);
    for (const t of tracks) await insertCaption(http, token, { videoId, language: t.language, name: t.original ? '' : 'Translation', srt: t.srt });
    const held = stubCaptions(videoId);
    assert.deepEqual(held.map((c) => [c.language, c.name]), [['en', ''], ['ar', 'Translation']]);
    assert.equal(held[1].srt, tracks[1].srt, 'the SRT arrives byte for byte, RTL marks included');
  });
  await check('an unknown video is refused', async () => {
    await assert.rejects(insertCaption(http, token, { videoId: 'nope', language: 'en', name: '', srt: '1\n00:00:00,000 --> 00:00:01,000\nx\n' }), (e: unknown) => e instanceof SocialError && e.kind === 'fatal');
  });
  await check('quota refusal is kind quota; the request is multipart/related', async () => {
    const s = stubHttp([{ status: 403, json: { error: { errors: [{ reason: 'quotaExceeded' }], message: 'quota' } } }]);
    await assert.rejects(insertCaption(s.http, 'tok', { videoId: 'v', language: 'es', name: '', srt: 'x' }), (e: unknown) => e instanceof SocialError && e.kind === 'quota');
    assert.match(s.sent[0].url, /\/upload\/youtube\/v3\/captions\?part=snippet&uploadType=multipart$/);
    assert.match(s.sent[0].headers['content-type'], /^multipart\/related; boundary=/);
    assert.match(s.sent[0].body, /"language":"es"/);
  });
}

(async () => {
  await cues();
  await rules();
  await api();
  done();
})().catch((e: unknown) => { process.stderr.write(`${(e as Error).stack ?? String(e)}\n`); process.exit(1); });
