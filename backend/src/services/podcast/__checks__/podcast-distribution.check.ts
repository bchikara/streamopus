// Check for podcast directory distribution (the Distribution tab): the directory list
// (../directories.ts: https submit pages, live links only on the directory's own host, dates
// kept as the status moves), the owner email in the feed (../emailExposure.ts: always, hidden,
// for N days and then gone by itself), funding and verification tags (../distributionFields.ts
// and their place in the built feed), the checklist and per-directory readiness
// (../feedValidation.ts, ../distributionView.ts), the cover colour model read from bytes
// (../cover.ts) and the Podcast Index add (../podcastIndex.ts) with a fake fetch.
//
//   run (from backend/):  npx tsx src/services/podcast/__checks__/podcast-distribution.check.ts
//
// Pure: nothing running, no network.

import { createHash } from 'crypto';
import { applyDirectoryUpdate, DIRECTORIES, directoryById, directoryUpdate } from '../directories';
import { emailHiddenAt, emailSettingsFor, emailState, feedEmail } from '../emailExposure';
import { fundingList, txtList } from '../distributionFields';
import { readinessFor, validateFeed, type ValidationInput } from '../feedValidation';
import { distributionView } from '../distributionView';
import { addByFeedUrl, podcastIndexHeaders, type FetchLike } from '../podcastIndex';
import { coverColor } from '../cover';
import { buildFeed, type FeedShow } from '../feedXml';
import { feedProblems } from '../feedCheck';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) { pass++; process.stdout.write(`  ok   ${name}\n`); }
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}

const NOW = new Date('2026-11-30T12:00:00Z');
const DAY = 86_400_000;

