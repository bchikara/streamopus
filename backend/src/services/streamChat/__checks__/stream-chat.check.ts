// Standalone check for the combined stream chat: cleaning, the ring buffer,
// the hub's batching and dedupe, the YouTube poller against a scripted fake
// (interval from the API, quota reserve, quotaExceeded), Twitch IRC parsing
// over a fake socket, the action parser, and the registry's hide / show on
// stream / reply rules. No database, no Redis, no network.
//
//   run (from backend/):  npx tsx src/services/streamChat/__checks__/stream-chat.check.ts

import assert from 'node:assert/strict';
import { cleanText, maskProfanity, stripHtml, MAX_TEXT } from '../sanitize';
import { RingBuffer } from '../ringBuffer';
import { BUFFER_CAP, ChatHub, MAX_BATCH, type HubTimers } from '../hub';
import { YoutubeChatAdapter, YT_CHAT_UNITS } from '../youtubeAdapter';
import { fakeYoutubeChatHub } from '../../youtubeChat/__checks__/fakeHub';
import { TwitchChatAdapter, readIrcLine, type IrcSocket } from '../twitchAdapter';
import { parseStreamChatAction } from '../actions';
import { actOnStreamChat, applyCueEvent, closeStreamChat, hubOf, pushStreamChat, sendCueEvent, setStreamChatDepsForChecks, unwatchStreamChat, watchStreamChat, IDLE_MS } from '../registry';
import { cueAdapter, cueWireOf } from '../platformDesigns';
import { parseCueEvent, type CueEvent } from '../cueEvents';
import { NO_MOD, notConnected, type AdapterStatus, type ChatAdapter, type IncomingChat, type StreamChatMessage } from '../types';
import { pacificDay } from '../../social/quota';
import { memoryStore, setStudioStoreForChecks } from '../../studioStore';
import { stubHttp, check, done } from '../../social/__checks__/stub';

/** A clock and timer queue the checks advance by hand. */
function fakeTimers(): HubTimers & { run: (ms: number) => void; pending: () => number } {
  let now = 1_000_000;
  let jobs: Array<{ at: number; fn: () => void; live: boolean }> = [];
  return {
    now: () => now,
    later: (ms, fn) => { const j = { at: now + ms, fn, live: true }; jobs.push(j); return () => { j.live = false; }; },
    run: (ms) => {
      now += ms;
      const due = jobs.filter((j) => j.live && j.at <= now);
      jobs = jobs.filter((j) => j.live && j.at > now);
      due.forEach((j) => j.fn());
    },
    pending: () => jobs.filter((j) => j.live).length,
  };
}

const flushAsync = () => new Promise((r) => setImmediate(r));

async function cleaning(): Promise<void> {
  await check('HTML stripped, entities decoded, no tag survives', () => {
    assert.equal(stripHtml('<b>hi</b> &amp; <script>x()</script>'), 'hi & x()');
    assert.ok(!/[<>]/.test(stripHtml('<<b>script>alert(1)<</b>/script>')));
    assert.equal(cleanText('&lt;img src=x onerror=1&gt;'), 'img src=x onerror=1');
  });
  await check('text one line, control and bidi characters out, capped', () => {
    assert.equal(cleanText('a\n\tb‮c\u0000'), 'a b c');
    const long = cleanText('x'.repeat(MAX_TEXT + 50));
    assert.equal(Array.from(long).length, MAX_TEXT);
    assert.ok(long.endsWith('…'));
    assert.equal(cleanText(42), '');
  });
  await check('profanity masked keeping the first letter', () => {
    assert.equal(maskProfanity('what the fuck, Shit happens'), 'what the f***, S*** happens');
    assert.equal(maskProfanity('Scunthorpe classic'), 'Scunthorpe classic');
  });
}

