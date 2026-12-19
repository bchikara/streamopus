// Standalone check for the finished stream chat: blocked words per workspace,
// the highlight lane (YouTube Super Chats and memberships, Twitch Bits and
// subs, mapped like the alert sources), moderation against scripted fake
// platforms (YouTube liveChatMessages.delete / liveChatBans, Twitch Helix,
// Facebook Graph), the take clock and CSV export rules, and the registry as
// a follower instance (another instance holds the lease: no adapters, the
// shared snapshot, actions forwarded). No database, no Redis, no network.
//
//   run (from backend/):  npx tsx src/services/streamChat/__checks__/stream-chat-mod.check.ts

import assert from 'node:assert/strict';
import { wordMasker, maskProfanity } from '../sanitize';
import { effectiveWords, maskerFor, readChatWords, readWordsPatch } from '../blockedWords';
import { ChatHub, HIGHLIGHT_CAP, type HubTimers } from '../hub';
import { readYoutubeItem, YoutubeChatAdapter, YT_CHAT_UNITS } from '../youtubeAdapter';
import type { YtChatConsumer } from '../../youtubeChat/types';
import { readIrcLine, TwitchChatAdapter, type IrcSocket } from '../twitchAdapter';
import { twitchModerator, twitchModOff } from '../twitchModeration';
import { FacebookChatAdapter } from '../facebookAdapter';
import { parseStreamChatAction } from '../actions';
import { chatCsv, rowsFor, takeOffsetMs, type SavedChat } from '../persist';
import { actOnStreamChat, closeStreamChat, hubOf, setStreamChatDepsForChecks, watchStreamChat } from '../registry';
import { leadKey, memoryLeaseStore } from '../lease';
import { NO_MOD, type AdapterStatus, type ChatAdapter, type StreamChatMessage } from '../types';
import { memoryQuotaStore, pacificDay } from '../../social/quota';
import { memoryStore, setStudioStoreForChecks, studioStore } from '../../studioStore';
import { setChatAir, streamChatAirOf } from '../chatAir';
import { stubHttp, check, done } from '../../social/__checks__/stub';

function fakeTimers(): HubTimers & { run: (ms: number) => void } {
  let now = 1_000_000;
  let jobs: Array<{ at: number; fn: () => void; live: boolean }> = [];
  return {
    now: () => now,
    later: (ms, fn) => { const j = { at: now + ms, fn, live: true }; jobs.push(j); return () => { j.live = false; }; },
    run: (ms) => { now += ms; const due = jobs.filter((j) => j.live && j.at <= now); jobs = jobs.filter((j) => j.live && j.at > now); due.forEach((j) => j.fn()); },
  };
}
const flushAsync = () => new Promise((r) => setImmediate(r));
const settle = async () => { for (let i = 0; i < 6; i++) await flushAsync(); };

const msg = (over: Partial<StreamChatMessage> = {}): StreamChatMessage => ({ id: 'm1', platform: 'youtube', author: 'Sam', text: 'hi', masked: 'hi', at: 1, badges: [], hidden: false, ...over });

