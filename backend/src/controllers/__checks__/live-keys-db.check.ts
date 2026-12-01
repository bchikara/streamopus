/**
 * Security review 2026-12-01: no host-facing Go live or egress route ever
 * answers with a stream key or a push address. Every destination is seeded
 * with a sentinel key (a setup's pasted key, a key typed into the Go live
 * dialog, a signed-in YouTube channel and Twitch channel whose platforms
 * answer with sentinel keys), then the host's routes are called as the
 * browser calls them: setups list (brief and full as a team viewer), setup
 * use, add destination, signed-in prepare, egress start, update (remove and
 * add again), list and stop. Asserts:
 *
 * - no response body contains a sentinel or an rtmp/rtmps/srt address;
 * - LiveKit still receives every full push address, from the server;
 * - removing a destination by reference removes exactly its address;
 * - the old raw shapes (`destinations` with url + key, `addUrls`) are refused;
 * - someone else's references are refused (another host, a producer, a stranger);
 * - nothing written to the logs contains a sentinel, even an error that
 *   quotes a push address (utils/logger.ts keeps only the host).
 *
 * LiveKit (Twirp over fetch) and the platforms are answered by a fake fetch;
 * nothing reaches the network.
 *
 *   run:   npx tsx src/controllers/__checks__/live-keys-db.check.ts
 *   needs: a local mongod on :27017 (own throwaway database, dropped) and
 *          Redis at REDIS_HOST/REDIS_PORT (the studio store; without it the
 *          store falls back to memory and the check still holds).
 */
process.env.LIVEKIT_WS_URL = 'ws://livekit.check.test:7880';
process.env.YOUTUBE_CLIENT_ID = 'yt-check';
process.env.YOUTUBE_CLIENT_SECRET = 'yt-check-secret';
process.env.TWITCH_CLIENT_ID = 'tw-check';
process.env.TWITCH_CLIENT_SECRET = 'tw-check-secret';
process.env.USAGE_ENFORCE = 'false';
import dotenv from 'dotenv';
dotenv.config();
import assert from 'node:assert/strict';
import type { Request as ExpressRequest, Response as ExpressResponse } from 'express';
import mongoose from 'mongoose';

const DB = 'mongodb://localhost:27017/opus-live-keys-check';
const SENT = { pasted: 'SENTINELpasted7Q2', typed: 'SENTINELtyped8W3', yt: 'SENTINELyt9E4', tw: 'SENTINELtw0R5' };
const SENTINELS = Object.values(SENT);
const ADDRESS = /\b(rtmps?|srt):\/\//i;
const YT = 'https://www.googleapis.com/auth/';

let passed = 0;
async function check(name: string, fn: () => Promise<void>): Promise<void> {
  try { await fn(); passed++; process.stdout.write(`ok   ${name}\n`); } catch (e) { process.stdout.write(`FAIL ${name}\n`); throw e; }
}

/** Everything the process logs, to look for keys afterwards. */
const logged: string[] = [];
for (const stream of [process.stdout, process.stderr]) {
  const write = stream.write.bind(stream) as (chunk: unknown, ...rest: unknown[]) => boolean;
  (stream as unknown as { write: (chunk: unknown, ...rest: unknown[]) => boolean }).write = (chunk: unknown, ...rest: unknown[]) => { logged.push(String(chunk)); return write(chunk, ...rest); };
}