async function buffers(): Promise<void> {
  await check('ring buffer keeps the newest cap items in order', () => {
    const r = new RingBuffer<number>(3);
    [1, 2, 3, 4, 5].forEach((n) => r.push(n));
    assert.deepEqual(r.toArray(), [3, 4, 5]);
    assert.equal(r.find((n) => n === 4), 4);
    assert.equal(r.find((n) => n === 1), undefined);
  });
  await check('hub: batches pushes, dedupes, caps the buffer, cleans', () => {
    const t = fakeTimers();
    const batches: StreamChatMessage[][] = [];
    let n = 0;
    const hub = new ChatHub({ messages: (b) => batches.push(b), statuses: () => undefined }, t, () => `m${n++}`);
    for (let i = 0; i < BUFFER_CAP + 20; i++) hub.ingest({ platform: 'twitch', author: '<i>Sam</i>', text: `hello ${i}`, externalId: `e${i}` });
    assert.equal(hub.ingest({ platform: 'twitch', author: 'Sam', text: 'again', externalId: 'e5' }), null, 'repeat dropped');
    assert.equal(hub.ingest({ platform: 'youtube', author: 'A', text: '<br>' }), null, 'empty dropped');
    assert.equal(batches.length, 0, 'nothing pushed before the flush tick');
    t.run(500);
    assert.equal(batches.length, 1);
    assert.equal(batches[0].length, MAX_BATCH, 'a burst sends only the newest batch');
    assert.equal(hub.snapshot().messages.length, BUFFER_CAP);
    assert.equal(hub.snapshot().messages[0].author, 'Sam');
  });
}

function ytChatPage(ids: string[], interval: number, extra: Record<string, unknown> = {}) {
  return { status: 200, json: { nextPageToken: 'p2', pollingIntervalMillis: interval, items: ids.map((id) => ({ id, snippet: { type: 'textMessageEvent', displayMessage: `msg ${id}`, publishedAt: new Date(1_000_000).toISOString() }, authorDetails: { displayName: `User ${id}`, isChatModerator: id === 'a' } })), ...extra } };
}

/** Lets the shared reader's promises and due timers run (the fake clock does not move). */
async function settle(t: ReturnType<typeof fakeTimers>): Promise<void> {
  for (let i = 0; i < 12; i++) { await flushAsync(); t.run(0); }
}

async function youtube(): Promise<void> {
  await check('YouTube: finds the chat, polls at the API interval, keeps the upload reserve', async () => {
    const t = fakeTimers();
    const { http, sent } = stubHttp([
      { status: 200, json: { items: [{ snippet: { liveChatId: 'chat1' } }] } },
      ytChatPage(['a', 'b'], 7000),
      ytChatPage(['c'], 1000),
    ]);
    const { hub, budget } = fakeYoutubeChatHub({ http, timers: t, budget: { projectLimit: 30, reserve: 15 } });
    const got: IncomingChat[] = [];
    const statuses: AdapterStatus[] = [];
    const yt = new YoutubeChatAdapter({ http, token: async () => 'tok', quota: budget.project, limit: 30, reserve: 15, now: t.now, subscribe: (c) => hub.subscribe(c), sessionId: 's1', accountId: 'acc1' });
    yt.start({ push: (m) => got.push(m), status: (s) => statuses.push(s) });
    await settle(t);
    assert.match(sent[0].url, /liveBroadcasts\?/);
    assert.match(sent[1].url, /liveChat\/messages\?liveChatId=chat1/);
    assert.equal(got.length, 2);
    assert.deepEqual(got[0].badges, ['Mod']);
    assert.equal(yt.current().state, 'connected');
    assert.equal(yt.current().canReply, false, 'readonly scope: no replies');
    t.run(6999); await settle(t);
    assert.equal(sent.length, 2, 'waits the interval YouTube asked for');
    t.run(1); await settle(t);
    assert.match(sent[2].url, /pageToken=p2/);
    assert.equal(await budget.project.used(pacificDay(t.now())), YT_CHAT_UNITS.broadcasts + 2 * YT_CHAT_UNITS.list);
    t.run(3000); await settle(t);
    assert.equal(sent.length, 3, 'next poll would cut into the reserve: no request');
    assert.equal(yt.current().state, 'paused');
    assert.match(yt.current().reason, /quota/);
    yt.stop();
  });
  await check('YouTube: quotaExceeded marks the day spent and stops', async () => {
    const t = fakeTimers();
    const { http, sent } = stubHttp([{ status: 200, json: { items: [{ snippet: { liveChatId: 'c' } }] } }, { status: 403, json: { error: { errors: [{ reason: 'quotaExceeded' }] } } }]);
    const { hub, budget } = fakeYoutubeChatHub({ http, timers: t });
    const yt = new YoutubeChatAdapter({ http, token: async () => 'tok', quota: budget.project, limit: 10_000, reserve: 0, now: t.now, subscribe: (c) => hub.subscribe(c), sessionId: 's1', accountId: 'acc1' });
    yt.start({ push: () => undefined, status: () => undefined });
    await settle(t);
    assert.equal(yt.current().state, 'paused');
    assert.equal(await budget.project.used(pacificDay(t.now())), 10_000);
    t.run(120_000); await settle(t);
    assert.equal(sent.length, 2, 'no more polls');
    assert.equal(hub.readers(), 0, 'the panel let go: no reader left');
  });
}