async function words(): Promise<void> {
  await check('blocked words: own words and phrases masked, starting list can be turned off, Scunthorpe safe', () => {
    const mask = wordMasker(['spoiler', 'bad word']);
    assert.equal(mask('No SPOILER please, a bad word here'), 'No S****** please, a b** **** here');
    assert.equal(mask('spoilers are fine'), 'spoilers are fine', 'whole words only');
    assert.equal(maskProfanity('Scunthorpe'), 'Scunthorpe');
    assert.equal(maskerFor({ useDefaults: false, words: ['spoiler'] })('shit spoiler'), 'shit s******');
    assert.equal(maskerFor({ useDefaults: true, words: [] })('shit'), 's***');
    assert.ok(effectiveWords({ useDefaults: true, words: ['zzz'] }).includes('fuck'));
  });
  await check('blocked words: stored value read safely, PUT bodies checked', () => {
    assert.deepEqual(readChatWords(null), { useDefaults: true, words: [] });
    assert.deepEqual(readChatWords({ useDefaults: false, words: ['A', 'a', '<b>x</b>yz', 7] }), { useDefaults: false, words: ['xyz'] });
    const cur = { useDefaults: true, words: ['old'] };
    assert.deepEqual(readWordsPatch({ words: ['Spoiler', ' spoiler '] }, cur), { ok: true, value: { useDefaults: true, words: ['spoiler'] } });
    assert.deepEqual(readWordsPatch({ useDefaults: false }, cur), { ok: true, value: { useDefaults: false, words: ['old'] } });
    assert.equal(readWordsPatch({ words: ['x'] }, cur).ok, false, 'one letter refused');
    assert.equal(readWordsPatch({ words: ['y'.repeat(41)] }, cur).ok, false, 'too long refused');
    assert.equal(readWordsPatch({ words: 'a' }, cur).ok, false);
    assert.equal(readWordsPatch({ evil: 1 }, cur).ok, false, 'unknown keys refused');
    assert.equal(readWordsPatch({ words: Array.from({ length: 201 }, (_, i) => `w${i}`) }, cur).ok, false);
  });
  await check('hub: new messages masked with the workspace list', () => {
    const hub = new ChatHub({ messages: () => undefined, statuses: () => undefined }, fakeTimers());
    hub.setMasker(maskerFor({ useDefaults: false, words: ['spoiler'] }));
    const m = hub.ingest({ platform: 'twitch', author: 'a', text: 'spoiler: shit' });
    assert.equal(m?.masked, 's******: shit');
    assert.equal(m?.text, 'spoiler: shit');
  });
}

const ytSuper = { id: 'sc1', snippet: { type: 'superChatEvent', publishedAt: new Date(2_000_000).toISOString(), displayMessage: '$5.00 from Ana: great show', superChatDetails: { amountMicros: '5000000', currency: 'USD', userComment: 'great show' } }, authorDetails: { displayName: 'Ana', channelId: 'UCana' } };

async function highlights(): Promise<void> {
  await check('highlights: YouTube Super Chat, Super Sticker, gifted memberships (alert-source mapping)', () => {
    const sc = readYoutubeItem(ytSuper);
    assert.deepEqual(sc?.highlight, { kind: 'superchat', label: 'Super Chat $5.00', amount: 5, currency: 'USD' });
    assert.equal(sc?.text, 'great show');
    assert.equal(sc?.authorId, 'UCana');
    const st = readYoutubeItem({ id: 's2', snippet: { type: 'superStickerEvent', superStickerDetails: { amountMicros: 2_000_000, currency: 'EUR' } }, authorDetails: { displayName: 'Bo' } });
    assert.equal(st?.highlight?.label, 'Super Sticker €2.00');
    assert.equal(st?.text, 'Super Sticker €2.00', 'no words: the event is the text');
    const gift = readYoutubeItem({ id: 'g', snippet: { type: 'membershipGiftingEvent', membershipGiftingDetails: { giftMembershipsCount: 5 } }, authorDetails: { displayName: 'Cy' } });
    assert.deepEqual(gift?.highlight, { kind: 'gift', label: 'Gifted 5 memberships', amount: 5 });
    assert.equal(readYoutubeItem({ id: 't', snippet: { type: 'tombstone' } }), null, 'deleted messages are not chat');
  });
  await check('highlights: Twitch Bits, resub, one gift for a community gift', () => {
    const bits = readIrcLine('@badges=;bits=100;display-name=Dee;id=b1;user-id=42 :dee!dee@dee.tmi.twitch.tv PRIVMSG #c :Cheer100 go');
    assert.deepEqual(bits?.highlight, { kind: 'bits', label: '100 Bits', amount: 100 });
    assert.equal(bits?.authorId, '42');
    const resub = readIrcLine('@display-name=Eve;id=r1;msg-id=resub;msg-param-cumulative-months=7;user-id=7 :tmi.twitch.tv USERNOTICE #c :seven months!');
    assert.equal(resub?.highlight?.label, 'Subscribed for 7 months');
    assert.equal(resub?.text, 'seven months!');
    const mass = readIrcLine('@display-name=Fay;id=g1;msg-id=submysterygift;msg-param-mass-gift-count=10 :tmi.twitch.tv USERNOTICE #c');
    assert.deepEqual(mass?.highlight, { kind: 'gift', label: 'Gifted 10 subs', amount: 10 });
    assert.equal(readIrcLine('@display-name=Fay;id=g2;msg-id=subgift;msg-param-community-gift-id=99 :tmi.twitch.tv USERNOTICE #c'), null, 'each recipient of a community gift is not counted again');
    assert.equal(readIrcLine('@display-name=Fay;id=g3;msg-id=raid :tmi.twitch.tv USERNOTICE #c'), null);
  });
  await check('highlights: a busy chat never pushes a Super Chat out of the lane', () => {
    const hub = new ChatHub({ messages: () => undefined, statuses: () => undefined }, fakeTimers());
    hub.ingest({ ...readYoutubeItem(ytSuper)!, at: undefined });
    for (let i = 0; i < 700; i++) hub.ingest({ platform: 'twitch', author: 'x', text: `m${i}` });
    const snap = hub.snapshot();
    assert.equal(snap.highlights.length, 1);
    assert.equal(snap.messages.some((m) => m.highlight), false, 'gone from the feed buffer');
    for (let i = 0; i < HIGHLIGHT_CAP + 5; i++) hub.ingest({ platform: 'twitch', author: 'x', text: `b${i}`, highlight: { kind: 'bits', label: `${i} Bits`, amount: i } });
    assert.equal(hub.snapshot().highlights.length, HIGHLIGHT_CAP);
    assert.equal(hub.ingest({ platform: 'twitch', author: 'x', text: 'y', highlight: { kind: 'nope' as 'bits', label: 'x' } })?.highlight, undefined, 'unknown kinds dropped');
  });
}

