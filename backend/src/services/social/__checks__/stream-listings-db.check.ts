/**
 * Stream listings ahead of the show (tracker stream-titles-schedule), against the fake
 * YouTube (services/social/stub) and a stubbed Twitch:
 * - a listing makes an upcoming YouTube broadcast with its title, description, privacy and the booking's time;
 * - a thumbnail is sniffed (JPEG/PNG only) and sent; quota is counted (50 a call) and warned about when low;
 * - moving the booking moves the broadcast, cancelling it deletes it; refusals stay on the row in plain words;
 * - going live binds the listed broadcast instead of making a new one, and the listing is used once;
 * - Twitch gets a schedule segment, created, moved and deleted, and asks to reconnect without the scope;
 * - only the host may list; a meeting or a past booking is refused.
 *
 *   run:   npx tsx src/services/social/__checks__/stream-listings-db.check.ts
 *   needs: a local mongod (a database of its own, utils/__checks__/checkDb).
 */
import dotenv from 'dotenv';
dotenv.config();
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { closeCheckDb, openCheckDb } from '../../../utils/__checks__/checkDb';
import type { SocialConfig } from '../config';
import type { LiveDeps } from '../liveConnect';
import { memoryQuotaStore, pacificDay } from '../quota';
import { sealTokens } from '../tokens';
import { fakeBroadcasts, fakePlatformHttp, resetStub } from '../stub/fakePlatforms';
import { check, done, stubHttp } from './stub';

const YT = 'https://www.googleapis.com/auth/';
const NOW = Date.UTC(2026, 11, 10, 12);
const creds = (id: string) => ({ clientId: id, clientSecret: `${id}-secret`, audited: false });
const cfg: SocialConfig = {
  youtube: { ...creds('yt'), dailyQuota: 10000, uploadUnits: 1600, metricsReserve: 3400 }, tiktok: creds(''), twitch: { ...creds('tw'), audited: true },
  instagram: creds(''), facebook: creds(''), metaConfigId: '', linkedin: { ...creds(''), orgPosting: false, apiVersion: '202510' }, x: creds(''),
  publicApiUrl: '', frontendUrl: 'https://app.test',
};
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);