function directoriesList(): void {
  const ids = DIRECTORIES.map((d) => d.id);
  check(new Set(ids).size === ids.length, 'directory ids are unique');
  for (const want of ['apple', 'spotify', 'youtube', 'amazon', 'podcastindex']) check(ids.includes(want), `lists ${want}`);
  for (const d of DIRECTORIES) {
    if (d.via === 'direct') check(Boolean(d.submitUrl && /^https:\/\//.test(d.submitUrl)), `${d.id}: submit page is https`, d.submitUrl);
    else check(!d.submitUrl, `${d.id}: lists shows from another directory, no submit page`);
    check(d.steps.length > 0 && d.wait.length > 0, `${d.id}: has steps and a wait`);
    if (d.verify === 'email-code') check(d.requires.includes('ownerEmail'), `${d.id}: email-code directory requires the owner email`);
  }
  check(DIRECTORIES.filter((d) => d.api).map((d) => d.id).join() === 'podcastindex', 'only Podcast Index claims an API add');
}

function directoryUpdates(): void {
  const spotify = directoryById('spotify');
  if (!spotify) { check(false, 'spotify found'); return; }
  check(typeof directoryUpdate(spotify, { status: 'nope' }) === 'string', 'unknown status refused');
  check(JSON.stringify(directoryUpdate(spotify, { status: 'submitted', url: 'https://x.test' })) === '{"status":"submitted"}', 'url ignored unless live');
  check(typeof directoryUpdate(spotify, { status: 'live', url: 'https://evil.test/show/1' }) === 'string', 'live link on another host refused');
  check(typeof directoryUpdate(spotify, { status: 'live', url: 'http://open.spotify.com/show/1' }) === 'string', 'http live link refused');
  check(typeof directoryUpdate(spotify, { status: 'live', url: 'https://user:pw@open.spotify.com/show/1' }) === 'string', 'credentials in a live link refused');
  const live = directoryUpdate(spotify, { status: 'live', url: ' https://open.spotify.com/show/abc ' });
  check(typeof live !== 'string' && live.url === 'https://open.spotify.com/show/abc', 'live link on open.spotify.com kept', live);

  const t1 = new Date(NOW.getTime() - 2 * DAY);
  const a = applyDirectoryUpdate([], 'spotify', { status: 'submitted' }, t1);
  check(a.length === 1 && a[0].submittedAt?.getTime() === t1.getTime() && !a[0].liveAt, 'submitted sets submittedAt');
  const b = applyDirectoryUpdate(a, 'spotify', { status: 'live', url: 'https://open.spotify.com/show/abc' }, NOW);
  check(b.length === 1 && b[0].submittedAt?.getTime() === t1.getTime() && b[0].liveAt?.getTime() === NOW.getTime(), 'live keeps submittedAt, sets liveAt');
  const c = applyDirectoryUpdate(b, 'spotify', { status: 'live' }, NOW);
  check(c[0].url === 'https://open.spotify.com/show/abc', 'live without a new link keeps the old one');
  const d = applyDirectoryUpdate(c, 'spotify', { status: 'not-submitted' }, NOW);
  check(!d[0].submittedAt && !d[0].liveAt && !d[0].url, 'back to not submitted clears dates and link');
}

function emailExposure(): void {
  const email = 'host@cue.test';
  check(feedEmail({ ownerEmail: email }, NOW) === email, 'no setting = always in the feed (as before)');
  check(feedEmail({ ownerEmail: email, emailInFeed: 'hidden' }, NOW) === undefined, 'hidden: not in the feed');
  check(feedEmail({ ownerEmail: email, emailInFeed: 'temporary', emailUntil: new Date(NOW.getTime() + DAY) }, NOW) === email, 'temporary: in the feed before it runs out');
  check(feedEmail({ ownerEmail: email, emailInFeed: 'temporary', emailUntil: new Date(NOW.getTime() - 1) }, NOW) === undefined, 'temporary: gone after it runs out');
  check(feedEmail({ ownerEmail: '  ', emailInFeed: 'always' }, NOW) === undefined, 'blank email never in the feed');
  const until = new Date(NOW.getTime() - DAY);
  check(emailHiddenAt({ ownerEmail: email, emailInFeed: 'temporary', emailUntil: until }, NOW)?.getTime() === until.getTime(), 'hidden-at moves Last-Modified when it ran out');
  check(emailHiddenAt({ ownerEmail: email, emailInFeed: 'always' }, NOW) === null, 'no hidden-at for always');

  const s = emailSettingsFor('temporary', undefined, NOW);
  check(typeof s !== 'string' && s.emailUntil?.getTime() === NOW.getTime() + 7 * DAY, 'temporary defaults to 7 days');
  check(typeof emailSettingsFor('temporary', 31, NOW) === 'string', 'more than 30 days refused');
  check(typeof emailSettingsFor('temporary', 0, NOW) === 'string', '0 days refused');
  check(typeof emailSettingsFor('sometimes', 3, NOW) === 'string', 'unknown mode refused');
  const h = emailSettingsFor('hidden', 9, NOW);
  check(typeof h !== 'string' && h.emailUntil === null, 'hidden clears the end date');
  const st = emailState({ ownerEmail: email, emailInFeed: 'temporary', emailUntil: new Date(NOW.getTime() + 2.5 * DAY) }, NOW);
  check(st.visible && st.daysLeft === 3 && st.mode === 'temporary', 'state shows days left', st);
}

function extras(): void {
  check(typeof fundingList('x') === 'string', 'funding must be a list');
  check(typeof fundingList([{ url: 'http://pay.test', text: 'Hi' }]) === 'string', 'funding needs https');
  check(typeof fundingList([{ url: 'https://pay.test', text: '' }]) === 'string', 'funding needs a label');
  check(typeof fundingList([{ url: 'https://pay.test', text: 'x'.repeat(129) }]) === 'string', 'funding label at most 128');
  check(typeof fundingList(Array.from({ length: 5 }, () => ({ url: 'https://pay.test', text: 'a' }))) === 'string', 'at most 4 funding links');
  const f = fundingList([{ url: ' https://pay.test/me ', text: ' Support the show ' }]);
  check(Array.isArray(f) && f[0].url === 'https://pay.test/me' && f[0].text === 'Support the show', 'funding trimmed and kept');
  check(typeof txtList([{ value: '' }]) === 'string', 'txt needs a value');
  check(typeof txtList([{ value: 'a', purpose: 'two words' }]) === 'string', 'txt purpose is one word');
  const t = txtList([{ value: 'token-123', purpose: 'verify' }, { value: 'plain' }]);
  check(Array.isArray(t) && t.length === 2 && t[0].purpose === 'verify' && !('purpose' in t[1]), 'txt kept with and without purpose');
}

const show = (over: Partial<FeedShow> = {}): FeedShow => ({
  title: 'Show & Tell', author: 'Sam', description: 'About things', language: 'en', explicit: false, category: 'Technology',
  ownerName: 'Sam', ownerEmail: 'host@cue.test', type: 'episodic', guid: '917393e3-1b1e-5cef-ace4-edaa54e1f810', locked: true,
  coverUrl: 'https://api.cue.test/api/pod/x/cover.jpg', feedUrl: 'https://api.cue.test/api/pod/x/feed.xml', updatedAt: NOW, ...over,
});
const ep = { guid: 'g1', title: 'One', notes: '', publishedAt: NOW, enclosureUrl: 'https://api.cue.test/api/pod/x/e/g1.mp3', type: 'audio/mpeg', sizeBytes: 1000, durationSec: 60, transcripts: [] };

function feedTags(): void {
  const xml = buildFeed(show({ funding: [{ url: 'https://pay.test/?a=1&b=2', text: 'Support <us>' }], txt: [{ purpose: 'verify', value: 'tok&1' }] }), [ep]);
  check(xml.includes('<podcast:funding url="https://pay.test/?a=1&amp;b=2">Support &lt;us&gt;</podcast:funding>'), 'funding escaped in the feed');
  check(xml.includes('<podcast:txt purpose="verify">tok&amp;1</podcast:txt>'), 'txt escaped in the feed');
  check(feedProblems(xml).length === 0, 'feed with extras has no problems', feedProblems(xml));
  const hidden = buildFeed(show({ ownerEmail: undefined }), [ep]);
  check(!hidden.includes('host@cue.test') && !hidden.includes('<itunes:owner>'), 'hidden email: nowhere in the feed');
  check(feedProblems(hidden).every((p) => /itunes:(owner|email)/.test(p)), 'hidden email: only owner/email reported', feedProblems(hidden));
  check(feedProblems(xml.replace('917393e3-1b1e-5cef-ace4-edaa54e1f810', 'not-a-uuid')).some((p) => /podcast:guid/.test(p)), 'a broken podcast:guid is reported');
}

const goodInput = (over: Partial<ValidationInput['show']> = {}): ValidationInput => ({
  show: {
    title: 'Show', author: 'Sam', description: 'About', category: 'Technology', language: 'en', explicit: false,
    hasEmail: true, emailVisible: true, guid: 'g', cover: { type: 'image/jpeg', size: 3000, color: 'rgb' }, ...over,
  },
  episodes: [{ guid: 'g1', title: 'One', type: 'audio/mpeg', sizeBytes: 1000 }],
  probes: [{ guid: 'g1', title: 'One', exists: true, size: 1000, expected: 1000 }],
  feedProblems: [],
});

function checklist(): void {
  const all = validateFeed(goodInput());
  check(all.every((c) => c.state === 'pass'), 'a complete show passes every line', all.filter((c) => c.state !== 'pass'));
  check(DIRECTORIES.every((d) => readinessFor(d, all).ready), 'and every directory is ready');
  check(all.every((c) => !c.fix), 'no fix shown on passing lines');

  const cmyk = validateFeed(goodInput({ cover: { type: 'image/jpeg', size: 3000, color: 'cmyk' } }));
  check(cmyk.find((c) => c.id === 'artwork')?.state === 'fail', 'CMYK cover fails');
  const small = validateFeed(goodInput({ cover: { type: 'image/png', size: 1400, color: 'rgb' } }));
  check(small.find((c) => c.id === 'artwork')?.state === 'warn', '1400 px RGB cover is a warning, not a failure');
  const apple = directoryById('apple');
  const spotify = directoryById('spotify');
  if (!apple || !spotify) { check(false, 'apple and spotify found'); return; }

  const hidden = validateFeed(goodInput({ emailVisible: false }));
  check(hidden.find((c) => c.id === 'ownerEmail')?.state === 'warn', 'hidden email is a warning');
  check(readinessFor(apple, hidden).ready, 'Apple (account sign-in) is ready with the email hidden');
  const sp = readinessFor(spotify, hidden);
  check(!sp.ready && sp.blocking[0]?.id === 'ownerEmail', 'Spotify (email code) is blocked by the hidden email', sp);

  const empty = validateFeed({ ...goodInput(), episodes: [], probes: [] });
  check(empty.find((c) => c.id === 'episodes')?.state === 'fail', 'no episodes fails');
  check(!readinessFor(apple, empty).ready, 'no directory takes an empty feed');
  const missing = validateFeed({ ...goodInput(), probes: [{ guid: 'g1', title: 'One', exists: false }] });
  check(missing.find((c) => c.id === 'enclosures')?.state === 'fail', 'a missing file fails the enclosure line');
  const wrongSize = validateFeed({ ...goodInput(), probes: [{ guid: 'g1', title: 'One', exists: true, size: 5, expected: 1000 }] });
  check(wrongSize.find((c) => c.id === 'enclosures')?.state === 'fail', 'a size mismatch fails the enclosure line');
  const noTitle = validateFeed(goodInput({ title: ' ' }));
  check(noTitle.find((c) => c.id === 'title')?.fix !== undefined, 'a failing line carries its fix');
}

function view(): void {
  const checks = validateFeed(goodInput({ emailVisible: false }));
  const v = distributionView({
    feedUrl: 'https://f', checks, directories: [{ id: 'spotify', status: 'submitted', submittedAt: NOW, updatedAt: NOW }],
    email: { ownerEmail: 'host@cue.test', emailInFeed: 'hidden' }, funding: [], txt: [], podcastIndexAvailable: false, now: NOW,
  });
  check(v.directories.length === DIRECTORIES.length, 'view lists every directory');
  const sp = v.directories.find((d) => d.id === 'spotify');
  check(sp?.status === 'submitted' && sp.submittedAt === NOW.toISOString() && !sp.ready, 'stored status merged with readiness', sp);
  check(v.directories.find((d) => d.id === 'apple')?.status === 'not-submitted', 'others default to not submitted');
  check(!JSON.stringify(v).includes('hosts'), 'host patterns stay on the server');
  check(v.email.mode === 'hidden' && !v.email.visible && v.email.address === 'host@cue.test', 'email state for the owner');
}

function cover(): void {
  const png = (colorType: number) => {
    const b = Buffer.alloc(33);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
    b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'ascii'); b.writeUInt32BE(3000, 16); b.writeUInt32BE(3000, 20);
    b[24] = 8; b[25] = colorType;
    return b;
  };
  check(coverColor(png(2)) === 'rgb' && coverColor(png(6)) === 'rgb', 'PNG truecolour is rgb');
  check(coverColor(png(0)) === 'gray' && coverColor(png(3)) === 'palette', 'PNG grey and palette read');
  const jpeg = (components: number) => {
    const app0 = Buffer.from([0xff, 0xe0, 0x00, 0x04, 0x00, 0x00]);
    const sofLen = 8 + 3 * components;
    const sof = Buffer.alloc(2 + sofLen);
    sof[0] = 0xff; sof[1] = 0xc0; sof.writeUInt16BE(sofLen, 2); sof[4] = 8; sof.writeUInt16BE(3000, 5); sof.writeUInt16BE(3000, 7); sof[9] = components;
    return Buffer.concat([Buffer.from([0xff, 0xd8]), app0, sof, Buffer.alloc(4)]);
  };
  check(coverColor(jpeg(3)) === 'rgb', 'JPEG 3 components is rgb');
  check(coverColor(jpeg(4)) === 'cmyk', 'JPEG 4 components is cmyk');
  check(coverColor(jpeg(1)) === 'gray', 'JPEG 1 component is gray');
  check(coverColor(Buffer.from('GIF89a')) === 'unknown', 'other files unknown');
}

async function podcastIndex(): Promise<void> {
  const keys = { key: 'K', secret: 'S' };
  const h = podcastIndexHeaders(keys, NOW);
  const date = String(Math.floor(NOW.getTime() / 1000));
  check(h['X-Auth-Date'] === date && h.Authorization === createHash('sha1').update(`KS${date}`).digest('hex'), 'auth header is sha1(key+secret+date)');
  const calls: string[] = [];
  const fake = (status: number, body: unknown): FetchLike => async (url) => { calls.push(url); return { ok: status < 300, status, json: async () => body }; };
  const ok = await addByFeedUrl('https://api.cue.test/api/pod/x/feed.xml', keys, fake(200, { status: 'true', feedId: 42, existed: 'false' }), NOW);
  check(ok.ok && ok.url === 'https://podcastindex.org/podcast/42' && !ok.existed, 'add answers the Podcast Index page', ok);
  check(calls[0]?.endsWith(`?url=${encodeURIComponent('https://api.cue.test/api/pod/x/feed.xml')}`), 'feed address sent encoded');
  const refused = await addByFeedUrl('https://f.test/feed.xml', keys, fake(401, {}), NOW);
  check(!refused.ok && /key/.test(refused.message), 'a refused key says so');
  const said = await addByFeedUrl('https://f.test/feed.xml', keys, fake(200, { status: 'false', description: 'Invalid feed' }), NOW);
  check(!said.ok && said.message.includes('Invalid feed'), 'Podcast Index reason passed on');
  const before = calls.length;
  const http = await addByFeedUrl('http://localhost/feed.xml', keys, fake(200, {}), NOW);
  check(!http.ok && calls.length === before, 'a non-https feed is never sent');
  const down = await addByFeedUrl('https://f.test/feed.xml', keys, async () => { throw new Error('offline'); }, NOW);
  check(!down.ok, 'no answer is a plain failure');
}

async function main(): Promise<void> {
  directoriesList();
  directoryUpdates();
  emailExposure();
  extras();
  feedTags();
  checklist();
  view();
  cover();
  await podcastIndex();
  process.stdout.write(`\npodcast-distribution: ${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
}

void main();