/** A stand-in for the shared reader: the check hands the adapter a page by hand. */
function fakeReader(): { subscribe: (c: YtChatConsumer) => () => void; page: () => void } {
  let consumer: YtChatConsumer | null = null;
  return {
    subscribe: (c) => { consumer = c; return () => { consumer = null; }; },
    page: () => consumer?.onPage({ t: 'page', chatId: 'chat1', items: [], first: true, backlog: false }),
  };
}

async function youtubeMod(): Promise<void> {
  const base = { token: async () => 'tok', limit: 10_000, reserve: 0, now: () => 1_000_000, sessionId: 's1', accountId: 'acc1' };
  await check('YouTube moderation: off without force-ssl, with the reason and an Allow link', async () => {
    const { http, sent } = stubHttp([]);
    const yt = new YoutubeChatAdapter({ ...base, http, quota: memoryQuotaStore(), subscribe: fakeReader().subscribe });
    assert.deepEqual(yt.current().mod.allow, { platform: 'youtube' });
    assert.equal((await yt.moderate(msg({ externalId: 'e1' }), 'delete')).ok, false);
    assert.equal(sent.length, 0);
  });
  await check('YouTube moderation: delete, timeout (temporary 300 s), ban (permanent), quota counted', async () => {
    const quota = memoryQuotaStore();
    const { http, sent } = stubHttp([{ status: 204 }, { status: 200, json: {} }, { status: 200, json: {} }, { status: 403, json: {} }]);
    const reader = fakeReader();
    const yt = new YoutubeChatAdapter({ ...base, http, quota, canModerate: true, subscribe: reader.subscribe });
    let state = '';
    yt.start({ push: () => undefined, status: (s) => { state = s.state; } });
    reader.page();
    assert.equal(state, 'connected');
    assert.ok(yt.current().mod.delete && yt.current().mod.ban);
    assert.ok((await yt.moderate(msg({ externalId: 'e1', authorId: 'UCx' }), 'delete')).ok);
    assert.equal(sent[0].method, 'DELETE');
    assert.match(sent[0].url, /liveChat\/messages\?id=e1$/);
    assert.ok((await yt.moderate(msg({ authorId: 'UCx' }), 'timeout', 300)).ok);
    assert.deepEqual(JSON.parse(sent[1].body), { snippet: { liveChatId: 'chat1', type: 'temporary', banDurationSeconds: 300, bannedUserDetails: { channelId: 'UCx' } } });
    assert.match(sent[1].url, /liveChat\/bans\?part=snippet$/);
    assert.ok((await yt.moderate(msg({ authorId: 'UCx' }), 'ban')).ok);
    assert.equal(JSON.parse(sent[2].body).snippet.type, 'permanent');
    const refused = await yt.moderate(msg({ authorId: 'UCx' }), 'ban');
    assert.equal(refused.ok, false);
    assert.equal(await quota.used(pacificDay(1_000_000)), YT_CHAT_UNITS.delete + 3 * YT_CHAT_UNITS.ban);
    assert.equal((await yt.moderate(msg({}), 'timeout')).ok, false, 'no author id: refused before any call');
    assert.equal(sent.length, 4);
    yt.stop();
  });
  await check('YouTube moderation: never spends the upload reserve', async () => {
    const quota = memoryQuotaStore();
    const { http, sent } = stubHttp([]);
    const reader = fakeReader();
    const yt = new YoutubeChatAdapter({ ...base, http, quota, canModerate: true, limit: 300, reserve: 200, subscribe: reader.subscribe });
    yt.start({ push: () => undefined, status: () => undefined });
    reader.page();
    const r = await yt.moderate(msg({ authorId: 'UCx' }), 'ban');
    assert.equal(r.ok, false);
    assert.match(r.ok ? '' : r.message, /quota/);
    assert.equal(sent.length, 0);
    yt.stop();
  });
}

