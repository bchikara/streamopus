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
 * one left out; ending transitions every open broadcast once. Security
 * review 2026-11-30: an account from another workspace is refused at save
 * and at go-live, and nobody without rights on the setup and its account
 * ever gets anything to stream with (a viewer of the team, a stranger); a
 * team editor going live with the team's setup still does. Security review
 * 2026-12-01: the host's prepare answers with handles only (no address or
 * key in the reply); a handle resolves on the server to the full push
 * address, only for the person and session it was made for.
 *
 *   run:   npx tsx src/services/social/__checks__/stream-connect-db.check.ts
 *   needs: a local mongod on :27017 (its own throwaway database, dropped) and
 *          Redis at REDIS_HOST/REDIS_PORT for the handles (the studio store).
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
  youtube: { ...creds('yt'), dailyQuota: 10000, uploadUnits: 1600, metricsReserve: 3400 }, tiktok: creds(''), twitch: { ...creds('tw'), audited: true },
  instagram: creds(''), facebook: creds(''), metaConfigId: '', linkedin: { ...creds(''), orgPosting: false, apiVersion: '202510' }, x: creds(''),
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
  const { resolveTargets } = await import('../../liveTargets');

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
    assert.match(String(await buildDestinations([{ platform: 'twitch', accountId: String(theirs._id) }], String(host), String(ws._id))), /Pick a connected Twitch account/);
    assert.match(String(await buildDestinations([{ platform: 'kick', accountId: String(yt._id) }], String(host), String(ws._id))), /not available for kick/);
    assert.match(String(await buildDestinations([{ platform: 'twitch', accountId: String(yt._id) }], String(host), String(ws._id))), /Pick a connected Twitch/);
  });
  const built = await buildDestinations(input, String(host), String(ws._id));
  assert.ok(Array.isArray(built));
  const setup = await Setup.create({ userId: host, workspaceId: ws._id, name: 'Kit', destinations: built });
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
    const body = JSON.stringify(r);
    assert.ok(!body.includes('key-S1') && !body.includes('live_4411_x') && !/rtmps?:\/\//.test(body), 'no address or key in the reply');
    assert.ok(a.ok && b.ok);
    assert.deepEqual({ ...a, handle: 'h' }, { destinationId: ids[0], ok: true, handle: 'h', watchUrl: 'https://www.youtube.com/watch?v=B1' });
    assert.deepEqual({ ...b, handle: 'h' }, { destinationId: ids[1], ok: true, handle: 'h', watchUrl: 'https://www.twitch.tv/cuecast' });
    const resolved = await resolveTargets(String(host), sessionId, [{ handle: a.handle }, { handle: b.handle }]);
    assert.deepEqual(Array.isArray(resolved) && resolved.map((x) => x.url), ['rtmp://a.rtmp.youtube.com/live2/key-S1', 'rtmp://live.twitch.tv/app/live_4411_x']);
    assert.equal(typeof await resolveTargets(String(producer), sessionId, [{ handle: a.handle }]), 'string', 'a handle is only its maker\'s');
    assert.equal(typeof await resolveTargets(String(host), String(new mongoose.Types.ObjectId()), [{ handle: a.handle }]), 'string', 'and only for its session');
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
    assert.deepEqual(g.groups[0].refs, [ids[0], ids[1], ids[3]].map((d) => `s:${String(setup._id)}:${d}`));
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

  await crossWorkspace({ Setup, Session, Workspace, SocialAccount, buildDestinations, prepareForSession, hostSetupGroups, deps, host, ws, acct });
  await twitchLiveAndAlerts({ Setup, Session, Workspace, SocialAccount, buildDestinations, prepareForSession, hostSetupGroups, deps, host, ws, acct });

  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  done();
  // The studio store (handles) holds a Redis connection open.
  process.exit(0);
}

type Mods = {
  Setup: typeof import('../../../models/Setup').default;
  Session: typeof import('../../../models/Session').default;
  Workspace: typeof import('../../../models/Workspace').Workspace;
  SocialAccount: typeof import('../../../models/SocialAccount').SocialAccount;
  buildDestinations: typeof import('../../setupDestinations').buildDestinations;
  prepareForSession: typeof import('../liveSession').prepareForSession;
  hostSetupGroups: typeof import('../../hostSetups').hostSetupGroups;
  deps: (r: Reply[]) => { s: ReturnType<typeof stubHttp>; d: LiveDeps };
  host: mongoose.Types.ObjectId;
  ws: { _id: unknown };
  acct: (platform: string, externalId: string, scopes: string[], owner?: mongoose.Types.ObjectId, wsId?: unknown) => Promise<{ _id: unknown }>;
};