function fakeSocket(): IrcSocket & { sent: string[] } {
  const s = { sent: [] as string[], onopen: null, onmessage: null, onclose: null, onerror: null, send(d: string) { s.sent.push(d); }, close() { /* fake */ } };
  return s as IrcSocket & { sent: string[] };
}

async function twitch(): Promise<void> {
  await check('Twitch: IRC lines parsed with tags, actions and badges', () => {
    const m = readIrcLine('@badges=moderator/1,subscriber/12;display-name=Sam\\sB;id=abc;tmi-sent-ts=1700000000000 :sam!sam@sam.tmi.twitch.tv PRIVMSG #chan :hi <b>there</b>');
    assert.equal(m?.author, 'Sam B');
    assert.equal(m?.externalId, 'abc');
    assert.deepEqual(m?.badges, ['Mod', 'Sub']);
    assert.equal(m?.text, 'hi <b>there</b>', 'cleaning is the hub\'s job');
    assert.equal(readIrcLine(':x!x@x PRIVMSG #c :\u0001ACTION waves\u0001')?.text, 'waves');
    assert.equal(readIrcLine(':tmi.twitch.tv 001 justinfan :Welcome'), null);
  });
  await check('Twitch: anonymous read, PONG, reconnect, replies off', async () => {
    const t = fakeTimers();
    const socks: Array<ReturnType<typeof fakeSocket>> = [];
    const tw = new TwitchChatAdapter({ channel: '#MyChan', open: () => { const s = fakeSocket(); socks.push(s); return s; }, wait: t.later });
    const got: IncomingChat[] = [];
    tw.start({ push: (m) => got.push(m), status: () => undefined });
    socks[0].onopen?.();
    assert.ok(socks[0].sent.includes('PASS SCHMOOPIIE') && socks[0].sent.some((l) => /^NICK justinfan\d+$/.test(l)) && socks[0].sent.includes('JOIN #mychan'));
    socks[0].onmessage?.({ data: ':me!me@me JOIN #mychan\r\nPING :tmi.twitch.tv\r\n:a!a@a PRIVMSG #mychan :yo\r\n' });
    assert.ok(socks[0].sent.includes('PONG :tmi.twitch.tv'));
    assert.equal(tw.current().state, 'connected');
    assert.equal(got[0].text, 'yo');
    assert.equal(tw.current().canReply, false);
    assert.equal((await tw.send('hi')).ok, false);
    socks[0].onclose?.();
    assert.equal(tw.current().state, 'connecting');
    t.run(2_000);
    assert.equal(socks.length, 2, 'reconnected after the wait');
    tw.stop();
  });
}