function fakeSocket(): IrcSocket {
  return { onopen: null, onmessage: null, onclose: null, onerror: null, send() { /* fake */ }, close() { /* fake */ } };
}

async function twitchMod(): Promise<void> {
  await check('Twitch moderation: Helix delete, timeout with duration, ban without, as the broadcaster', async () => {
    const { http, sent } = stubHttp([{ status: 204 }, { status: 200, json: { data: [] } }, { status: 200, json: { data: [] } }, { status: 400, json: { message: 'already banned' } }]);
    const mod = twitchModerator({ http, clientId: 'cid', broadcasterId: '100', token: async () => 'tok' });
    assert.ok((await mod.run(msg({ platform: 'twitch', externalId: 'abc', authorId: '42' }), 'delete')).ok);
    assert.equal(sent[0].method, 'DELETE');
    assert.equal(sent[0].url, 'https://api.twitch.tv/helix/moderation/chat?broadcaster_id=100&moderator_id=100&message_id=abc');
    assert.equal(sent[0].headers['client-id'], 'cid');
    assert.equal(sent[0].headers.authorization, 'Bearer tok');
    assert.ok((await mod.run(msg({ platform: 'twitch', authorId: '42' }), 'timeout', 300)).ok);
    assert.deepEqual(JSON.parse(sent[1].body), { data: { user_id: '42', reason: 'Moderated from Cue', duration: 300 } });
    assert.ok((await mod.run(msg({ platform: 'twitch', authorId: '42' }), 'ban')).ok);
    assert.equal(JSON.parse(sent[2].body).data.duration, undefined, 'a ban has no duration');
    const r = await mod.run(msg({ platform: 'twitch', authorId: '42' }), 'ban');
    assert.equal(r.ok, false);
  });
  await check('Twitch moderation: adapter offers it only when connected, with the reason otherwise', async () => {
    const off = new TwitchChatAdapter({ channel: 'chan', open: () => fakeSocket(), mod: twitchModOff('Moderating Twitch chat needs permission from your Twitch account.', true) });
    assert.deepEqual(off.current().mod.allow, { platform: 'twitch' });
    const sockets: IrcSocket[] = [];
    const { http } = stubHttp([{ status: 204 }]);
    const on = new TwitchChatAdapter({ channel: 'chan', open: () => { const s = fakeSocket(); sockets.push(s); return s; }, mod: twitchModerator({ http, clientId: 'c', broadcasterId: '1', token: async () => 't' }) });
    on.start({ push: () => undefined, status: () => undefined });
    assert.equal(on.current().mod.delete, false, 'connecting: off');
    sockets[0].onmessage?.({ data: ':me!me@me JOIN #chan\r\n' });
    assert.equal(on.current().mod.delete, true);
    assert.ok((await on.moderate(msg({ platform: 'twitch', externalId: 'x' }), 'delete')).ok);
    on.stop();
  });
}