interface FakeEgress { egressId: string; roomName: string; status: string; urls: string[] }
const egresses = new Map<string, FakeEgress>();
const twirp: Array<{ method: string; body: string }> = [];
const info = (e: FakeEgress) => ({ egressId: e.egressId, roomName: e.roomName, status: e.status, streamResults: e.urls.map((url) => ({ url, status: 'ACTIVE' })) });
const json = (body: unknown, status = 200) => new Response(body === null ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function liveKit(method: string, body: Record<string, unknown>): Response {
  if (method === 'StartRoomCompositeEgress') {
    // The request names the outputs in more than one field; each address once.
    const urls = [...new Set((JSON.stringify(body).match(/"((?:rtmps?|srt):\/\/[^"]+)"/g) ?? []).map((x) => x.slice(1, -1)))];
    const e = { egressId: `EG_${egresses.size + 1}`, roomName: String(body.roomName), status: 'EGRESS_ACTIVE', urls };
    egresses.set(e.egressId, e);
    return json(info(e));
  }
  if (method === 'UpdateStream') {
    const e = egresses.get(String(body.egressId));
    if (!e) return json({ code: 'not_found', msg: 'no egress' }, 404);
    const add = (body.addOutputUrls as string[] | undefined) ?? [];
    const remove = (body.removeOutputUrls as string[] | undefined) ?? [];
    e.urls = [...e.urls.filter((u) => !remove.includes(u)), ...add];
    return json(info(e));
  }
  if (method === 'ListEgress') {
    const list = [...egresses.values()].filter((e) => (!body.egressId || e.egressId === body.egressId) && (!body.roomName || e.roomName === body.roomName) && (!body.active || e.status === 'EGRESS_ACTIVE'));
    return json({ items: list.map(info) });
  }
  if (method === 'StopEgress') {
    const e = egresses.get(String(body.egressId));
    if (e) e.status = 'EGRESS_COMPLETE';
    return json(e ? info(e) : {});
  }
  return json({});
}

function platform(url: string, method: string): Response {
  if (url.includes('/youtube/v3/liveStreams') && method === 'POST') return json({ id: 'S1', cdn: { ingestionInfo: { ingestionAddress: 'rtmp://a.rtmp.youtube.com/live2', streamName: SENT.yt } } });
  if (url.includes('/youtube/v3/liveBroadcasts')) return json({ id: 'B1', status: { lifeCycleStatus: 'ready' } });
  if (url.includes('/helix/streams/key')) return json({ data: [{ stream_key: SENT.tw }] });
  if (url.includes('/helix/channels')) return json(null, 204);
  return json({ error: 'unexpected' }, 500);
}

const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const body = typeof init?.body === 'string' ? init.body : '';
  const tw = /\/twirp\/livekit\.\w+\/(\w+)$/.exec(url);
  if (tw) { twirp.push({ method: tw[1], body }); return liveKit(tw[1], body ? (JSON.parse(body) as Record<string, unknown>) : {}); }
  if (/googleapis\.com|api\.twitch\.tv|id\.twitch\.tv/.test(url)) return platform(url, init?.method ?? 'GET');
  if (url.includes('.check.test')) return json({});
  return realFetch(input, init);
}) as typeof fetch;

type Handler = (req: ExpressRequest, res: ExpressResponse) => Promise<void>;
interface Reply { status: number; body: unknown; text: string }

async function call(handler: Handler, userId: unknown, opts: { body?: unknown; params?: Record<string, string>; query?: Record<string, string>; method?: string } = {}): Promise<Reply> {
  let status = 200;
  let body: unknown;
  const res = { status(c: number) { status = c; return res; }, json(b: unknown) { body = b; return res; } };
  await handler({ user: { userId: String(userId) }, body: opts.body ?? {}, params: opts.params ?? {}, query: opts.query ?? {}, method: opts.method ?? 'POST' } as unknown as ExpressRequest, res as unknown as ExpressResponse);
  return { status, body, text: JSON.stringify(body ?? null) };
}

/** The point of the check: a reply the browser gets never carries a key or a push address. */
function clean(r: Reply, what: string): void {
  for (const s of SENTINELS) assert.ok(!r.text.includes(s), `${what}: key ${s} in the reply ${r.text}`);
  assert.ok(!ADDRESS.test(r.text), `${what}: push address in the reply ${r.text}`);
}

async function main(): Promise<void> {
  await mongoose.connect(DB);
  await mongoose.connection.dropDatabase();
  const Setup = (await import('../../models/Setup')).default;
  const Session = (await import('../../models/Session')).default;
  const { Workspace } = await import('../../models/Workspace');
  const { SocialAccount } = await import('../../models/SocialAccount');
  const { sealTokens } = await import('../../services/social/tokens');
  const { buildDestinations } = await import('../../services/setupDestinations');
  const setupCtl = await import('../setupController');
  const live = await import('../livekitController');
  const { registerDestination } = await import('../liveTargetController');
  const { postLivePrepare } = await import('../socialLiveController');

  const host = new mongoose.Types.ObjectId();
  const producer = new mongoose.Types.ObjectId();
  const viewer = new mongoose.Types.ObjectId();
  const stranger = new mongoose.Types.ObjectId();
  const ws = await Workspace.create({ name: 'Host', ownerId: host, personalOf: host, members: [{ userId: viewer, role: 'viewer' }] });
  await Workspace.create({ name: 'Other', ownerId: stranger, personalOf: stranger, members: [] });
  // The viewer looks at the host's workspace (their current one).
  await mongoose.connection.collection('users').insertOne({ _id: viewer, email: 'viewer@example.test', name: 'Viewer', currentWorkspaceId: ws._id });
  const tokens = (scopes: string[]) => sealTokens({ accessToken: 'acc', refreshToken: 'ref', expiresAt: new Date(Date.now() + 3600_000), scopes });
  const yt = await SocialAccount.create({ workspaceId: ws._id, userId: host, platform: 'youtube', externalId: 'UC1', name: 'yt', ...tokens([`${YT}youtube.force-ssl`]) });
  const tw = await SocialAccount.create({ workspaceId: ws._id, userId: host, platform: 'twitch', externalId: '44', name: 'tw', handle: 'cue', ...tokens(['channel:read:stream_key', 'channel:manage:broadcast']) });
  const built = await buildDestinations([
    { platform: 'kick', rtmpUrl: 'rtmps://ingest.kick.example.net/app', streamKey: SENT.pasted },
    { platform: 'youtube', accountId: String(yt._id) },
    { platform: 'twitch', accountId: String(tw._id) },
  ], String(host), String(ws._id));
  assert.ok(Array.isArray(built));
  const setup = await Setup.create({ userId: host, workspaceId: ws._id, name: 'Kit', destinations: built });
  const destIds = setup.destinations.map((d) => String((d as typeof d & { _id: unknown })._id));
  const session = await Session.create({ userId: host, name: 'Show', date: new Date(), startTime: '18:00', endTime: '19:00', crew: [{ userId: producer, role: 'producer', name: 'Pat', email: 'pat@example.test' }] });
  const room = String(session._id);
  const strangerRoom = String((await Session.create({ userId: stranger, name: 'Theirs', date: new Date(), startTime: '18:00', endTime: '19:00' }))._id);
  const pastedRef = { setupId: String(setup._id), destinationId: destIds[0] };

  await check('setups list: brief has no address; a viewer sees the host only', async () => {
    const brief = await call(setupCtl.listSetups as Handler, host, { method: 'GET', query: { brief: '1' } });
    clean(brief, 'setups brief');
    const asViewer = await call(setupCtl.listSetups as Handler, viewer, { method: 'GET' });
    clean(asViewer, 'setups as viewer');
    assert.match(asViewer.text, /ingest\.kick\.example\.net/);
  });

  let useBody: { destinations?: Array<{ ref: unknown; keyHint: string; signedIn?: unknown }> } = {};
  await check('setup use names destinations by reference with a masked hint', async () => {
    const r = await call(setupCtl.useSetup as Handler, host, { params: { id: String(setup._id) } });
    clean(r, 'setups/:id/use');
    useBody = r.body as typeof useBody;
    assert.deepEqual(useBody.destinations?.[0].ref, pastedRef);
    assert.equal(useBody.destinations?.[0].keyHint, `••••${SENT.pasted.slice(-4)}`);
    assert.equal((await call(setupCtl.useSetup as Handler, viewer, { params: { id: String(setup._id) } })).status, 404, 'a viewer may not use it');
  });

  await check('a signed-in destination says up front when this server cannot go live on its platform', async () => {
    const signed = (useBody.destinations ?? []).map((d) => d.signedIn as { notSetUp?: string | null } | undefined).filter(Boolean);
    assert.ok(signed.length >= 2, 'the setup has signed-in destinations');
    assert.ok(signed.every((x) => x?.notSetUp === null), 'set up here: no note');
    const { env } = await import('../../config/env');
    const saved = { id: env.TWITCH_CLIENT_ID, secret: env.TWITCH_CLIENT_SECRET };
    Object.assign(env, { TWITCH_CLIENT_ID: '', TWITCH_CLIENT_SECRET: '' });
    try {
      const r = await call(setupCtl.useSetup as Handler, host, { params: { id: String(setup._id) } });
      clean(r, 'setups/:id/use (Twitch not set up)');
      const rows = (r.body as { destinations: Array<{ platform: string; signedIn?: { notSetUp?: string | null } }> }).destinations;
      assert.equal(rows.find((d) => d.platform === 'twitch')?.signedIn?.notSetUp, 'Going live on Twitch by signing in is not set up on this server yet. A stream key still works.');
      assert.equal(rows.find((d) => d.platform === 'youtube')?.signedIn?.notSetUp, null);
    } finally {
      Object.assign(env, { TWITCH_CLIENT_ID: saved.id, TWITCH_CLIENT_SECRET: saved.secret });
    }
  });

  let typed = '';
  await check('a key typed into the dialog comes back as a handle', async () => {
    const r = await call(registerDestination as Handler, host, { body: { roomName: room, platform: 'custom', url: 'rtmp://typed.example.net/live', streamKey: SENT.typed } });
    clean(r, 'livekit/destinations');
    assert.equal(r.status, 201);
    typed = (r.body as { destination: { handle: string } }).destination.handle;
    assert.equal((await call(registerDestination as Handler, producer, { body: { roomName: room, url: 'rtmp://x.example.net/a', streamKey: 'k' } })).status, 403);
    assert.equal((await call(registerDestination as Handler, host, { body: { roomName: room, url: 'http://not-a-stream', streamKey: 'k' } })).status, 400);
  });

  const handles: string[] = [];
  await check('signed-in prepare answers with handles, no address or key', async () => {
    const r = await call(postLivePrepare as Handler, host, { body: { sessionId: room, title: 'Ep', items: destIds.slice(1).map((destinationId) => ({ setupId: String(setup._id), destinationId })) } });
    clean(r, 'social/live/prepare');
    const results = (r.body as { results: Array<{ ok: boolean; handle?: string; message?: string }> }).results;
    assert.ok(results.every((x) => x.ok && x.handle), r.text);
    handles.push(...results.map((x) => x.handle as string));
  });

  let egressId = '';
  await check('egress start: by reference; LiveKit gets every full address', async () => {
    const targets = [pastedRef, { handle: typed }, ...handles.map((handle) => ({ handle }))];
    const r = await call(live.startEgress as Handler, host, { body: { roomName: room, format: 'landscape', targets } });
    clean(r, 'egress/start');
    assert.equal(r.status, 200, r.text);
    egressId = (r.body as { egressId: string }).egressId;
    assert.deepEqual(egresses.get(egressId)?.urls, [
      `rtmps://ingest.kick.example.net/app/${SENT.pasted}`, `rtmp://typed.example.net/live/${SENT.typed}`,
      `rtmp://a.rtmp.youtube.com/live2/${SENT.yt}`, `rtmp://live.twitch.tv/app/${SENT.tw}`,
    ]);
  });

  await check('egress update: remove and add again by reference', async () => {
    const off = await call(live.updateEgress as Handler, host, { body: { egressId, remove: [{ handle: handles[0] }] } });
    clean(off, 'egress/update remove');
    assert.equal(off.status, 200, off.text);
    assert.ok(!egresses.get(egressId)?.urls.some((u) => u.includes(SENT.yt)));
    assert.match(twirp.filter((x) => x.method === 'UpdateStream').slice(-1)[0]?.body ?? '', new RegExp(SENT.yt));
    const on = await call(live.updateEgress as Handler, host, { body: { egressId, add: [{ handle: handles[0] }] } });
    clean(on, 'egress/update add');
    assert.equal(egresses.get(egressId)?.urls.filter((u) => u.includes(SENT.yt)).length, 1);
    const pastedOff = await call(live.updateEgress as Handler, host, { body: { egressId, remove: [pastedRef] } });
    clean(pastedOff, 'egress/update remove pasted');
    assert.ok(!egresses.get(egressId)?.urls.some((u) => u.includes(SENT.pasted)));
  });

  await check('egress list (crew view) has hosts only', async () => {
    const r = await call(live.listEgress as Handler, host, { method: 'GET', query: { roomName: room } });
    clean(r, 'egress/list');
    assert.match(r.text, /live\.twitch\.tv/);
  });

  await check('old raw shapes and other people\'s references are refused', async () => {
    const raw = await call(live.startEgress as Handler, host, { body: { roomName: room, destinations: [{ url: 'rtmp://x.example.net/a', streamKey: 'k' }] } });
    assert.equal(raw.status, 400);
    const rawUpdate = await call(live.updateEgress as Handler, host, { body: { egressId, addUrls: ['rtmp://x.example.net/a/k'] } });
    assert.equal(rawUpdate.status, 400);
    const asProducer = await call(live.startEgress as Handler, producer, { body: { roomName: room, targets: [pastedRef] } });
    assert.equal(asProducer.status, 403, asProducer.text);
    const asStranger = await call(live.startEgress as Handler, stranger, { body: { roomName: strangerRoom, targets: [pastedRef] } });
    assert.equal(asStranger.status, 400, asStranger.text);
    const theirHandle = await call(live.startEgress as Handler, stranger, { body: { roomName: strangerRoom, targets: [{ handle: typed }] } });
    assert.equal(theirHandle.status, 400, theirHandle.text);
    const producerAdds = await call(live.updateEgress as Handler, producer, { body: { egressId, add: [{ handle: typed }] } });
    assert.equal(producerAdds.status, 400, producerAdds.text);
    for (const r of [raw, rawUpdate, asProducer, asStranger, theirHandle, producerAdds]) clean(r, 'refusal');
  });

  await check('egress stop', async () => {
    clean(await call(live.stopEgress as Handler, host, { body: { egressId } }), 'egress/stop');
  });

  await check('no key in anything logged (an error quoting a push address included)', async () => {
    const { logger } = await import('../../utils/logger');
    logger.error('LiveKit egress start failed', new Error(`invalid output rtmp://a.rtmp.youtube.com/live2/${SENT.yt}`));
    logger.warn('Stream update', { urls: [`rtmps://u:${SENT.typed}@ingest.example.net/app/${SENT.pasted}`] });
    const all = logged.join('');
    assert.match(all, /rtmp:\/\/a\.rtmp\.youtube\.com\/\[redacted\]/);
    for (const s of SENTINELS) assert.ok(!all.includes(s), `logged ${s}`);
  });

  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  process.stdout.write(`${passed} passed\n`);
  process.exit(0);
}

main().catch(async (e) => {
  process.stderr.write(`${(e as Error).stack ?? String(e)}\n`);
  await mongoose.connection.dropDatabase().catch(() => undefined);
  await mongoose.disconnect().catch(() => undefined);
  process.exit(1);
});
