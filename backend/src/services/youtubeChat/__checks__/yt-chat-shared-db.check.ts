/**
 * The shared YouTube live-chat reader (services/youtubeChat) against a fake
 * YouTube over HTTP:
 *  - one liveChatMessages.list per interval feeds both the stream chat and
 *    the YouTube alert source; the call is counted once on the project's
 *    day and on the alerts' own counter only at the alerts' own pace;
 *  - it starts when either consumer starts and stops when both have left,
 *    in either order; a stream chat that joins late gets the last items
 *    without another call, and they never become alerts;
 *  - a Super Chat fires one alert (old chat from before the alert source
 *    started never does; a re-delivered one is dropped by the alert de-dupe);
 *  - the alerts' cap and the two-upload reserve both hold;
 *  - two instances on a real Redis (lease, pub/sub, wants) and a real Mongo
 *    (the `youtube:<day>` and `youtube-alerts:<day>` counters): one reads,
 *    both consumers get every page, the other takes over without a replay.
 *
 *   run:   npx tsx src/services/youtubeChat/__checks__/yt-chat-shared-db.check.ts
 *   needs: a mongod (CHECK_MONGO_URI, default mongodb://localhost:27017/opus-e2e-yt-chat-shared;
 *          the database is dropped at the end) and redis-server installed: it starts its own
 *          throwaway redis-server on a free port and never touches another Redis.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import net from 'node:net';
import mongoose from 'mongoose';
import Redis from 'ioredis';
import type { QuotaStore } from '../../social/quota';

const URI = process.env.CHECK_MONGO_URI || 'mongodb://localhost:27017/opus-e2e-yt-chat-shared';
process.env.MONGODB_URI = URI;
process.env.JWT_SECRET ??= 'check-only-secret';
process.env.JWT_REFRESH_SECRET ??= 'check-only-refresh-secret';

let failed = 0;
let passed = 0;
function t(name: string, ok: boolean, detail?: unknown): void {
  if (ok) { passed++; process.stdout.write(`ok   ${name}\n`); return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Waits until `ok()` holds or `ms` passed. */
async function until(ok: () => boolean, ms: number): Promise<void> {
  const end = Date.now() + ms;
  while (!ok() && Date.now() < end) await pause(25);
}
const flush = async (n = 8) => { for (let i = 0; i < n; i++) await new Promise<void>((r) => setImmediate(r)); };

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.listen(0, () => { const port = (srv.address() as net.AddressInfo).port; srv.close(() => resolve(port)); });
  });
}

/** Its own redis-server: REDIS_HOST/PORT point there before any app module loads. */
async function throwawayRedis(): Promise<{ child: ChildProcess; port: number }> {
  if (spawnSync('redis-server', ['--version']).status !== 0) throw new Error('redis-server is not installed; this check never uses a shared Redis');
  const port = await freePort();
  const child = spawn('redis-server', ['--port', String(port), '--save', '', '--appendonly', 'no'], { stdio: 'ignore' });
  process.env.REDIS_HOST = '127.0.0.1';
  process.env.REDIS_PORT = String(port);
  for (let i = 0; i < 50; i++) {
    if (await new Promise<boolean>((r) => { const s = net.connect(port, '127.0.0.1', () => { s.end(); r(true); }); s.on('error', () => r(false)); })) break;
    await pause(100);
  }
  return { child, port };
}

/** A clock and timer queue moved by hand; due jobs run in time order with their promises settled between. */
function fakeTimers() {
  let clock = Date.parse('2026-12-01T18:00:00Z');
  let jobs: Array<{ at: number; fn: () => void; live: boolean }> = [];
  const ft = {
    now: () => clock,
    later: (ms: number, fn: () => void) => { const j = { at: clock + ms, fn, live: true }; jobs.push(j); return () => { j.live = false; }; },
    async advance(ms: number): Promise<void> {
      const end = clock + ms;
      for (;;) {
        await flush();
        jobs = jobs.filter((j) => j.live);
        jobs.sort((a, b) => a.at - b.at);
        const next = jobs[0];
        if (!next || next.at > end) break;
        clock = Math.max(clock, next.at);
        jobs.shift();
        next.fn();
      }
      clock = end;
      await flush();
    },
  };
  return ft;
}

type Item = { id: string; snippet: Record<string, unknown>; authorDetails: { displayName: string } };
const text = (id: string, at: number): Item => ({ id, snippet: { type: 'textMessageEvent', displayMessage: `msg ${id}`, publishedAt: new Date(at).toISOString() }, authorDetails: { displayName: `U${id}` } });
const superChat = (id: string, at: number, dollars: number): Item => ({
  id, snippet: { type: 'superChatEvent', publishedAt: new Date(at).toISOString(), superChatDetails: { amountMicros: dollars * 1_000_000, currency: 'USD', userComment: 'hi' } }, authorDetails: { displayName: `Fan${id}` },
});