async function facebook(): Promise<void> {
  await check('Facebook: finds the live video, reads new comments oldest first, deletes, no ban', async () => {
    const { http, sent } = stubHttp([
      { status: 200, json: { data: [{ id: 'lv1' }] } },
      { status: 200, json: { data: [
        { id: 'c2', message: 'second', created_time: new Date(1_000_500).toISOString(), from: { id: 'u2', name: 'Bo' } },
        { id: 'c1', message: 'first', created_time: new Date(1_000_400).toISOString(), from: { id: 'u1', name: 'Al' } },
        { id: 'c0', message: 'old', created_time: new Date(900_000).toISOString(), from: { id: 'u0', name: 'Old' } },
      ] } },
      { status: 200, json: {} },
    ]);
    const fb = new FacebookChatAdapter({ http, pageId: 'p1', token: async () => 'ptok', canComment: true, now: () => 1_000_000, wait: () => () => undefined });
    const got: string[] = [];
    fb.start({ push: (m) => got.push(`${m.author}:${m.text}`), status: () => undefined });
    await (fb as unknown as { tick: () => Promise<void> }).tick();
    assert.match(sent[0].url, /\/p1\/live_videos\?broadcast_status=/);
    assert.match(sent[1].url, /\/lv1\/comments\?order=reverse_chronological/);
    assert.deepEqual(got, ['Al:first', 'Bo:second'], 'older than the start skipped');
    assert.equal(fb.current().mod.ban, false);
    assert.ok((await fb.moderate(msg({ platform: 'facebook', externalId: 'c1' }), 'delete')).ok);
    assert.equal(sent[2].method, 'DELETE');
    assert.equal((await fb.moderate(msg({ platform: 'facebook', externalId: 'c1' }), 'ban')).ok, false);
    fb.stop();
  });
  await check('Facebook: without the comment permissions it says so and offers Allow', () => {
    const { http } = stubHttp([]);
    const fb = new FacebookChatAdapter({ http, pageId: 'p', token: async () => 't', canComment: false });
    assert.equal(fb.current().state, 'not-connected');
    assert.deepEqual(fb.current().mod.allow, { platform: 'facebook' });
  });
}

async function saving(): Promise<void> {
  await check('take clock: from the take start, pauses cut, a paused moment sits at the pause', () => {
    const take = { takeId: 't', hostId: 'a'.repeat(24), startMs: 10_000, pauses: [{ from: 20_000, to: 25_000 }], pausedAt: 40_000 };
    assert.equal(takeOffsetMs(9_000, take), null);
    assert.equal(takeOffsetMs(15_000, take), 5_000);
    assert.equal(takeOffsetMs(22_000, take), 10_000);
    assert.equal(takeOffsetMs(30_000, take), 15_000);
    assert.equal(takeOffsetMs(45_000, take), 25_000);
    const rows = rowsFor('b'.repeat(24), [msg({ at: 9_000 }), msg({ id: 'm2', at: 15_000, highlight: { kind: 'bits', label: '5 Bits', amount: 5 } })], take, 0);
    assert.equal(rows.length, 1, 'before the take: not saved');
    assert.equal(rows[0].takeMs, 5_000);
    assert.equal((rows[0] as { authorId?: string }).authorId, undefined, 'no platform user id saved');
  });
  await check('CSV: quoted, formulas made inert, CRLF', () => {
    const row: SavedChat = { mid: 'a', platform: 'youtube', author: '=cmd()', text: 'say "hi", ok', badges: [], takeMs: 3_723_000, at: new Date(0), hidden: true, removed: 'ban', highlight: { kind: 'superchat', label: 'Super Chat $5.00' } };
    const csv = chatCsv([row]);
    const [head, line] = csv.split('\r\n');
    assert.equal(head, 'take_time,take_ms,sent_at,platform,author,message,highlight,hidden,removed');
    assert.equal(line, '"1:02:03","3723000","1970-01-01T00:00:00.000Z","youtube","\'=cmd()","say ""hi"", ok","Super Chat $5.00","yes","ban"');
  });
}