const TW_SCOPES = ['channel:read:stream_key', 'channel:manage:broadcast'];
const hasKey = (r: { results?: Array<{ ok: boolean } & Record<string, unknown>> }): boolean => (r.results ?? []).some((x) => x.ok || 'streamKey' in x || 'url' in x || 'handle' in x);

/**
 * One Twitch connect serves going live and alerts, consent per purpose (show-event-sources
 * moved onto the shared store): a host whose Twitch account can go live allows alerts; the
 * connect asks again for live (Twitch has no incremental consent) plus the alert scopes,
 * returns through the one social callback, the account grants both, the alert row points at
 * it, and the alert adapter gets the account's token. Disconnecting the account removes the row.
 */
async function twitchLiveAndAlerts(m: Mods): Promise<void> {
  const { SocialAccount } = m;
  const { AlertSourceConnection } = await import('../../../models/AlertSourceConnection');
  const { startConnect, finishConnect, connectPurposes, disconnectAccount } = await import('../accounts');
  const { twitchTokenFor } = await import('../../alerts/sources/twitchConnect');
  const { grants } = await import('../oauth');
  const ALERTS = ['moderator:read:followers', 'channel:read:subscriptions', 'bits:read'];
  await m.acct('twitch', 'TW-LA', TW_SCOPES);
  await check('alerts connect re-asks for live: one token, both purposes', async () => {
    const { url, bind } = await startConnect(String(m.host), 'twitch', 'https://api.test', cfg, connectPurposes('twitch', ['alerts']));
    const q = new URL(url).searchParams;
    const asked = (q.get('scope') ?? '').split(' ');
    assert.ok([...TW_SCOPES, ...ALERTS].every((s) => asked.includes(s)), `scope ${asked.join(' ')}`);
    assert.equal(q.get('redirect_uri'), 'https://api.test/api/social/oauth/twitch/callback');
    const s = stubHttp([
      { status: 200, json: { access_token: 'tw-both', refresh_token: 'r2', expires_in: 14400, scope: [...TW_SCOPES, ...ALERTS] } },
      { status: 200, json: { data: [{ id: 'TW-LA', login: 'cuecast', display_name: 'CueCast' }] } },
    ]);
    const r = await finishConnect('twitch', { code: 'c', state: q.get('state') ?? '' }, bind, s.http, cfg);
    assert.ok(r.ok && r.purposes?.includes('alerts') && r.purposes.includes('live'), JSON.stringify(r));
    const acc = await SocialAccount.findOne({ platform: 'twitch', externalId: 'TW-LA' }).lean<{ _id: mongoose.Types.ObjectId; scopes: string[] }>();
    assert.ok(acc && grants('twitch', acc.scopes, 'live') && grants('twitch', acc.scopes, 'alerts'));
    const row = await AlertSourceConnection.findOne({ userId: m.host, platform: 'twitch' }).lean<{ _id: mongoose.Types.ObjectId; socialAccountId?: mongoose.Types.ObjectId; accessSealed?: string }>();
    assert.ok(row && String(row.socialAccountId) === String(acc._id) && !row.accessSealed, 'the alert row points at the shared account, no token of its own');
    const got = await twitchTokenFor(String(row._id), false, stubHttp([]).http);
    assert.deepEqual(got, { token: 'tw-both', userId: 'TW-LA' });
  });
  await check('disconnecting the Twitch account removes its alert row', async () => {
    const acc = await SocialAccount.findOne({ platform: 'twitch', externalId: 'TW-LA' }).lean<{ _id: mongoose.Types.ObjectId }>();
    await disconnectAccount(String(m.host), String(acc?._id), stubHttp([{ status: 200 }, { status: 200 }]).http);
    assert.equal(await AlertSourceConnection.countDocuments({ userId: m.host, platform: 'twitch' }), 0);
  });
}

