// Standalone check for the alert source adapters against fake sockets, HTTP and timers (services/alerts/sources/).
//
//   run (from backend/):  npx tsx src/services/alerts/__checks__/alert-adapters.check.ts
//
// Nothing reaches a platform. Asserts: Twitch subscribes for the welcome's session id, emits a
// notification with its message id, refreshes a refused token once, reconnects after a silent socket,
// hands over on session_reconnect without a second subscribe, and stops with "reconnect" on a revoked
// grant; Streamlabs opens socket.io v2, pings, emits events, and gives up after three refusals;
// StreamElements subscribes with the JWT's channel and stops on an error answer; YouTube waits for a
// broadcast, reads its chat, skips messages older than its start, pauses on quota, and stops with
// "reconnect" when the channel's token is gone. Every adapter stops when its signal aborts.

import type { Http } from '../../social/types';
import type { AlertSourceContext, RawAlert } from '../sources';
import { SourceAuthError, type SourceStatus, type Timers, type WsLike } from '../sources/common';
import { twitchAdapter, TWITCH_SUBS_URL } from '../sources/twitchEventSub';
import { streamlabsAdapter } from '../sources/streamlabs';
import { streamElementsAdapter } from '../sources/streamelements';
import { youtubeChatAdapter } from '../sources/youtubeLiveChat';
import { fakeYoutubeChatHub } from '../../youtubeChat/__checks__/fakeHub';
import { pacificDay } from '../../social/quota';

