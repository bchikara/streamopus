/**
 * Going live by signing in against a real local Mongo, with the platforms
 * stubbed (no network): a setup with a signed-in YouTube channel, a signed-in
 * Twitch channel, a YouTube channel connected for uploads only and a pasted
 * key. Asserts the setup saves signed-in destinations without a key and
 * refuses someone else's account; the host's prepare creates the YouTube
 * stream + broadcast (stream id kept, broadcast remembered, 4 quota units),
 * reads the Twitch key and sets its title and category, and says plainly
 * that the upload-only channel needs reconnecting; a second go-live reuses
 * the stream; a stranger is refused; a producer's server-side go-live (the
 * host's setup) groups the pasted key with the prepared ones and lists the
 * one left out; ending transitions every open broadcast once.
 *
 *   run:   npx tsx src/services/social/__checks__/stream-connect-db.check.ts
 *   needs: a local mongod on :27017. Uses its own throwaway database and drops it.
 */
import dotenv from 'dotenv';
dotenv.config();
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import type { SocialConfig } from '../config';
import type { LiveDeps } from '../liveConnect';
import { memoryQuotaStore, pacificDay } from '../quota';
import { sealTokens } from '../tokens';
import { check, done, stubHttp, type Reply } from './stub';

const DB = 'mongodb://localhost:27017/opus-stream-connect-check';
const YT = 'https://www.googleapis.com/auth/';
const NOW = Date.UTC(2026, 10, 30, 18);
const creds = (id: string) => ({ clientId: id, clientSecret: `${id}-secret`, audited: false });
const cfg: SocialConfig = {
  youtube: { ...creds('yt'), dailyQuota: 10000, uploadUnits: 1600 }, tiktok: creds(''), twitch: { ...creds('tw'), audited: true },
  publicApiUrl: '', frontendUrl: 'https://app.test',
};
const ingest = (id: string) => ({ id, cdn: { ingestionInfo: { ingestionAddress: 'rtmp://a.rtmp.youtube.com/live2', streamName: `key-${id}` } } });