/** Security review follow-up: workspaces must match, and keys only go to people with rights on the setup and account. */
async function crossWorkspace(m: Mods): Promise<void> {
  const teamOwner = new mongoose.Types.ObjectId();
  const editor = new mongoose.Types.ObjectId();
  const viewer = new mongoose.Types.ObjectId();
  const outsider = new mongoose.Types.ObjectId();
  const team = await m.Workspace.create({ name: 'Team', ownerId: teamOwner, members: [{ userId: m.host, role: 'editor' }, { userId: editor, role: 'editor' }, { userId: viewer, role: 'viewer' }] });
  const teamTwitch = await m.acct('twitch', 'T1', TW_SCOPES, teamOwner, team._id);
  const hostTeamTwitch = await m.acct('twitch', 'T2', TW_SCOPES, m.host, team._id);
  const mySession = async (who: mongoose.Types.ObjectId) => String((await m.Session.create({ userId: who, name: 'Their show', date: new Date(NOW), startTime: '18:00', endTime: '19:00' }))._id);

  await check('cross-workspace account refused at save', async () => {
    // The host may use hostTeamTwitch (editor in Team), but not in a setup of their personal workspace.
    assert.match(String(await m.buildDestinations([{ platform: 'twitch', accountId: String(hostTeamTwitch._id) }], String(m.host), String(m.ws._id))), /another workspace/);
    const personalYt = await m.acct('youtube', 'UC9', [`${YT}youtube.force-ssl`]);
    assert.match(String(await m.buildDestinations([{ platform: 'youtube', accountId: String(personalYt._id) }], String(m.host), String(team._id))), /another workspace/);
    const ok = await m.buildDestinations([{ platform: 'twitch', accountId: String(hostTeamTwitch._id) }], String(m.host), String(team._id));
    assert.ok(Array.isArray(ok));
  });

  await check('cross-workspace account refused at go-live, no key back', async () => {
    // Stored directly (as an old or moved setup could be): personal setup naming a Team account.
    const stray = await m.Setup.create({ userId: m.host, workspaceId: m.ws._id, name: 'Stray', destinations: [{ platform: 'twitch', accountId: hostTeamTwitch._id, rtmpUrl: '', keyCipher: '', keyLast4: '' }] });
    const destinationId = String((stray.destinations[0] as typeof stray.destinations[0] & { _id: unknown })._id);
    const { s, d } = m.deps([]);
    const r = await m.prepareForSession(String(m.host), { sessionId: await mySession(m.host), items: [{ setupId: String(stray._id), destinationId }] }, d);
    assert.equal(hasKey(r), false);
    assert.match(String(r.results?.[0] && !r.results[0].ok ? r.results[0].message : ''), /another workspace/);
    assert.equal(s.sent.length, 0, 'the platform is never asked');
    const g = await m.hostSetupGroups(String(m.host), String(stray._id), { sessionId: 'x', userId: String(m.host), title: 't' }, d);
    assert.deepEqual([g?.groups.length, g?.problems.length], [0, 1]);
  });

  const teamSetup = await m.Setup.create({ userId: teamOwner, workspaceId: team._id, name: 'Team kit', destinations: [{ platform: 'twitch', accountId: teamTwitch._id, rtmpUrl: '', keyCipher: '', keyLast4: '' }] });
  const teamItems = [{ setupId: String(teamSetup._id), destinationId: String((teamSetup.destinations[0] as typeof teamSetup.destinations[0] & { _id: unknown })._id) }];

  await check('no raw key for a team viewer or an outsider hosting their own show', async () => {
    const { s, d } = m.deps([]);
    for (const who of [viewer, outsider]) {
      const r = await m.prepareForSession(String(who), { sessionId: await mySession(who), items: teamItems }, d);
      assert.equal(r.status, 200);
      assert.equal(hasKey(r), false, `no key for ${String(who)}`);
    }
    assert.equal(s.sent.length, 0);
  });

  await check('a team editor going live with the team setup can stream it (by handle, key on the server)', async () => {
    const { d } = m.deps([{ status: 200, json: { data: [{ stream_key: 'live_T1' }] } }, { status: 204 }]);
    const sid = await mySession(editor);
    const r = await m.prepareForSession(String(editor), { sessionId: sid, items: teamItems }, d);
    assert.ok(!JSON.stringify(r).includes('live_T1'));
    const first = r.results?.[0];
    assert.ok(first?.ok);
    const { resolveTargets } = await import('../../liveTargets');
    const got = await resolveTargets(String(editor), sid, [{ handle: first.handle }]);
    assert.deepEqual(Array.isArray(got) && got.map((x) => x.url), ['rtmp://live.twitch.tv/app/live_T1']);
  });
}

main().catch(async (e) => {
  process.stderr.write(`${(e as Error).stack ?? String(e)}\n`);
  await mongoose.connection.dropDatabase().catch(() => undefined);
  await mongoose.disconnect().catch(() => undefined);
  process.exit(1);
});