let failed = 0;
const t = (name: string, ok: boolean, extra?: unknown): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${!ok && extra !== undefined ? `  ${JSON.stringify(extra)}` : ''}\n`);
};
const flush = async (n = 5) => { for (let i = 0; i < n; i++) await new Promise<void>((r) => setImmediate(r)); };

class FakeWs implements WsLike {
  sent: string[] = [];
  closed = false;
  onopen: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: ((ev: { code?: number; reason?: string }) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  constructor(public url: string) {}
  send(data: string): void { this.sent.push(data); }
  close(): void { if (this.closed) return; this.closed = true; this.onclose?.({ code: 1000 }); }
  recv(v: unknown): void { this.onmessage?.({ data: typeof v === 'string' ? v : JSON.stringify(v) }); }
  drop(): void { this.closed = true; this.onclose?.({ code: 1006 }); }
}

function fakeTimers(): Timers & { clock: number; fire: (ms: number) => Promise<void>; pending: () => number } {
  const list: Array<{ at: number; fn: () => void; id: number }> = [];
  let id = 0;
  const ft = {
    clock: 0,
    now: () => ft.clock,
    set: (fn: () => void, ms: number) => { list.push({ at: ft.clock + ms, fn, id: ++id }); return id; },
    clear: (h: unknown) => { const i = list.findIndex((x) => x.id === h); if (i >= 0) list.splice(i, 1); },
    pending: () => list.length,
    fire: async (ms: number) => {
      ft.clock += ms;
      for (;;) {
        list.sort((a, b) => a.at - b.at);
        const next = list[0];
        if (!next || next.at > ft.clock) break;
        list.shift();
        next.fn();
        await flush();
      }
    },
  };
  return ft;
}

function ctxFor(sessionId = 's1'): { ctx: AlertSourceContext; ctrl: AbortController; emitted: RawAlert[]; states: SourceStatus[] } {
  const ctrl = new AbortController();
  const emitted: RawAlert[] = [];
  const states: SourceStatus[] = [];
  return { ctrl, emitted, states, ctx: { sessionId, accountId: 'conn1', signal: ctrl.signal, emit: (r) => emitted.push(r), status: (s) => states.push(s) } };
}
const last = (states: SourceStatus[]) => states[states.length - 1]?.state;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

async function twitch(): Promise<void> {
  const sockets: FakeWs[] = [];
  const timers = fakeTimers();
  const posts: Array<{ token: string; body: Record<string, unknown> }> = [];
  let refuseNext = 0;
  let forced = 0;
  const http: Http = async (url, init) => {
    if (url !== TWITCH_SUBS_URL) return json(404, {});
    const token = String((init?.headers as Record<string, string>).authorization).replace('Bearer ', '');
    posts.push({ token, body: JSON.parse(String(init?.body)) as Record<string, unknown> });
    if (refuseNext > 0) { refuseNext--; return json(401, {}); }
    return json(202, {});
  };
  const adapter = twitchAdapter({
    ws: (u) => { const w = new FakeWs(u); sockets.push(w); return w; }, http, timers, clientId: 'cid',
    token: async (_id, force) => { if (force) forced++; return { token: force ? 'fresh' : 'old', userId: '77' }; },
  }, 'wss://fake/ws');
  const { ctx, ctrl, emitted, states } = ctxFor();
  refuseNext = 1;
  const done = adapter.connect(ctx);
  await flush();
  sockets[0].recv({ metadata: { message_type: 'session_welcome' }, payload: { session: { id: 'sess-A', keepalive_timeout_seconds: 10 } } });
  await flush(20);
  t('twitch: subscriptions carry the welcome session id', posts.length > 0 && posts.every((p) => (p.body.transport as Record<string, unknown>).session_id === 'sess-A'));
  t('twitch: a 401 refreshes once and goes on', forced === 1 && posts.filter((p) => p.token === 'fresh').length === 6);
  t('twitch: listening after subscribing', last(states) === 'listening');
  sockets[0].recv({ metadata: { message_type: 'notification', message_id: 'mid-1' }, payload: { subscription: { type: 'channel.follow' }, event: { user_name: 'Ana' } } });
  t('twitch: notification emitted with message id', emitted[0]?.name === 'Ana' && emitted[0].eventId === 'mid-1');
  sockets[0].recv({ metadata: { message_type: 'session_reconnect' }, payload: { session: { reconnect_url: 'wss://fake/ws2' } } });
  await flush();
  t('twitch: reconnect opens the new address', sockets[1]?.url === 'wss://fake/ws2');
  const before = posts.length;
  sockets[1].recv({ metadata: { message_type: 'session_welcome' }, payload: { session: { id: 'sess-B', keepalive_timeout_seconds: 10 } } });
  await flush(10);
  t('twitch: hand-over closes the old socket without subscribing again', sockets[0].closed && posts.length === before);
  sockets[1].recv({ metadata: { message_type: 'notification', message_id: 'mid-2' }, payload: { subscription: { type: 'channel.raid' }, event: { from_broadcaster_user_name: 'Fay', viewers: 3 } } });
  t('twitch: the new socket delivers', emitted[1]?.kind === 'raid');
  await timers.fire(16_000);
  await flush(10);
  await timers.fire(1000);
  t('twitch: silence past keepalive reconnects', sockets.length === 3 && sockets[2].url === 'wss://fake/ws', sockets.map((s) => s.url));
  sockets[2].recv({ metadata: { message_type: 'session_welcome' }, payload: { session: { id: 'sess-C', keepalive_timeout_seconds: 10 } } });
  await flush(20);
  sockets[2].recv({ metadata: { message_type: 'revocation' }, payload: { subscription: { status: 'authorization_revoked' } } });
  await done;
  t('twitch: revoked grant stops with reconnect', last(states) === 'reconnect' || states.some((s) => s.state === 'reconnect'));
  ctrl.abort();
}

async function twitchAbort(): Promise<void> {
  const sockets: FakeWs[] = [];
  const adapter = twitchAdapter({ ws: (u) => { const w = new FakeWs(u); sockets.push(w); return w; }, http: async () => json(202, {}), timers: fakeTimers(), clientId: 'c', token: async () => ({ token: 'x', userId: '1' }) }, 'wss://f');
  const { ctx, ctrl } = ctxFor();
  const done = adapter.connect(ctx);
  await flush();
  ctrl.abort();
  await done;
  t('twitch: abort closes the socket and returns', sockets[0].closed);
}

async function twitchAuthFail(): Promise<void> {
  const sockets: FakeWs[] = [];
  const adapter = twitchAdapter({
    ws: (u) => { const w = new FakeWs(u); sockets.push(w); return w; }, http: async () => json(401, {}), timers: fakeTimers(), clientId: 'c',
    token: async (_id, force) => { if (force) throw new SourceAuthError('gone'); return { token: 'x', userId: '1' }; },
  }, 'wss://f');
  const { ctx, states } = ctxFor();
  const done = adapter.connect(ctx);
  await flush();
  sockets[0].recv({ metadata: { message_type: 'session_welcome' }, payload: { session: { id: 'a' } } });
  await done;
  t('twitch: refresh refused stops with reconnect, no retry', last(states) === 'reconnect' && sockets.length === 1);
}

async function streamlabs(): Promise<void> {
  const sockets: FakeWs[] = [];
  const timers = fakeTimers();
  const adapter = streamlabsAdapter({ ws: (u) => { const w = new FakeWs(u); sockets.push(w); return w; }, timers, token: async () => 'tok' }, 'wss://sl/');
  const { ctx, ctrl, emitted, states } = ctxFor();
  const done = adapter.connect(ctx);
  await flush();
  t('streamlabs: token in the address', sockets[0].url.includes('token=tok') && sockets[0].url.includes('EIO=3'));
  sockets[0].recv('0{"sid":"x","pingInterval":25000}');
  sockets[0].recv('40');
  t('streamlabs: listening on join', last(states) === 'listening');
  await timers.fire(25_000);
  t('streamlabs: pings on the interval', sockets[0].sent.includes('2'));
  sockets[0].recv(`42${JSON.stringify(['event', { type: 'donation', message: [{ name: 'Gus', amount: 5, currency: 'USD', _id: 'd1' }] }])}`);
  t('streamlabs: event emitted', emitted[0]?.kind === 'tip' && emitted[0].eventId === 'd1');
  sockets[0].drop();
  await flush();
  await timers.fire(1000);
  t('streamlabs: a drop after joining reconnects', sockets.length === 2);
  for (let i = 1; i <= 3; i++) {
    sockets[i].drop();
    await flush();
    await timers.fire(60_000);
  }
  await done;
  t('streamlabs: three refusals in a row stop with reconnect', last(states) === 'reconnect' && sockets.length === 4, sockets.length);
  ctrl.abort();
}

async function streamelements(): Promise<void> {
  const sockets: FakeWs[] = [];
  const timers = fakeTimers();
  const jwt = `h.${Buffer.from(JSON.stringify({ channel: 'chan12345' })).toString('base64url')}.s`;
  const adapter = streamElementsAdapter({ ws: (u) => { const w = new FakeWs(u); sockets.push(w); return w; }, timers, token: async () => jwt, nonce: () => 'n1' }, 'wss://se');
  const { ctx, emitted, states } = ctxFor();
  const done = adapter.connect(ctx);
  await flush();
  sockets[0].onopen?.({});
  const sub = JSON.parse(sockets[0].sent[0]) as { type: string; data: Record<string, string> };
  t('streamelements: subscribes to activities for the jwt channel', sub.type === 'subscribe' && sub.data.topic === 'channel.activities' && sub.data.room === 'chan12345' && sub.data.token_type === 'jwt');
  sockets[0].recv({ type: 'response', nonce: 'n1', data: {} });
  t('streamelements: listening after the answer', last(states) === 'listening');
  sockets[0].recv({ type: 'message', topic: 'channel.activities', data: { _id: 'a9', type: 'follow', data: { username: 'Jo' } } });
  t('streamelements: activity emitted', emitted[0]?.kind === 'follow' && emitted[0].eventId === 'a9');
  sockets[0].drop();
  await flush();
  await timers.fire(1000);
  t('streamelements: a drop reconnects after a short wait', sockets.length === 2);
  sockets[1].onopen?.({});
  sockets[1].recv({ type: 'response', nonce: 'n1', error: 'err_unauthorized' });
  await done;
  t('streamelements: refused jwt stops with reconnect', last(states) === 'reconnect' && sockets.length === 2);
}

async function streamelementsRefused(): Promise<void> {
  const sockets: FakeWs[] = [];
  const adapter = streamElementsAdapter({ ws: (u) => { const w = new FakeWs(u); sockets.push(w); return w; }, timers: fakeTimers(), token: async () => 'h.e30.s', nonce: () => 'n2' }, 'wss://se');
  const { ctx, states } = ctxFor();
  const done = adapter.connect(ctx);
  await flush();
  sockets[0].onopen?.({});
  sockets[0].recv({ type: 'response', nonce: 'n2', error: 'err_unauthorized' });
  await done;
  t('streamelements: error answer stops with reconnect', last(states) === 'reconnect' && sockets.length === 1);
}

/** The shared YouTube chat reader over the alert checks' timers. */
function ytHub(http: Http, timers: ReturnType<typeof fakeTimers>, token?: (id: string, force?: boolean) => Promise<string>) {
  const later = (ms: number, fn: () => void) => { const h = timers.set(fn, ms); return () => timers.clear(h); };
  return fakeYoutubeChatHub({ http, timers: { now: timers.now, later }, token, pace: { alertsFloorMs: 30_000 } });
}

async function youtube(): Promise<void> {
  const timers = fakeTimers();
  timers.clock = Date.parse('2026-11-27T10:00:00Z');
  let broadcasts: unknown[] = [];
  let chatStatus = 200;
  const chatItems = [
    { id: 'old', snippet: { type: 'superChatEvent', publishedAt: '2026-11-27T09:59:00Z', superChatDetails: { amountMicros: 1_000_000, currency: 'USD' } }, authorDetails: { displayName: 'Old' } },
    { id: 'new', snippet: { type: 'superChatEvent', publishedAt: '2026-11-27T10:01:00Z', superChatDetails: { amountMicros: 3_000_000, currency: 'USD' } }, authorDetails: { displayName: 'New' } },
    { id: 'chat', snippet: { type: 'textMessageEvent', publishedAt: '2026-11-27T10:01:00Z' }, authorDetails: { displayName: 'Chatty' } },
  ];
  const urls: string[] = [];
  const http: Http = async (url) => {
    urls.push(url);
    if (url.includes('/liveBroadcasts')) return json(200, { items: broadcasts });
    if (chatStatus !== 200) return json(chatStatus, { error: { errors: [{ reason: 'quotaExceeded' }] } });
    return json(200, { items: chatItems, nextPageToken: 'p2', pollingIntervalMillis: 5000 });
  };
  const { hub, budget } = ytHub(http, timers);
  const day = pacificDay(timers.clock);
  const adapter = youtubeChatAdapter({ timers, channelOf: async () => 'acc1', subscribe: (c) => hub.subscribe(c) });
  const { ctx, ctrl, emitted, states } = ctxFor();
  const done = adapter.connect(ctx);
  await timers.fire(0); await flush(20); await timers.fire(0);
  t('youtube: no broadcast yet waits calmly', last(states) === 'idle' && (await budget.alerts.used(day)) === 1);
  broadcasts = [{ snippet: { liveChatId: 'chat-1' } }];
  await timers.fire(60_000); await flush(20); await timers.fire(0); await flush(20);
  t('youtube: found the chat and reads it', urls.some((u) => u.includes('liveChatId=chat-1')) && last(states) === 'listening');
  t('youtube: only alerts newer than the start are emitted', emitted.length === 1 && emitted[0].name === 'New' && emitted[0].amount === 3);
  t('youtube: units counted (1 + 1 + 5)', (await budget.alerts.used(day)) === 7 && (await budget.project.used(day)) === 7, await budget.alerts.used(day));
  await timers.fire(29_999); await flush(20);
  t('youtube: never under the floor', urls.filter((u) => u.includes('liveChatId')).length === 1);
  await timers.fire(1); await flush(20);
  t('youtube: next read uses the page token', urls.filter((u) => u.includes('liveChatId')).length === 2 && urls[urls.length - 1].includes('pageToken=p2'));
  t('youtube: a page read again still reaches the alert line, whose event-id de-dupe drops it', emitted.length === 2);
  chatStatus = 403;
  await timers.fire(30_000); await flush(20);
  t('youtube: quotaExceeded pauses and marks the day spent', last(states) === 'paused-quota' && (await budget.project.used(day)) >= 10_000);
  ctrl.abort();
  await done;
  await flush(5);
  t('youtube: abort ends the run and the reader', hub.readers() === 0);
}

async function youtubeAuth(): Promise<void> {
  const timers = fakeTimers();
  const { hub } = ytHub(async () => json(200, {}), timers, async () => { throw new SourceAuthError('Your YouTube channel is not connected.'); });
  const adapter = youtubeChatAdapter({ timers, channelOf: async () => 'acc1', subscribe: (c) => hub.subscribe(c) });
  const { ctx, states } = ctxFor();
  const done = adapter.connect(ctx);
  for (let i = 0; i < 5; i++) { await flush(10); await timers.fire(0); }
  await done;
  t('youtube: a missing channel stops with reconnect', last(states) === 'reconnect' && states[states.length - 1].note === 'Your YouTube channel is not connected.');
  const none = youtubeChatAdapter({ timers, channelOf: async () => null, subscribe: (c) => hub.subscribe(c) });
  const second = ctxFor();
  await none.connect(second.ctx);
  t('youtube: no linked channel stops with reconnect', last(second.states) === 'reconnect');
}

async function main(): Promise<void> {
  await twitch();
  await twitchAbort();
  await twitchAuthFail();
  await streamlabs();
  await streamelements();
  await streamelementsRefused();
  await youtube();
  await youtubeAuth();
  process.stdout.write(`\n${failed ? `${failed} failed` : 'all passed'}\n`);
  process.exit(failed ? 1 : 0);
}

void main();