async function main(): Promise<void> {
  await mongoose.connect(DB);
  await mongoose.connection.dropDatabase();
  const Setup = (await import('../../../models/Setup')).default;
  const Session = (await import('../../../models/Session')).default;
  const { Workspace } = await import('../../../models/Workspace');
  const { SocialAccount } = await import('../../../models/SocialAccount');
  const { LiveBroadcast } = await import('../../../models/LiveBroadcast');
  const { buildDestinations, accountsOf, destinationView } = await import('../../setupDestinations');
  const { prepareForSession } = await import('../liveSession');
  const { endBroadcastsOf } = await import('../liveConnect');
  const { hostSetupGroups } = await import('../../hostSetups');

  const host = new mongoose.Types.ObjectId();
  const producer = new mongoose.Types.ObjectId();
  const stranger = new mongoose.Types.ObjectId();
  const ws = await Workspace.create({ name: 'Host', ownerId: host, personalOf: host, members: [] });
  const strangerWs = await Workspace.create({ name: 'Other', ownerId: stranger, personalOf: stranger, members: [] });
  const tokens = (scopes: string[]) => sealTokens({ accessToken: 'acc', refreshToken: 'ref', expiresAt: new Date(Date.now() + 3600_000), scopes });
  const acct = (platform: string, externalId: string, scopes: string[], owner = host, wsId = ws._id) => SocialAccount.create({ workspaceId: wsId, userId: owner, platform, externalId, name: `${platform}-${externalId}`, handle: platform === 'twitch' ? 'cuecast' : undefined, ...tokens(scopes) });
  const yt = await acct('youtube', 'UC1', [`${YT}youtube.force-ssl`, `${YT}youtube.upload`]);
  const tw = await acct('twitch', '4411', ['channel:read:stream_key', 'channel:manage:broadcast']);
  const ytUploadOnly = await acct('youtube', 'UC2', [`${YT}youtube.upload`]);
  const theirs = await acct('twitch', '999', ['channel:read:stream_key', 'channel:manage:broadcast'], stranger, strangerWs._id);

  const input = [
    { platform: 'youtube', accountId: String(yt._id), live: { privacy: 'unlisted', madeForKids: false } },
    { platform: 'twitch', accountId: String(tw._id), live: { categoryId: '509658', categoryName: 'Just Chatting' } },
    { platform: 'youtube', accountId: String(ytUploadOnly._id) },
    { platform: 'kick', rtmpUrl: 'rtmps://fa723fc1b171.global-contribute.live-video.net/app', streamKey: 'sk_kick_1234' },
  ];
  await check('setup saves signed-in destinations without a key, refuses another account', async () => {
    assert.match(String(await buildDestinations([{ platform: 'twitch', accountId: String(theirs._id) }], String(host))), /Pick a connected Twitch account/);
    assert.match(String(await buildDestinations([{ platform: 'kick', accountId: String(yt._id) }], String(host))), /not available for kick/);
    assert.match(String(await buildDestinations([{ platform: 'twitch', accountId: String(yt._id) }], String(host))), /Pick a connected Twitch/);
  });
  const built = await buildDestinations(input, String(host));
  assert.ok(Array.isArray(built));
  const setup = await Setup.create({ userId: host, name: 'Kit', destinations: built });
  const ids = setup.destinations.map((d) => String((d as typeof d & { _id: unknown })._id));
  await check('listed: account shown, no key', async () => {
    const accounts = await accountsOf([setup]);
    const views = setup.destinations.map((d) => destinationView(d, accounts));
    assert.equal(views[0].signedIn, true);
    assert.deepEqual('account' in views[0] ? views[0].account : null, { id: String(yt._id), platform: 'youtube', name: 'youtube-UC1', status: 'connected', canLive: true });
    assert.equal('account' in views[2] && views[2].account?.canLive, false);
    assert.equal(views[3].keyLast4, '1234');
    assert.equal(setup.destinations[0].keyCipher, '');
    assert.equal(setup.destinations[1].live?.categoryId, '509658');
  });

  const session = await Session.create({ userId: host, name: 'Weekly show', date: new Date(NOW), startTime: '18:00', endTime: '19:00', crew: [{ userId: producer, role: 'producer', name: 'Pat', email: 'pat@example.test' }] });
  const sessionId = String(session._id);
  const quota = memoryQuotaStore();
  const deps = (replies: Reply[]) => { const s = stubHttp(replies); return { s, d: { http: s.http, cfg, quota, now: () => NOW } as LiveDeps }; };
  const items = ids.slice(0, 3).map((destinationId) => ({ setupId: String(setup._id), destinationId }));

  await check('host prepares: youtube stream + broadcast, twitch key + title, upload-only told to reconnect', async () => {
    const { s, d } = deps([
      { status: 200, json: ingest('S1') }, { status: 200, json: { id: 'B1' } }, { status: 200, json: { id: 'B1' } },
      { status: 200, json: { data: [{ stream_key: 'live_4411_x' }] } }, { status: 204 },
    ]);
    const r = await prepareForSession(String(host), { sessionId, items, title: 'Ep 1', description: 'First one' }, d);
    assert.equal(r.status, 200);
    const [a, b, c] = r.results ?? [];
    assert.deepEqual(a, { destinationId: ids[0], ok: true, url: 'rtmp://a.rtmp.youtube.com/live2', streamKey: 'key-S1', watchUrl: 'https://www.youtube.com/watch?v=B1' });
    assert.deepEqual(b, { destinationId: ids[1], ok: true, url: 'rtmp://live.twitch.tv/app', streamKey: 'live_4411_x', watchUrl: 'https://www.twitch.tv/cuecast' });
    assert.equal(c.ok, false);
    assert.ok(!c.ok && c.reconnect === true && /allow live streaming/.test(c.message));
    assert.equal(s.left(), 0);
    assert.equal(JSON.parse(s.sent[1].body).status.privacyStatus, 'unlisted');
    assert.equal(JSON.parse(s.sent[1].body).snippet.title, 'Ep 1');
    assert.deepEqual(JSON.parse(s.sent[4].body), { title: 'Ep 1', game_id: '509658' });
    assert.equal((await Setup.findById(setup._id))?.destinations[0].live?.ytStreamId, 'S1');
    const rows = await LiveBroadcast.find({ sessionId });
    assert.deepEqual(rows.map((x) => [x.broadcastId, x.status, x.title]), [['B1', 'open', 'Ep 1']]);
    assert.equal(quota.days.get(pacificDay(NOW)), 4);
  });

  await check('a second go-live reuses the stream; a stranger and bad input are refused', async () => {
    const { s, d } = deps([{ status: 200, json: { items: [ingest('S1')] } }, { status: 200, json: { id: 'B2' } }, { status: 200, json: { id: 'B2' } }]);
    const r = await prepareForSession(String(host), { sessionId, items: items.slice(0, 1) }, d);
    assert.ok(r.results?.[0].ok);
    assert.match(s.sent[0].url, /liveStreams\?part=id,cdn&id=S1$/);
    assert.equal(JSON.parse(s.sent[1].body).snippet.title, 'Weekly show');
    assert.equal((await prepareForSession(String(stranger), { sessionId, items }, d)).status, 403);
    assert.equal((await prepareForSession(String(producer), { sessionId, items }, d)).status, 403);
    assert.equal((await prepareForSession(String(host), { sessionId, items: [] }, d)).status, 400);
  });

  await check('producer go-live with the host setup on the server', async () => {
    const { d } = deps([
      { status: 200, json: { items: [ingest('S1')] } }, { status: 200, json: { id: 'B3' } }, { status: 200, json: { id: 'B3' } },
      { status: 200, json: { data: [{ stream_key: 'live_4411_x' }] } }, { status: 204 },
    ]);
    const g = await hostSetupGroups(String(host), String(setup._id), { sessionId, userId: String(producer), title: 'Weekly show' }, d);
    assert.ok(g);
    assert.deepEqual(g.groups.map((x) => [x.format, x.destinations.map((t) => t.streamKey)]), [['landscape', ['key-S1', 'live_4411_x', 'sk_kick_1234']]]);
    assert.equal(g.problems.length, 1);
    assert.match(g.problems[0], /allow live streaming/);
  });

  await check('ending ends every open broadcast once', async () => {
    const st = { status: 200, json: { items: [{ id: 'B', status: { lifeCycleStatus: 'live' } }] } };
    const { s, d } = deps([st, { status: 200, json: {} }, st, { status: 200, json: {} }, st, { status: 200, json: {} }]);
    assert.equal(await endBroadcastsOf(sessionId, d), 3);
    assert.equal(s.left(), 0);
    assert.deepEqual(s.sent.filter((x) => x.method === 'POST').map((x) => new URL(x.url).searchParams.get('id')).sort(), ['B1', 'B2', 'B3']);
    assert.equal(await LiveBroadcast.countDocuments({ sessionId, status: 'open' }), 0);
    assert.equal(await endBroadcastsOf(sessionId, d), 0);
  });

  await check('a disconnected account: the setup says so at go-live', async () => {
    await SocialAccount.deleteOne({ _id: tw._id });
    const { d } = deps([]);
    const r = await prepareForSession(String(host), { sessionId, items: [items[1]] }, d);
    assert.ok(r.results && !r.results[0].ok && /no longer connected/.test(r.results[0].message));
  });

  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  done();
}

main().catch(async (e) => {
  process.stderr.write(`${(e as Error).stack ?? String(e)}\n`);
  await mongoose.connection.dropDatabase().catch(() => undefined);
  await mongoose.disconnect().catch(() => undefined);
  process.exit(1);
});