async function actions(): Promise<void> {
  await check('actions: moderation shapes parsed, anything else refused', () => {
    assert.deepEqual(parseStreamChatAction({ type: 'ban', id: 'abc' }), { type: 'ban', id: 'abc' });
    assert.deepEqual(parseStreamChatAction({ type: 'timeout', id: 'abc', seconds: 99999 }), { type: 'timeout', id: 'abc' });
    assert.equal(parseStreamChatAction({ type: 'delete' }), null);
  });
  setStudioStoreForChecks(memoryStore());
  const t = fakeTimers();
  const marks: Array<{ mid: string; patch: unknown }> = [];
  const modded: string[] = [];
  const status: AdapterStatus = { platform: 'youtube', state: 'connected', reason: '', canReply: false, replyReason: 'x', mod: { delete: true, timeout: true, ban: false, reason: 'no ban' } };
  const yt: ChatAdapter = {
    platform: 'youtube', start: (ctx) => ctx.status(status), stop: () => undefined, current: () => status, send: async () => ({ ok: false, message: 'x' }),
    moderate: async (m, action) => { if (!status.mod[action]) return { ok: false, message: status.mod.reason }; modded.push(`${action}:${m.id}`); return { ok: true }; },
  };
  setStreamChatDepsForChecks({ build: async () => [yt], timers: t, sink: { save: async () => 0, mark: async (_s, mid, patch) => { marks.push({ mid, patch }); } } });
  const S = 'c'.repeat(24);
  const emitted: string[] = [];
  await check('registry: moderation removes on the platform, takes it off stream, marks the saved copy', async () => {
    await watchStreamChat((_r, e) => { emitted.push(e); }, S, 's1');
    const m = hubOf(S)!.ingest({ platform: 'youtube', author: 'Troll', text: 'spam', authorId: 'UCt', externalId: 'e1' })!;
    await setChatAir(S, { id: m.id, platform: 'youtube', author: 'Troll', text: 'spam', at: 1 });
    assert.deepEqual(await actOnStreamChat(() => undefined, S, { type: 'delete', id: m.id }), { ok: true, air: true });
    assert.equal(await streamChatAirOf(S), null);
    assert.deepEqual(modded, [`delete:${m.id}`]);
    assert.equal(hubOf(S)!.find(m.id)?.removed, 'deleted');
    assert.deepEqual(marks, [{ mid: m.id, patch: { removed: 'deleted' } }]);
    const no = await actOnStreamChat(() => undefined, S, { type: 'ban', id: m.id });
    assert.deepEqual(no, { ok: false, message: 'no ban' });
    assert.equal((await actOnStreamChat(() => undefined, S, { type: 'air', id: m.id })).ok, false, 'removed messages cannot go on stream');
    await actOnStreamChat(() => undefined, S, { type: 'hide', id: m.id });
    assert.deepEqual(marks[1], { mid: m.id, patch: { hidden: true } });
    closeStreamChat(S);
  });
}

async function follower(): Promise<void> {
  const t = fakeTimers();
  const leases = memoryLeaseStore(t.now);
  await leases.claim(leadKey('d'.repeat(24)), 'other-instance', 30_000);
  let built = 0;
  const forwarded: unknown[] = [];
  setStreamChatDepsForChecks({
    build: async () => { built++; return []; }, timers: t, leases, instance: 'this-instance',
    forward: async (_s, a) => { forwarded.push(a); return { ok: true }; },
  });
  const S = 'd'.repeat(24);
  await check('registry as a follower: no adapters here, the leader\'s snapshot, actions forwarded, takes over when the lease runs out', async () => {
    const shared = { messages: [msg({ id: 'x1', text: 'from the leader' })], highlights: [], statuses: [{ platform: 'youtube', state: 'connected', reason: '', canReply: false, replyReason: '', mod: NO_MOD('') }], mask: false };
    await studioStore().set(`studio:streamchat-snap:${S}`, JSON.stringify(shared), 60);
    const snap = await watchStreamChat(() => undefined, S, 'sock');
    assert.equal(built, 0, 'the other instance polls; this one does not');
    assert.equal(snap.messages[0].text, 'from the leader');
    assert.equal(snap.mask, false);
    assert.deepEqual(await actOnStreamChat(() => undefined, S, { type: 'hide', id: 'x1' }), { ok: true });
    assert.deepEqual(forwarded, [{ type: 'hide', id: 'x1' }]);
    // The leader stops renewing: after the TTL the next heartbeat takes over.
    t.run(31_000); await settle();
    assert.equal(built, 1, 'took over and started the adapters');
    assert.equal(await leases.claim(leadKey(S), 'other-instance', 30_000), false, 'the old leader cannot come back while this one renews');
    closeStreamChat(S);
    await settle();
    assert.equal(await leases.claim(leadKey(S), 'other-instance', 30_000), true, 'closing let go of the lease');
  });
}

async function main(): Promise<void> {
  await words();
  await highlights();
  await youtubeMod();
  await twitchMod();
  await facebook();
  await saving();
  await actions();
  await follower();
  done();
}

main().catch((error: Error) => { process.stderr.write(`${error.stack ?? error.message}\n`); process.exit(1); });