async function actions(): Promise<void> {
  await check('actions: only known shapes pass', () => {
    assert.deepEqual(parseStreamChatAction({ type: 'hide', id: 'abc' }), { type: 'hide', id: 'abc' });
    assert.equal(parseStreamChatAction({ type: 'hide', id: { $ne: 1 } }), null);
    assert.equal(parseStreamChatAction({ type: 'reply', id: 'a', text: '<b></b>' }), null);
    assert.equal(parseStreamChatAction({ type: 'reply', id: 'a', text: 'x'.repeat(400) })?.type, 'reply');
    assert.equal(parseStreamChatAction({ type: 'drop-table' }), null);
    assert.deepEqual(parseStreamChatAction({ type: 'mask', on: false }), { type: 'mask', on: false });
  });
}

async function registry(): Promise<void> {
  setStudioStoreForChecks(memoryStore());
  const t = fakeTimers();
  const replies: string[] = [];
  const tw: ChatAdapter = { ...notConnected('twitch', 'x'), current: () => ({ platform: 'twitch', state: 'connected', reason: '', canReply: true, replyReason: '', mod: NO_MOD('x') }), send: async (text) => { replies.push(text); return { ok: true }; } };
  setStreamChatDepsForChecks({ build: async () => [tw, notConnected('youtube', 'Platform chat is not turned on for this server yet.')], timers: t });
  const emitted: Array<{ event: string; payload: unknown }> = [];
  const emit = (_room: string, event: string, payload: unknown) => { emitted.push({ event, payload }); };
  const S = 'a'.repeat(24);
  await check('registry: watch opens with statuses, injected chat lands, show/hide/reply rules', async () => {
    const snap = await watchStreamChat(emit, S, 'sock1');
    assert.equal(snap.statuses.find((s) => s.platform === 'youtube')?.state, 'not-connected');
    assert.equal(pushStreamChat(S, [{ platform: 'twitch', author: 'Sam', text: 'what the fuck' }, { platform: 'cue', author: 'Ana', text: 'hello' }]), 2);
    const [m1] = hubOf(S)!.snapshot().messages;
    const air = await actOnStreamChat(emit, S, { type: 'air', id: m1.id });
    assert.deepEqual(air, { ok: true, air: true });
    const { streamChatAirOf } = await import('../chatAir');
    assert.equal((await streamChatAirOf(S))?.text, 'what the f***', 'masked on stream by default');
    const hid = await actOnStreamChat(emit, S, { type: 'hide', id: m1.id });
    assert.deepEqual(hid, { ok: true, air: true }, 'hiding the shown message takes it off');
    assert.equal(await streamChatAirOf(S), null);
    assert.equal((await actOnStreamChat(emit, S, { type: 'air', id: m1.id })).ok, false, 'hidden cannot go on stream');
    assert.ok((await actOnStreamChat(emit, S, { type: 'reply', id: m1.id, text: 'thanks' })).ok);
    assert.deepEqual(replies, ['@Sam thanks']);
    const m2 = hubOf(S)!.snapshot().messages[1];
    const r = await actOnStreamChat(emit, S, { type: 'reply', id: m2.id, text: 'hi' });
    assert.equal(r.ok, false, 'the watch page cannot take replies yet');
    assert.ok(emitted.some((e) => e.event === 'streamchat:hidden'));
  });
  await check('registry: the card on stream follows the mask', async () => {
    const { streamChatAirOf } = await import('../chatAir');
    pushStreamChat(S, [{ platform: 'twitch', author: 'Lee', text: 'holy shit' }]);
    const all = hubOf(S)!.snapshot().messages;
    const m = all[all.length - 1];
    await actOnStreamChat(emit, S, { type: 'air', id: m.id });
    assert.equal((await streamChatAirOf(S))?.text, 'holy s***');
    assert.deepEqual(await actOnStreamChat(emit, S, { type: 'mask', on: false }), { ok: true, air: true });
    assert.equal((await streamChatAirOf(S))?.text, 'holy shit');
    assert.deepEqual(await actOnStreamChat(emit, S, { type: 'air-off' }), { ok: true, air: true });
  });
  await check('registry: closes after the last watcher has been gone a while, and drops the chat', async () => {
    unwatchStreamChat(S, 'sock1');
    assert.ok(hubOf(S));
    t.run(IDLE_MS);
    // The leader first asks whether the crew still watches on another instance (the mark ran out long ago).
    await flushAsync(); await flushAsync();
    assert.equal(hubOf(S), null);
    assert.equal(pushStreamChat(S, [{ platform: 'cue', author: 'x', text: 'y' }]), 0, 'nobody watching: dropped');
    closeStreamChat(S);
  });
}