/** A YouTube that answers liveBroadcasts and liveChatMessages; each read gives one new message plus whatever the check queued. */
function fakeYouTube(now: () => number, pim = 5000) {
  const calls = { find: 0, list: 0, tokens: [] as string[] };
  const extra: Item[][] = [];
  let n = 0;
  const http = async (url: string): Promise<Response> => {
    if (url.includes('/liveBroadcasts')) { calls.find++; return Response.json({ items: [{ snippet: { liveChatId: 'c1' } }] }); }
    calls.list++;
    calls.tokens.push(new URL(url).searchParams.get('pageToken') ?? '');
    n++;
    const items = [text(`m${n}`, now()), ...(extra.shift() ?? [])];
    return Response.json({ items, nextPageToken: `p${n}`, pollingIntervalMillis: pim });
  };
  return { http, calls, queue: (items: Item[]) => extra.push(items) };
}

async function loadParts() {
  const { fakeYoutubeChatHub } = await import('./fakeHub');
  const { YoutubeChatAdapter } = await import('../../streamChat/youtubeAdapter');
  const { youtubeChatAdapter } = await import('../../alerts/sources/youtubeLiveChat');
  const { AlertDeduper } = await import('../../alerts/sources/dedupe');
  const { pacificDay } = await import('../../social/quota');
  return { fakeYoutubeChatHub, YoutubeChatAdapter, youtubeChatAdapter, AlertDeduper, pacificDay };
}
type Parts = Awaited<ReturnType<typeof loadParts>>;
type Hub = ReturnType<Parts['fakeYoutubeChatHub']>['hub'];

/** The two real consumers on one hub: the stream chat's YouTube adapter and the alert source, alerts through the real de-dupe. */
function consumers(p: Parts, hub: Hub, ft: { now: () => number }, http: (u: string) => Promise<Response>, project: QuotaStore) {
  const chatIds: string[] = [];
  const chatStates: string[] = [];
  const chat = new p.YoutubeChatAdapter({ http, token: async () => 'tok', quota: project, limit: 10_000, reserve: 0, now: ft.now, subscribe: (c) => hub.subscribe(c), sessionId: 's1', accountId: 'acc1' });
  const dedupe = new p.AlertDeduper();
  const alerts: Array<{ name: string; amount?: number }> = [];
  let dropped = 0;
  const alertStates: string[] = [];
  const adapter = p.youtubeChatAdapter({ timers: { now: ft.now, set: () => 0, clear: () => undefined }, channelOf: async () => 'acc1', subscribe: (c) => hub.subscribe(c) });
  let ctrl: AbortController | null = null;
  return {
    chatIds, chatStates, alerts, alertStates, dropped: () => dropped,
    startChat: () => chat.start({ push: (m) => chatIds.push(m.externalId ?? ''), status: (s) => chatStates.push(s.state) }),
    stopChat: () => chat.stop(),
    startAlerts: () => {
      ctrl = new AbortController();
      void adapter.connect({
        sessionId: 's1', accountId: 'row1', signal: ctrl.signal, status: (s) => alertStates.push(s.state),
        emit: (raw) => { if (dedupe.isDuplicate('s1', { platform: 'youtube', kind: raw.kind, name: raw.name, amount: raw.amount, eventId: raw.eventId }, ft.now())) dropped++; else alerts.push(raw); },
      });
    },
    stopAlerts: () => ctrl?.abort(),
  };
}