async function main(): Promise<void> {
  await openCheckDb('stream-listings');
  resetStub();
  const Setup = (await import('../../../models/Setup')).default;
  const Session = (await import('../../../models/Session')).default;
  const { Workspace } = await import('../../../models/Workspace');
  const { SocialAccount } = await import('../../../models/SocialAccount');
  const { LiveBroadcast } = await import('../../../models/LiveBroadcast');
  const { ScheduledStream } = await import('../../../models/ScheduledStream');
  const L = await import('../scheduledStreams');
  const { prepareDestination } = await import('../liveConnect');
  await ScheduledStream.init();

  const host = new mongoose.Types.ObjectId();
  const guest = new mongoose.Types.ObjectId();
  const ws = await Workspace.create({ name: 'Host', ownerId: host, personalOf: host, members: [] });
  const tokens = (access: string, scopes: string[]) => sealTokens({ accessToken: access, refreshToken: 'ref', expiresAt: new Date(Date.now() + 3600_000), scopes });
  const yt = await SocialAccount.create({ workspaceId: ws._id, userId: host, platform: 'youtube', externalId: 'UCstubYouTubeChannel00001', name: 'Stub channel', ...tokens('stub-youtube-access-1', [`${YT}youtube.force-ssl`]) });
  const tw = await SocialAccount.create({ workspaceId: ws._id, userId: host, platform: 'twitch', externalId: '4411', name: 'cuecast', handle: 'cuecast', ...tokens('tw-a', ['channel:read:stream_key', 'channel:manage:broadcast', 'channel:manage:schedule']) });
  const setup = await Setup.create({ userId: host, workspaceId: ws._id, name: 'Kit', destinations: [
    { platform: 'youtube', rtmpUrl: '', keyCipher: '', keyLast4: '', accountId: yt._id, live: { privacy: 'public' } },
    { platform: 'twitch', rtmpUrl: '', keyCipher: '', keyLast4: '', accountId: tw._id, live: {} },
  ] });
  const [ytDest, twDest] = setup.destinations.map((d) => String((d as typeof d & { _id: unknown })._id));
  const day = new Date(NOW + 86_400_000);
  const session = await Session.create({ userId: host, name: 'Weekly show', date: day, startTime: '18:00', endTime: '19:30', timezone: 'UTC', crew: [{ userId: guest, role: 'guest', name: 'Gus' }] });
  const sid = String(session._id);
  const quota = memoryQuotaStore();
  const deps: LiveDeps = { http: fakePlatformHttp(), cfg, quota, now: () => NOW };
  const bc = () => fakeBroadcasts();

  await check('only the host lists; candidates are the signed-in destinations', async () => {
    await assert.rejects(L.listingsFor(String(guest), sid, deps), /not found/);
    const v = await L.listingsFor(String(host), sid, deps);
    assert.deepEqual(v.candidates.map((c) => [c.platform, c.accountName]), [['youtube', 'Stub channel'], ['twitch', 'cuecast']]);
    assert.equal(v.quota.low, false);
  });

  await check('a listing makes an upcoming YouTube broadcast at the booking time', async () => {
    const l = await L.saveListing(String(host), sid, ytDest, { setupId: String(setup._id), title: 'Ep 7 <live>', description: 'We talk', privacy: 'unlisted' }, deps);
    assert.equal(l.state, 'scheduled');
    assert.equal(l.onPlatform, true);
    assert.equal(bc().length, 1);
    assert.equal(bc()[0].title, 'Ep 7 live');
    assert.equal(bc()[0].privacy, 'unlisted');
    assert.equal(bc()[0].scheduledStartTime, new Date(Date.UTC(2026, 11, 11, 18)).toISOString());
    assert.equal(quota.days.get(pacificDay(NOW)), 50);
  });

  await check('a thumbnail: JPEG or PNG only, sent to YouTube', async () => {
    await assert.rejects(L.saveThumbnail(String(host), sid, ytDest, Buffer.from('<svg/>'), deps), /JPEG or PNG/);
    const l = await L.saveThumbnail(String(host), sid, ytDest, JPEG, deps);
    assert.equal(l.hasThumbnail, true);
    assert.equal(bc()[0].thumbnail, true);
    assert.equal(quota.days.get(pacificDay(NOW)), 150);
  });

  await check('moving the booking moves the broadcast', async () => {
    session.startTime = '20:00';
    session.endTime = '21:00';
    await session.save();
    assert.equal(await L.moveListingsOf(session, deps), 1);
    assert.equal(bc()[0].scheduledStartTime, new Date(Date.UTC(2026, 11, 11, 20)).toISOString());
    assert.equal(bc().length, 1);
  });

  await check('Twitch: a schedule segment made, moved and refused without the scope', async () => {
    const s = stubHttp([{ status: 200, json: { data: { segments: [{ id: 'seg-1' }] } } }, { status: 200, json: { data: {} } }]);
    const l = await L.saveListing(String(host), sid, twDest, { setupId: String(setup._id), title: 'Ep 7' }, { ...deps, http: s.http });
    assert.equal(l.state, 'scheduled');
    const sent = JSON.parse(s.sent[0].body);
    assert.equal(sent.start_time, new Date(Date.UTC(2026, 11, 11, 20)).toISOString());
    assert.equal(sent.duration, '60');
    assert.match(s.sent[0].url, /schedule\/segment\?broadcaster_id=4411/);
    session.endTime = '22:00';
    await session.save();
    await L.moveListingsOf(session, { ...deps, http: async (url, init) => (url.includes('api.twitch.tv') ? s.http(url, init) : deps.http(url, init)) });
    assert.match(s.sent[1].url, /id=seg-1/);
    assert.equal(JSON.parse(s.sent[1].body).duration, '120');
    await SocialAccount.updateOne({ _id: tw._id }, { $set: { scopes: ['channel:read:stream_key', 'channel:manage:broadcast'] } });
    await ScheduledStream.updateOne({ destinationId: twDest }, { $unset: { remoteId: 1 } });
    const again = await L.saveListing(String(host), sid, twDest, { setupId: String(setup._id), title: 'Ep 7' }, deps);
    assert.equal(again.state, 'failed');
    assert.match(String(again.error), /Reconnect Twitch/);
  });

  await check('going live binds the listed broadcast, used once', async () => {
    const d = setup.destinations[0];
    const r = await prepareDestination({ setup, sessionId: sid, userId: String(host), rightsOf: String(host), meta: { title: 'Show', description: '' } }, d, deps);
    assert.ok(r.ok, JSON.stringify(r));
    assert.equal(bc().length, 1);
    assert.ok(bc()[0].boundTo);
    const row = await LiveBroadcast.findOne({ sessionId: sid });
    assert.equal(row?.broadcastId, bc()[0].id);
    assert.equal(row?.title, 'Ep 7 live');
    assert.equal((await ScheduledStream.findOne({ destinationId: ytDest }))?.state, 'used');
  });

  await check('cancelling a booking deletes its upcoming broadcast', async () => {
    const other = await Session.create({ userId: host, name: 'Next', date: day, startTime: '10:00', endTime: '11:00', timezone: 'UTC' });
    await L.saveListing(String(host), String(other._id), ytDest, { setupId: String(setup._id), title: 'Next one' }, deps);
    assert.equal(bc().length, 2);
    assert.equal(await L.cancelListingsOf(other._id, deps), 1);
    assert.equal(bc().find((b) => b.title === 'Next one')?.deleted, true);
    assert.equal((await ScheduledStream.findOne({ sessionId: other._id }))?.state, 'cancelled');
  });

  await check('quota: warns when low, refuses when gone', async () => {
    quota.days.set(pacificDay(NOW), 9000);
    assert.equal((await L.listingsFor(String(host), sid, deps)).quota.low, true);
    quota.days.set(pacificDay(NOW), 9990);
    const later = await Session.create({ userId: host, name: 'Later', date: day, startTime: '12:00', endTime: '13:00', timezone: 'UTC' });
    const l = await L.saveListing(String(host), String(later._id), ytDest, { setupId: String(setup._id), title: 'Later' }, deps);
    assert.equal(l.state, 'failed');
    assert.match(String(l.error), /daily limit/);
  });

  await check('a meeting or a past booking is refused', async () => {
    const past = await Session.create({ userId: host, name: 'Old', date: new Date(NOW - 86_400_000 * 2), startTime: '10:00', endTime: '11:00', timezone: 'UTC' });
    await assert.rejects(L.saveListing(String(host), String(past._id), ytDest, { setupId: String(setup._id), title: 'x' }, deps), /future/);
    const meeting = await Session.create({ userId: host, kind: 'meeting', name: 'Sync', date: day, startTime: '10:00', endTime: '11:00', timezone: 'UTC' });
    await assert.rejects(L.saveListing(String(host), String(meeting._id), ytDest, { setupId: String(setup._id), title: 'x' }, deps), /meeting/);
  });

  // Security review 2026-12-10: tokens are used only while the acting person (or, for booking
  // changes, the host) may still use the account, and the setup still names it.
  const team = await Workspace.create({ name: 'Team', ownerId: guest, members: [{ userId: host, role: 'editor', joinedAt: new Date() }] });
  const teamYt = await SocialAccount.create({ workspaceId: team._id, userId: guest, platform: 'youtube', externalId: 'UCteam', name: 'Team channel', ...tokens('stub-youtube-access-2', [`${YT}youtube.force-ssl`]) });
  const teamSetup = await Setup.create({ userId: host, workspaceId: team._id, name: 'Team kit', destinations: [{ platform: 'youtube', rtmpUrl: '', keyCipher: '', keyLast4: '', accountId: teamYt._id, live: { privacy: 'public' } }] });
  const teamDest = String((teamSetup.destinations[0] as unknown as { _id: unknown })._id);
  quota.days.set(pacificDay(NOW), 0);
  const listedOn = async (name: string, startTime: string) => {
    const s = await Session.create({ userId: host, name, date: day, startTime, endTime: '23:00', timezone: 'UTC' });
    const l = await L.saveListing(String(host), String(s._id), teamDest, { setupId: String(teamSetup._id), title: name }, deps);
    assert.equal(l.state, 'scheduled');
    return { s, b: () => bc().find((x) => x.title === name) };
  };
  const demote = (role: 'viewer' | 'editor') => Workspace.updateOne({ _id: team._id, 'members.userId': host }, { $set: { 'members.$.role': role } });

  await check('removed rights: remove and thumbnail use no token', async () => {
    const { s, b } = await listedOn('Rights A', '14:00');
    await demote('viewer');
    const r = await L.removeListing(String(host), String(s._id), teamDest, deps);
    assert.equal(b()?.deleted, false);
    assert.match(String(r.error), /no longer one you can use/);
    await demote('editor');
    const { s: s2, b: b2 } = await listedOn('Rights B', '15:00');
    await demote('viewer');
    const t = await L.saveThumbnail(String(host), String(s2._id), teamDest, JPEG, deps);
    assert.equal(b2()?.thumbnail, false);
    assert.match(String(t.error), /no longer one you can use/);
    await demote('editor');
  });

  await check('booking moves and cancels act with the host rights', async () => {
    const { s, b } = await listedOn('Rights C', '16:00');
    const before = b()?.scheduledStartTime;
    await demote('viewer');
    s.startTime = '17:00';
    await s.save();
    await L.moveListingsOf(s, deps);
    assert.equal(b()?.scheduledStartTime, before);
    assert.match(String((await ScheduledStream.findOne({ sessionId: s._id }))?.error), /no longer one you can use/);
    await L.cancelListingsOf(s._id, deps);
    assert.equal(b()?.deleted, false);
    await demote('editor');
  });

  await check('a setup that no longer names the account: no token used', async () => {
    const { s, b } = await listedOn('Rights D', '18:00');
    await Setup.updateOne({ _id: teamSetup._id }, { $set: { 'destinations.0.accountId': new mongoose.Types.ObjectId() } });
    s.startTime = '19:00';
    await s.save();
    await L.moveListingsOf(s, deps);
    assert.equal(b()?.scheduledStartTime, new Date(Date.UTC(2026, 11, 11, 18)).toISOString());
    await L.cancelListingsOf(s._id, deps);
    assert.equal(b()?.deleted, false);
  });

  done();
}

main().then(closeCheckDb, async (e: unknown) => { process.stdout.write(`FAIL ${(e as Error).stack}\n`); await closeCheckDb(); process.exit(1); });
