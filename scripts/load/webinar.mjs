#!/usr/bin/env node
// A large webinar: a registration burst, then many viewers on the watch page at
// once with heartbeats, pre-show chat, and the host hiding lines (moderation).
//
//   TARGET=http://127.0.0.1:18571 LOAD_ALLOW_LOCAL=1 LOAD_SPOOF_IPS=1 LOAD_VERIFY=mongo \
//   LOAD_MONGO_URI=mongodb://127.0.0.1:27017/cue-load LOAD_REGISTRATIONS=1000 LOAD_BURST_SEC=60 \
//   LOAD_VIEWERS=500 LOAD_CHAT_SEC=60 node scripts/load/webinar.mjs
//
// The show is booked 10 minutes from now with the waiting room's pre-show chat
// on, so chat is open without a live stream. Each registration comes from its
// own address (LOAD_SPOOF_IPS=1 on a TRUST_PROXY=1 test stack), as real sign-ups do.
// Registrants use @load-test.example.com addresses (no mail can be delivered);
// they are deleted with the host's account at the end. LOAD_OFFICE_IPS=1 has every viewer
// watch from one address after signing up (the per-address limits of an office network).
import { Api, field, ipFor, str } from './lib/http.mjs';
import { allPassed, print, printErr, verdictsFor, writeReport } from './lib/report.mjs';
import { intEnv, now, outDir, pool, requireTarget, runId, sleep, strEnv, timed } from './lib/runner.mjs';
import { summarizeAll } from './lib/stats.mjs';
import { once, onceWhere, openSocket } from './lib/studio.mjs';
import { LOAD_DOMAIN, deleteUsers, makeUsers } from './lib/users.mjs';

/** @typedef {import('./lib/stats.mjs').Sample} Sample */
/** @typedef {import('socket.io-client').Socket} Socket */
/** @typedef {{ token: string, ip: string, socket?: Socket }} Viewer */

const SCRIPT = 'webinar';
const target = requireTarget(SCRIPT);
const settings = {
  registrations: intEnv('LOAD_REGISTRATIONS', 1000, { min: 1, max: 20_000 }),
  burstSec: intEnv('LOAD_BURST_SEC', 60, { min: 1 }),
  viewers: intEnv('LOAD_VIEWERS', 500, { min: 1, max: 20_000 }),
  chatSec: intEnv('LOAD_CHAT_SEC', 60, { min: 5 }),
  chatEveryMs: intEnv('LOAD_CHAT_EVERY_MS', 20_000, { min: 1000 }),
  beatEveryMs: intEnv('LOAD_BEAT_MS', 30_000, { min: 1000 }),
  hideEvery: intEnv('LOAD_HIDE_EVERY', 10, { min: 1 }),
  observers: intEnv('LOAD_OBSERVERS', 20, { min: 1 }),
  // Viewers watch from this many shared addresses (an office or campus behind one NAT); 0 = each from their own.
  officeIps: intEnv('LOAD_OFFICE_IPS', 0, { min: 0 }),
};

/** Starting assumptions: a sign-up answers within 1 s, a chat line reaches viewers within 1 s, at p95. */
const TARGETS = [
  { label: 'register', p95Ms: 1000, maxErrorRate: 0.01 },
  { label: 'chat.ack', p95Ms: 500, maxErrorRate: 0.01 },
  { label: 'chat.delivery', p95Ms: 1000, maxErrorRate: 0.01 },
  { label: 'hide.delivery', p95Ms: 1000, maxErrorRate: 0.02 },
  { label: 'beat.heartbeat', p95Ms: 300, maxErrorRate: 0.01 },
  { label: 'beat.here', p95Ms: 300, maxErrorRate: 0.01 },
];

/**
 * UTC date and HH:MM a number of minutes from now.
 * @param {number} minutes
 */
function slotIn(minutes) {
  const d = new Date(Date.now() + minutes * 60_000);
  return { date: d.toISOString().slice(0, 10), time: d.toISOString().slice(11, 16) };
}

/**
 * The host's webinar: a session starting in 10 minutes, registration open, the view-only audience and pre-show chat on.
 * @param {Api} api
 * @param {import('./lib/users.mjs').LoadUser} host
 */