async function sharedPoll(p: Parts): Promise<void> {
  const ft = fakeTimers();
  const yt = fakeYouTube(ft.now);
  const { hub, budget } = p.fakeYoutubeChatHub({ http: yt.http, timers: ft });
  const day = p.pacificDay(ft.now());
  const project = budget.project as unknown as { used: (d: string) => Promise<number> };
  const alertsQ = budget.alerts as unknown as { used: (d: string) => Promise<number> };
  const c = consumers(p, hub, ft, yt.http, budget.project);
  yt.queue([superChat('old', ft.now(), 2)]);
  c.startChat();
  await ft.advance(0);
  t('chat alone: finds the broadcast and reads at once', yt.calls.find === 1 && yt.calls.list === 1 && c.chatStates.includes('connected'));
  await ft.advance(60_000);
  t('chat alone: one read per 5 s interval (12 in a minute)', yt.calls.list === 13, yt.calls.list);
  t('chat alone: project counted, alerts counter untouched', (await project.used(day)) === 1 + 13 * 5 && (await alertsQ.used(day)) === 0, [await project.used(day), await alertsQ.used(day)]);

  c.startAlerts();
  await ft.advance(0);
  const atJoin = yt.calls.list;
  const chatAtJoin = c.chatIds.length;
  t('alerts join: no second find, one read at once for them', yt.calls.find === 1 && atJoin === 14, [yt.calls.find, atJoin]);
  t('alerts join: the Super Chat from before they started is never an alert', !c.alerts.some((a) => a.name === 'Fanold'));
  yt.queue([superChat('sc1', ft.now() + 1000, 5)]);
  yt.queue([superChat('sc1', ft.now() + 1000, 5)]);
  await ft.advance(60_000);
  const minute = yt.calls.list - atJoin;
  t('both listening: still one read per 5 s for both (12 a minute, not 12 + 2)', minute === 12, minute);
  const pagesSeen = c.chatIds.slice(chatAtJoin).filter((id) => id.startsWith('m')).length;
  t('both listening: the stream chat got every page', pagesSeen === minute, pagesSeen);
  t('both listening: one alert for the Super Chat, its re-delivery dropped by the de-dupe', c.alerts.filter((a) => a.name === 'Fansc1').length === 1 && c.dropped() === 1, [c.alerts, c.dropped()]);
  t('both listening: project counted once per read', (await project.used(day)) === 1 + yt.calls.list * 5, await project.used(day));
  t('both listening: alerts counter only at their own 30 s pace (join + 2)', (await alertsQ.used(day)) === 3 * 5, await alertsQ.used(day));

  c.stopChat();
  const beforeAlone = yt.calls.list;
  await ft.advance(60_000);
  t('chat left: reads drop to the alerts pace (2 a minute)', yt.calls.list - beforeAlone === 2, yt.calls.list - beforeAlone);
  c.stopAlerts();
  await ft.advance(0);
  const atStop = yt.calls.list + yt.calls.find;
  await ft.advance(300_000);
  t('both left: no reader, no more calls', hub.readers() === 0 && yt.calls.list + yt.calls.find === atStop);
}

async function alertsFirst(p: Parts): Promise<void> {
  const ft = fakeTimers();
  const yt = fakeYouTube(ft.now);
  const { hub, budget } = p.fakeYoutubeChatHub({ http: yt.http, timers: ft });
  const c = consumers(p, hub, ft, yt.http, budget.project);
  c.startAlerts();
  await ft.advance(0);
  await ft.advance(90_000);
  t('alerts alone: start the reader, read every 30 s (find + 4 reads)', yt.calls.find === 1 && yt.calls.list === 4, yt.calls);
  t('alerts alone: listening', c.alertStates.includes('listening'));
  const before = yt.calls.list;
  c.startChat();
  await ft.advance(0);
  const backlog = c.chatIds.length;
  t('chat joins late: the last items at once, then one read', backlog >= 4 && yt.calls.list === before + 1 && yt.calls.find === 1, [backlog, yt.calls]);
  t('chat joins late: its replay is never an alert', c.alerts.length === 0 && c.dropped() === 0);
  c.stopAlerts();
  await ft.advance(30_000);
  t('alerts left first: the stream chat keeps its 5 s pace', yt.calls.list === before + 1 + 6, yt.calls.list - before);
  c.stopChat();
  const end = yt.calls.list;
  await ft.advance(120_000);
  t('then chat left: stopped', yt.calls.list === end && hub.readers() === 0);
  t('page tokens followed, never a restart', yt.calls.tokens.slice(1).every((tok, i) => tok === `p${i + 1}`));
}

async function budgets(p: Parts): Promise<void> {
  const ft = fakeTimers();
  const yt = fakeYouTube(ft.now);
  // Alerts may spend 11 units: the find and two reads, then they pause while the chat goes on.
  const { hub, budget } = p.fakeYoutubeChatHub({ http: yt.http, timers: ft, budget: { alertsLimit: 11, projectLimit: 200, reserve: 100 } });
  const c = consumers(p, hub, ft, yt.http, budget.project);
  c.startAlerts();
  c.startChat();
  await ft.advance(0);
  await ft.advance(120_000);
  const day = p.pacificDay(ft.now());
  t('alerts cap: alerts pause once their own units are spent', c.alertStates.includes('paused-quota') && (await budget.alerts.used(day)) <= 11, await budget.alerts.used(day));
  t('two-upload reserve: no read goes into it', (await budget.project.used(day)) <= 200 - 100, await budget.project.used(day));
  t('two-upload reserve: the stream chat pauses with the reason', c.chatStates[c.chatStates.length - 1] === 'paused');
  const calls = yt.calls.list;
  await ft.advance(120_000);
  t('reserve held: nothing more is read', yt.calls.list === calls && hub.readers() >= 0);
  c.stopAlerts();
  c.stopChat();
}