/** The watch page's chat in Stream chat (cueEvents.ts, cueBridge.ts, registry.ts sendCueEvent). */
async function watchPage(): Promise<void> {
  await check('watch page: the chip is connected only when the watch page chat is wired', () => {
    assert.equal(cueWireOf({ feedConfigured: true, webinar: true, audienceOn: true, chatOn: true }), 'wired');
    assert.equal(cueWireOf({ feedConfigured: true, webinar: false, audienceOn: false, chatOn: true }), 'no-watch-page');
    assert.equal(cueWireOf({ feedConfigured: true, webinar: true, audienceOn: false, chatOn: true }), 'no-watch-page');
    assert.equal(cueWireOf({ feedConfigured: true, webinar: true, audienceOn: true, chatOn: false }), 'chat-off');
    assert.equal(cueWireOf({ feedConfigured: false, webinar: true, audienceOn: true, chatOn: true }), 'soon');
    assert.equal(cueAdapter('wired').current().state, 'connected');
    for (const w of ['no-watch-page', 'chat-off', 'soon'] as const) {
      const st = cueAdapter(w).current();
      assert.equal(st.state, 'not-connected', w);
      assert.ok(st.reason && !/server/i.test(st.reason), `${w}: a calm reason, no server wording`);
    }
  });
  await check('watch page: forwarded events are checked', () => {
    const id = 'b'.repeat(24);
    assert.deepEqual(parseCueEvent({ type: 'hidden', id, hidden: true }), { type: 'hidden', id, hidden: true });
    assert.equal(parseCueEvent({ type: 'hidden', id: { $ne: 1 }, hidden: true }), null);
    assert.equal(parseCueEvent({ type: 'line', line: { id, name: 'A', text: 'hi' } }), null, 'a line needs its time');
    assert.equal(parseCueEvent({ type: 'boom' }), null);
  });

  setStudioStoreForChecks(memoryStore());
  const t = fakeTimers();
  const saved: StreamChatMessage[] = [];
  const marks: Array<{ mid: string; hidden?: boolean }> = [];
  const toWatchPage: Array<{ lineId: string; hidden: boolean }> = [];
  const forwarded: CueEvent[] = [];
  const L1 = '1'.repeat(24); const L2 = '2'.repeat(24); const L3 = '3'.repeat(24);
  setStreamChatDepsForChecks({
    build: async () => [cueAdapter('wired')], timers: t,
    sink: { save: async (_s, batch) => { saved.push(...batch); return batch.length; }, mark: async (_s, mid, patch) => { marks.push({ mid, ...patch }); } },
    masker: async () => (text: string) => text.replace(/pineapple/gi, '*********'),
    cueBacklog: async () => [
      { chat: { platform: 'cue', externalId: L1, author: 'Early', text: 'hello before the panel opened', at: t.now() - 60_000 }, hidden: false },
      { chat: { platform: 'cue', externalId: L2, author: 'Rude', text: 'hidden already', at: t.now() - 30_000 }, hidden: true },
    ],
    cueHidden: async (_s, lineId, hidden) => { toWatchPage.push({ lineId, hidden }); },
    forwardCue: async (_s, event) => { forwarded.push(event); return true; },
  });
  const emitted: Array<{ event: string; payload: unknown }> = [];
  const emit = (_room: string, event: string, payload: unknown) => { emitted.push({ event, payload }); };
  const S = 'c'.repeat(24);
  await check('watch page: lines written before the panel opened are read back, hidden ones stay hidden, none saved again', async () => {
    const snap = await watchStreamChat(emit, S, 'sock-w');
    assert.equal(snap.statuses.find((x) => x.platform === 'cue')?.state, 'connected');
    const cue = hubOf(S)!.snapshot().messages.filter((m) => m.platform === 'cue');
    assert.deepEqual(cue.map((m) => [m.externalId, m.hidden]), [[L1, false], [L2, true]]);
    t.run(1_000);
    assert.equal(saved.length, 0, 'the read-back lines are not saved with the take a second time');
  });
  await check('watch page: a new line joins Stream chat with the Watch page badge, masked, saved, once', async () => {
    await sendCueEvent(emit, S, { type: 'line', line: { id: L3, name: 'Ana', text: 'I love pineapple', at: t.now() } });
    await sendCueEvent(emit, S, { type: 'line', line: { id: L3, name: 'Ana', text: 'I love pineapple', at: t.now() } });
    const m = hubOf(S)!.snapshot().messages.filter((x) => x.externalId === L3);
    assert.equal(m.length, 1, 'a repeat of the same line is dropped');
    assert.equal(m[0].platform, 'cue');
    assert.equal(m[0].masked, 'I love *********', 'blocked words apply');
    t.run(1_000);
    assert.deepEqual(saved.map((x) => x.externalId), [L3], 'saved with the take');
    assert.ok(emitted.some((e) => e.event === 'streamchat:messages'));
    assert.equal(forwarded.length, 0, 'the leader takes it itself');
  });
  await check('watch page: hiding it in Stream chat hides it on the watch page', async () => {
    const m = hubOf(S)!.snapshot().messages.find((x) => x.externalId === L3)!;
    assert.deepEqual(await actOnStreamChat(emit, S, { type: 'hide', id: m.id }), { ok: true });
    assert.deepEqual(toWatchPage, [{ lineId: L3, hidden: true }]);
    assert.ok(marks.some((x) => x.mid === m.id && x.hidden === true), 'the saved copy is marked');
    assert.deepEqual(await actOnStreamChat(emit, S, { type: 'unhide', id: m.id }), { ok: true });
    assert.deepEqual(toWatchPage[1], { lineId: L3, hidden: false });
  });
  await check('watch page: hiding it on the watch page side hides it in Stream chat, without echoing back', async () => {
    toWatchPage.length = 0;
    emitted.length = 0;
    assert.equal(await applyCueEvent(emit, S, { type: 'hidden', id: L3, hidden: true }), true);
    const m = hubOf(S)!.snapshot().messages.find((x) => x.externalId === L3)!;
    assert.equal(m.hidden, true);
    assert.ok(emitted.some((e) => e.event === 'streamchat:hidden'), 'the crew panel is told');
    assert.equal(toWatchPage.length, 0, 'no echo to the watch page');
    assert.equal(await applyCueEvent(emit, S, { type: 'hidden', id: '9'.repeat(24), hidden: true }), true, 'an unknown line is a no-op on the leader');
  });
  await check('watch page: an instance that does not lead hands lines and hides to the leader', async () => {
    unwatchStreamChat(S, 'sock-w');
    t.run(IDLE_MS);
    await flushAsync(); await flushAsync();
    assert.equal(hubOf(S), null);
    await sendCueEvent(emit, S, { type: 'hidden', id: L1, hidden: true });
    await sendCueEvent(emit, S, { type: 'line', line: { id: L1, name: 'A', text: 'hi', at: t.now() } });
    assert.deepEqual(forwarded.map((e) => e.type), ['hidden', 'line']);
    closeStreamChat(S);
  });
}

async function main(): Promise<void> {
  await cleaning();
  await buffers();
  await youtube();
  await twitch();
  await actions();
  await registry();
  await watchPage();
  done();
}

main().catch((error: Error) => { process.stderr.write(`${error.stack ?? error.message}\n`); process.exit(1); });