async function makeWebinar(api, host) {
  const start = slotIn(10);
  const end = slotIn(130);
  const s = await api.call('POST', '/api/sessions', { token: host.token, ip: host.ip, json: { name: 'Load webinar', date: start.date, startTime: start.time, endTime: end.date === start.date ? end.time : '23:59', timezone: 'UTC' } });
  const sessionId = str(field(s.body, 'session', '_id'));
  if (!sessionId) throw new Error(`Could not book the session (${s.status})`);
  const w = await api.call('PUT', `/api/webinars/session/${sessionId}`, {
    token: host.token, ip: host.ip,
    json: { open: true, capacity: 0, audience: { enabled: true, chat: true, capacity: 100_000 }, waitingRoom: { chat: true, opensMin: 30 } },
  });
  const publicId = str(field(w.body, 'webinar', 'publicId'));
  if (!publicId) throw new Error(`Could not open registration (${w.status}: ${JSON.stringify(w.body).slice(0, 200)})`);
  return { sessionId, publicId };
}

/**
 * N sign-ups spread evenly over the burst, each from its own address.
 * @param {Api} api
 * @param {string} publicId
 * @param {string} run
 * @returns {Promise<{ samples: Sample[], viewers: Viewer[] }>}
 */
async function registerBurst(api, publicId, run) {
  /** @type {Sample[]} */
  const samples = [];
  /** @type {Viewer[]} */
  const viewers = [];
  const gap = (settings.burstSec * 1000) / settings.registrations;
  const t0 = now();
  await Promise.all(Array.from({ length: settings.registrations }, async (_, i) => {
    await sleep(Math.max(0, t0 + i * gap - now()));
    const ip = ipFor(50_000 + i);
    const { sample, answer } = await api.timed('register', 'POST', `/api/webinars/public/${publicId}/register`, { ip, json: { name: `Viewer ${i}`, email: `wr-${run}-${i}@${LOAD_DOMAIN}`, consent: true, timezone: 'UTC' } });
    samples.push(sample);
    const token = str(field(answer?.body, 'watchUrl')).split('/').filter(Boolean).pop() ?? '';
    if (token) viewers.push({ token, ip: settings.officeIps ? ipFor(60_000 + (i % settings.officeIps)) : ip });
  }));
  return { samples, viewers };
}

/**
 * Opens the watch-page socket and says hello (chat history, polls, own state).
 * @param {Viewer} v
 * @returns {Promise<Sample>}
 */
async function connectViewer(v) {
  const r = await timed('viewer.connect', async () => {
    const socket = openSocket(target, { watch: v.token }, v.ip);
    v.socket = socket;
    await once(socket, 'connect', 'connect_error');
    const ack = await new Promise((resolve) => socket.emit('audience:hello', {}, resolve));
    const ok = field(ack, 'ok') === true;
    return { status: ok ? 'hello' : 'refused', ok, value: true };
  });
  return r.sample;
}

/**
 * Heartbeat and presence ping every beatEveryMs per viewer, as useWatchBeat does.
 * @param {Api} api
 * @param {Viewer[]} viewers
 * @param {number} endAt
 * @param {Sample[]} out
 */
async function beats(api, viewers, endAt, out) {
  await Promise.all(viewers.map(async (v, k) => {
    await sleep((settings.beatEveryMs * k) / viewers.length);
    while (now() < endAt) {
      const t0 = now();
      out.push((await api.timed('beat.heartbeat', 'POST', `/api/webinars/watch/${v.token}/heartbeat`, { ip: v.ip, json: { kind: 'live' } })).sample);
      out.push((await api.timed('beat.here', 'POST', `/api/webinars/watch/${v.token}/here`, { ip: v.ip })).sample);
      await sleep(Math.max(0, settings.beatEveryMs - (now() - t0)));
    }
  }));
}

/**
 * Every viewer sends a line every chatEveryMs. Some viewers observe: delivery is timed until each saw the line.
 * The host hides every hideEvery-th line; the hide is timed until the observers dropped it.
 * @param {Api} api
 * @param {import('./lib/users.mjs').LoadUser} host
 * @param {string} sessionId
 * @param {Viewer[]} viewers
 * @param {number} endAt
 * @param {Sample[]} out
 */
async function chat(api, host, sessionId, viewers, endAt, out) {
  const observers = viewers.slice(0, settings.observers).map((v) => v.socket).filter((s) => s?.connected);
  let n = 0;
  await Promise.all(viewers.map(async (v, k) => {
    await sleep((settings.chatEveryMs * k) / viewers.length);
    while (now() < endAt && v.socket?.connected) {
      const t0 = now();
      const tag = `load line ${++n} ${Math.random().toString(36).slice(2, 8)}`;
      const seen = observers.map((s) => onceWhere(/** @type {Socket} */ (s), 'audience:chat', (d) => field(d, 'text') === tag, 10_000));
      const sent = await timed('chat.ack', async () => {
        const ack = await new Promise((resolve) => v.socket?.emit('audience:chat', { text: tag }, resolve));
        return { status: field(ack, 'ok') === true ? 'ok' : str(field(ack, 'message')).slice(0, 30) || 'refused', ok: field(ack, 'ok') === true, value: str(field(ack, 'id')) };
      });
      out.push(sent.sample);
      if (sent.sample.ok) {
        const d = await timed('chat.delivery', async () => { await Promise.all(seen); return { status: 'seen', ok: true, value: true }; });
        out.push({ ...d.sample, ms: now() - t0 });
        if (sent.value && n % settings.hideEvery === 0) out.push(await hide(api, host, sessionId, sent.value, observers));
      } else {
        seen.forEach((p) => p.catch(() => undefined));
      }
      await sleep(Math.max(0, settings.chatEveryMs - (now() - t0)));
    }
  }));
}