async function twoInstances(p: Parts): Promise<void> {
  const { redisChatBus } = await import('../bus');
  const { redisLeaseStore } = await import('../../streamChat/lease');
  const { mongoQuotaStore } = await import('../../social/quotaStore');
  const { alertsQuotaStore } = await import('../wiring');
  const port = Number(process.env.REDIS_PORT);
  const clients: Redis[] = [];
  const client = () => { const r = new Redis({ host: '127.0.0.1', port }); clients.push(r); return r; };
  const now = () => Date.now();
  const yt = fakeYouTube(now, 100);
  const timers = { now, later: (ms: number, fn: () => void) => { const h = setTimeout(fn, ms); return () => clearTimeout(h); } };
  const pace = { chatMinMs: 100, chatDefaultMs: 100, chatRetryMs: 200, chatFindMs: 200, alertsFloorMs: 300, alertsFindMs: 300, wantsCheckMs: 100 };
  const budget = { project: mongoQuotaStore, alerts: alertsQuotaStore, projectLimit: 10_000, alertsLimit: 3_000, reserve: 3_220 };
  // Each instance: its own Redis connections for the bus and the lease, a short lease so a takeover fits in the check.
  const mk = (instance: string) => p.fakeYoutubeChatHub({
    http: yt.http, timers, pace, budget, instance, ttlMs: 1500, renewMs: 300,
    bus: redisChatBus({ cmd: client(), sub: client() }), leases: redisLeaseStore(client()),
  });
  const a = mk('A');
  const b = mk('B');
  const ca = consumers(p, a.hub, timers, yt.http, budget.project);
  const cb = consumers(p, b.hub, timers, yt.http, budget.project);
  ca.startAlerts();
  await until(() => a.hub.readers() === 1 && yt.calls.list > 0, 5000);
  cb.startChat();
  yt.queue([superChat('live1', Date.now() + 50, 7)]);
  await until(() => cb.chatIds.length > 8, 8000);
  await pause(300);
  const day = p.pacificDay(Date.now());
  const readersRunning = a.hub.readers() + b.hub.readers();
  t('two instances: exactly one runs the reader', readersRunning === 1 && a.hub.readers() === 1, [a.hub.readers(), b.hub.readers()]);
  t('two instances: the chat on the other instance gets the pages', cb.chatIds.length >= yt.calls.list - 1 && cb.chatIds.length > 5, [cb.chatIds.length, yt.calls.list]);
  t('two instances: one alert for the Super Chat', ca.alerts.filter((x) => x.name === 'Fanlive1').length === 1, ca.alerts);
  const seen = cb.chatIds.length;
  ca.stopAlerts();
  await until(() => b.hub.readers() === 1 && cb.chatIds.length > seen + 3, 8000);
  t('two instances: the chat instance takes over when the reader instance leaves', b.hub.readers() === 1 && a.hub.readers() === 0, [a.hub.readers(), b.hub.readers()]);
  t('two instances: carried on from the saved page token, no replay', new Set(cb.chatIds).size === cb.chatIds.length && cb.chatIds.length > seen, [cb.chatIds.length, new Set(cb.chatIds).size]);
  cb.stopChat();
  await until(() => b.hub.readers() === 0, 3000);
  const end = yt.calls.list;
  await pause(600);
  t('two instances: all left, no more calls', yt.calls.list === end && b.hub.readers() === 0);
  const used = await mongoQuotaStore.used(day);
  process.stdout.write(`     two instances: ${yt.calls.find} find + ${yt.calls.list} reads, youtube:<day> = ${used}, youtube-alerts:<day> = ${await alertsQuotaStore.used(day)}\n`);
  t('two instances: Mongo day counter = one charge per call', used === yt.calls.find * 1 + yt.calls.list * 5, [used, yt.calls]);
  t('two instances: alerts counter below the project counter (charged at their pace only)', (await alertsQuotaStore.used(day)) < used && (await alertsQuotaStore.used(day)) > 0);
  for (const r of clients) r.disconnect();
}

async function main(): Promise<void> {
  const redis = await throwawayRedis();
  try {
    await mongoose.connect(URI);
    await mongoose.connection.dropDatabase();
    const p = await loadParts();
    await sharedPoll(p);
    await alertsFirst(p);
    await budgets(p);
    await twoInstances(p);
  } finally {
    await mongoose.connection.dropDatabase().catch(() => undefined);
    await mongoose.disconnect();
    redis.child.kill();
  }
  process.stdout.write(`\n${failed ? `${failed} failed, ` : ''}${passed} passed\n`);
  process.exit(failed ? 1 : 0);
}

void main();