/**
 * @param {Api} api
 * @param {import('./lib/users.mjs').LoadUser} host
 * @param {string} sessionId
 * @param {string} id
 * @param {Array<Socket | undefined>} observers
 */
async function hide(api, host, sessionId, id, observers) {
  const seen = observers.map((s) => onceWhere(/** @type {Socket} */ (s), 'audience:chat-hidden', (d) => field(d, 'id') === id, 10_000));
  const r = await timed('hide.delivery', async () => {
    const a = await api.call('POST', `/api/webinars/session/${sessionId}/audience/messages/${id}/hide`, { token: host.token, ip: host.ip, json: { hidden: true } });
    if (!a.ok) { seen.forEach((p) => p.catch(() => undefined)); return { status: a.status, ok: false, value: false }; }
    await Promise.all(seen);
    return { status: 'seen', ok: true, value: true };
  });
  return r.sample;
}

async function main() {
  const api = new Api(target, { connections: 512, insecureTls: strEnv('LOAD_INSECURE_TLS') === '1' });
  const run = runId();
  const startedAt = new Date().toISOString();
  const t0 = now();
  /** @type {Sample[]} */
  const setup = [];
  /** @type {import('./lib/users.mjs').LoadUser[]} */
  let hosts = [];
  /** @type {Viewer[]} */
  let viewers = [];
  try {
    hosts = await makeUsers(api, run, 1, setup);
    const host = hosts[0];
    if (!host) throw new Error('The host account could not sign in; see setup steps.');
    const { sessionId, publicId } = await makeWebinar(api, host);
    print(`${SCRIPT}: ${settings.registrations} registrations over ${settings.burstSec} s`);
    const reg = await registerBurst(api, publicId, run);
    viewers = reg.viewers.slice(0, settings.viewers);
    print(`${SCRIPT}: ${reg.viewers.length} registered; ${viewers.length} viewers connecting`);
    const connects = await pool(viewers, 50, connectViewer);
    const live = viewers.filter((v) => v.socket?.connected);
    print(`${SCRIPT}: ${live.length} viewers on the watch page; chat, heartbeats and moderation for ${settings.chatSec} s`);
    /** @type {Sample[]} */
    const during = [];
    const endAt = now() + settings.chatSec * 1000;
    await Promise.all([beats(api, live, endAt, during), chat(api, host, sessionId, live, endAt, during)]);
    for (const v of viewers) v.socket?.disconnect();
    const steps = [...summarizeAll(setup, 0), ...summarizeAll(reg.samples, settings.burstSec), ...summarizeAll(connects, 0), ...summarizeAll(during, settings.chatSec)];
    const verdicts = verdictsFor(steps, TARGETS);
    const cleanup = await deleteUsers(api, hosts);
    const notes = [
      `Registrations from distinct addresses; per-address limits (registerLimiter 20/h per address and webinar, registerEmailLimiter) never trip here, as for real sign-ups.`,
      `${settings.observers} viewers time delivery; every viewer sends a line every ${settings.chatEveryMs} ms (socketRateLimit chat allows 8 per 10 s per person).`,
      `Cleanup: host deleted with the webinar and its registrants (${cleanup.deleted} deleted, ${cleanup.failed} failed).`,
    ];
    writeReport({ script: SCRIPT, target: target.href, startedAt, durationSec: Math.round((now() - t0) / 1000), settings, steps, targets: TARGETS, verdicts, notes }, outDir());
    process.exitCode = allPassed(verdicts) ? 0 : 1;
  } catch (error) {
    for (const v of viewers) v.socket?.disconnect();
    const cleanup = await deleteUsers(api, hosts);
    printErr(`${SCRIPT}: ${error instanceof Error ? error.message : String(error)} (cleanup: ${cleanup.deleted} deleted, ${cleanup.failed} failed)`);
    process.exitCode = 1;
  } finally {
    await api.close();
  }
}

await main();
