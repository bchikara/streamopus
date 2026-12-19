/**
 * Instagram and Facebook audience details, and followed Instagram and X
 * accounts, against a real Mongo and the in-process fake platforms
 * (social-demographics-competitors, second half).
 *
 *   run:   npx tsx src/services/social/__checks__/audience-meta-competitors-db.check.ts
 *   needs: a local mongod (CHECK_MONGO_URI or :27017); its own database, dropped at the end.
 *
 * Asserts, pure: Instagram and X names are read from @name, name or a link on
 * the platform's own host only; Instagram demographics, online hours (moved
 * to UTC, shares of the busiest hour) and X public_metrics parse.
 * Audience: an Instagram account with results allowed gets age (Cue's age
 * keys), gender, top countries and cities and active hours; a Facebook Page
 * gets countries and cities with the line that Facebook no longer gives age,
 * gender or hours; under 100 followers nothing is asked and the card says
 * "too-small" with the count; without results allowed it asks for them.
 * Competitors: TikTok, Facebook and LinkedIn are refused as not available
 * with the reason; bad input never reaches a platform; without a connected
 * Instagram/X account it says what to connect; an Instagram Business account
 * and an X account are added with their first numbers; personal/unknown
 * names, duplicates and the workspace's own account are refused; the daily
 * read stores own and followed accounts and grows a trend; the 10 per
 * platform cap is per platform.
 */
import { checkDbUri, closeCheckDb, openCheckDb } from '../../../utils/__checks__/checkDb';

process.env.MONGODB_URI = checkDbUri('audience-meta');

let failed = 0;
const t = (name: string, ok: boolean, extra = ''): void => { if (!ok) failed++; process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra ? `  ${extra}` : ''}\n`); };
const DAY = 86_400_000;

async function pure(): Promise<void> {
  const { parseInstagramRef, parseXRef } = await import('../../../utils/competitorRules');
  t('IG: @name, name and link', parseInstagramRef('@nasa') === 'nasa' && parseInstagramRef('nat.geo') === 'nat.geo' && parseInstagramRef('https://www.instagram.com/nasa/') === 'nasa');
  t('IG: other hosts, posts and junk refused', parseInstagramRef('https://evil.example/nasa') === null && parseInstagramRef('instagram.com/p/abc') === null && parseInstagramRef('na sa') === null && parseInstagramRef(42) === null);
  t('X: @name, name, x.com and twitter.com links', parseXRef('@jack') === 'jack' && parseXRef('x.com/jack') === 'jack' && parseXRef('https://twitter.com/jack/status/1') === 'jack');
  t('X: dots, other hosts and reserved paths refused', parseXRef('jack.b') === null && parseXRef('https://x.com.evil.example/jack') === null && parseXRef('x.com/home') === null);
  const { breakdownCounts, hoursOf } = await import('../audience/metaAudience');
  const counts = breakdownCounts({ data: [{ total_value: { breakdowns: [{ results: [{ dimension_values: ['F'], value: 3 }, { dimension_values: ['M'], value: 1 }] }] } }] });
  t('demographics counts parse', counts.get('F') === 3 && counts.get('M') === 1);
  const hours = hoursOf({ data: [{ values: [{ value: { 0: 10, 12: 40 } }, { value: { 0: 20, 12: 60 } }] }] }, 7);
  t('online hours moved to UTC and scaled to the busiest', hours.length === 2 && hours.find((h) => h.key === '19')?.share === 1 && hours.find((h) => h.key === '7')?.share === 0.3, JSON.stringify(hours));
  const { parseXUser } = await import('../competitors/otherPlatforms');
  const x = parseXUser({ id: '5', username: 'a', name: 'A', public_metrics: { followers_count: 9, tweet_count: 4 } });
  t('X user: older tweet_count still read', x?.id === 'x:5' && x.posts === 4 && x.followers === 9);
}

async function setup() {
  const mongoose = (await import('mongoose')).default;
  const User = (await import('../../../models/User')).default;
  const { Workspace } = await import('../../../models/Workspace');
  const { SocialAccount } = await import('../../../models/SocialAccount');
  const { sealTokens } = await import('../tokens');
  const { STUB_META, STUB_X } = await import('../stub/fakePlatforms');
  const { META_SCOPES, META_ANALYTICS_SCOPES } = await import('../metaOAuth');
  const { X_SCOPES } = await import('../oauthLx');
  const id = () => new mongoose.Types.ObjectId();
  const [me, other] = [id(), id()];
  const ws = await Workspace.create({ name: 'Team', ownerId: me, members: [{ userId: me, role: 'owner' }] });
  const ws2 = await Workspace.create({ name: 'Other', ownerId: other, members: [{ userId: other, role: 'owner' }] });
  await User.collection.insertMany([
    { _id: me, email: `am-me-${process.pid}@example.test`, name: 'Me', currentWorkspaceId: ws._id },
    { _id: other, email: `am-o-${process.pid}@example.test`, name: 'O', currentWorkspaceId: ws2._id },
  ]);
  const tokens = (access: string, scopes: string[]) => sealTokens({ accessToken: access, refreshToken: '', expiresAt: new Date(Date.now() + 30 * DAY), scopes });
  const acc = (workspaceId: unknown, userId: unknown, platform: string, externalId: string, scopes: string[]) => SocialAccount.create({ workspaceId, userId, platform, externalId, name: `My ${platform}`, ...tokens(`stub-${platform}-access-1`, scopes) });
  const ig = await acc(ws._id, me, 'instagram', STUB_META.igId, [...META_SCOPES.instagram, ...META_ANALYTICS_SCOPES.instagram]);
  const fb = await acc(ws._id, me, 'facebook', STUB_META.pageId, [...META_SCOPES.facebook, ...META_ANALYTICS_SCOPES.facebook]);
  const x = await acc(ws._id, me, 'x', STUB_X.id, X_SCOPES);
  const ig2 = await acc(ws2._id, other, 'instagram', STUB_META.igId, META_SCOPES.instagram);
  type Oid = InstanceType<typeof mongoose.Types.ObjectId>;
  const oid = (d: { _id: unknown }) => ({ _id: d._id as Oid });
  return { me: String(me), other: String(other), ws: oid(ws), ws2: oid(ws2), ig: oid(ig), fb: oid(fb), x: oid(x), ig2: oid(ig2) };
}

type Ctx = Awaited<ReturnType<typeof setup>>;
type Http = import('../types').Http;

async function audiencePart(c: Ctx, http: Http): Promise<void> {
  const { audiencePass, audienceView } = await import('../audience/audience');
  const { AudienceSnapshot } = await import('../../../models/AudienceSnapshot');
  const { setStubMetaFollowers } = await import('../stub/fakePlatforms');
  const read = await audiencePass(http, Date.now());
  t('Instagram and Facebook read (the other workspace has no results permission)', read === 2, String(read));
  const view = await audienceView(c.me);
  const ig = view.find((a) => a.platform === 'instagram');
  const s = ig?.snapshot;
  t('Instagram: ready with age, gender, countries, cities, hours', ig?.state === 'ready' && (s?.age.length ?? 0) === 7 && s?.age.some((a) => a.key === 'age25-34') === true && s?.gender[0]?.key === 'female' && s?.country[0]?.key === 'US' && s?.city[0]?.key === 'London, England' && (s?.hours.length ?? 0) === 24, JSON.stringify(ig));
  t('Instagram: followers kept, busiest hour = 1', s?.followers === 1520 && Math.max(...(s?.hours ?? []).map((h) => h.share)) === 1);
  const fb = view.find((a) => a.platform === 'facebook');
  t('Facebook: countries and cities only, with the reason', fb?.state === 'ready' && fb.snapshot?.country[0]?.key === 'US' && fb.snapshot?.city.length === 2 && fb.snapshot?.age.length === 0 && /no longer shares their age, gender or active hours/.test(fb.note), JSON.stringify(fb));
  t('X: not available, in words', view.find((a) => a.platform === 'x')?.state === 'not-available');
  t('other workspace: asks for results permission', (await audienceView(c.other)).find((a) => a.platform === 'instagram')?.state === 'needs-permission');
  setStubMetaFollowers(64);
  await AudienceSnapshot.deleteMany({ accountId: c.ig._id });
  const asked: string[] = [];
  const counting: Http = (url, init) => { asked.push(String(url)); return http(url, init); };
  await audiencePass(counting, Date.now());
  const small = (await audienceView(c.me)).find((a) => a.platform === 'instagram');
  t('under 100 followers: too-small with the count, no shares stored', small?.state === 'too-small' && /100 followers or more/.test(small.message) && /has 64/.test(small.message) && small.snapshot === null, JSON.stringify(small));
  const row = await AudienceSnapshot.findOne({ accountId: c.ig._id }).lean<{ age: unknown[]; hours: unknown[] }>();
  t('under 100: no demographics asked, nothing kept', (row?.age.length ?? 1) === 0 && (row?.hours.length ?? 1) === 0 && !asked.some((u) => u.includes('/insights')), asked.join(' '));
  setStubMetaFollowers(1520);
}

async function addPart(c: Ctx, deps: import('../competitors/access').CompetitorDeps): Promise<void> {
  const { addCompetitor } = await import('../competitors/competitors');
  const code = (p: Promise<unknown>) => p.then(() => 'ok', (e: { code?: string; status?: number; message?: string }) => e.code || String(e.status));
  const msg = (p: Promise<unknown>) => p.then(() => '', (e: { message?: string }) => e.message ?? '');
  t('TikTok: not available, no scraping', /Not available on TikTok.*does not scrape/.test(await msg(addCompetitor(c.me, '@someone', deps, 'tiktok'))));
  t('Facebook and LinkedIn: not available', (await code(addCompetitor(c.me, 'x', deps, 'facebook'))) === 'not-available' && (await code(addCompetitor(c.me, 'x', deps, 'linkedin'))) === 'not-available');
  t('Instagram: bad input refused before Meta', (await code(addCompetitor(c.me, 'https://evil.example/nasa', deps, 'instagram'))) === 'bad-channel');
  t('Instagram: no connected account with results says so', (await code(addCompetitor(c.other, '@rivalshow', deps, 'instagram'))) === 'needs-instagram');
  const ig = await addCompetitor(c.me, 'https://www.instagram.com/rivalshow/', deps, 'instagram');
  t('Instagram: added with its first numbers', ig.platform === 'instagram' && ig.channelId.startsWith('ig:') && ig.handle === '@rivalshow' && typeof ig.latest?.subscribers === 'number' && typeof ig.latest?.avgEngagement === 'number', JSON.stringify(ig));
  t('Instagram: duplicate refused', (await code(addCompetitor(c.me, '@RivalShow', deps, 'instagram'))) === 'duplicate');
  t('Instagram: personal or unknown account refused in words', /Business or Creator/.test(await msg(addCompetitor(c.me, 'missingperson', deps, 'instagram'))));
  t('Instagram: own account refused', (await code(addCompetitor(c.me, 'stubinstagram', deps, 'instagram'))) === 'own');
  const x = await addCompetitor(c.me, '@rivalx', deps, 'x');
  t('X: added with followers and posts', x.platform === 'x' && x.channelId.startsWith('x:') && typeof x.latest?.subscribers === 'number' && (x.latest?.videos ?? 0) > 0, JSON.stringify(x));
  t('X: own account refused', (await code(addCompetitor(c.me, '@stubx', deps, 'x'))) === 'own');
  t('X: unknown refused', (await code(addCompetitor(c.me, '@missingx', deps, 'x'))) === 'not-found');
  for (let i = 0; i < 9; i++) await addCompetitor(c.me, `@rivalx${i}`, deps, 'x');
  t('X: the 11th refused', (await code(addCompetitor(c.me, '@rivalxz', deps, 'x'))) === 'limit');
  const yt = await code(addCompetitor(c.me, 'UCaaaaaaaaaaaaaaaaaaaaaa', deps));
  t('the cap is per platform: YouTube is not refused for X’s 10', yt !== 'limit', yt);
}

async function dailyPart(c: Ctx, deps: import('../competitors/access').CompetitorDeps): Promise<void> {
  const { readWorkspace } = await import('../competitors/daily');
  const { listCompetitors } = await import('../competitors/competitors');
  const now = Date.now();
  for (let d = 3; d >= 0; d--) await readWorkspace(c.ws._id, { ...deps, now: now - d * DAY });
  const view = await listCompetitors(c.me, { ...deps, now });
  const ownIg = view.channels.find((r) => r.own && r.platform === 'instagram');
  const ownX = view.channels.find((r) => r.own && r.platform === 'x');
  t('own Instagram and X listed with their numbers', (ownIg?.series.length ?? 0) === 4 && (ownX?.series.length ?? 0) === 4, `${ownIg?.series.length} ${ownX?.series.length}`);
  const rival = view.channels.find((r) => r.handle === '@rivalshow');
  t('followed Instagram account: 4 days and a rising trend', (rival?.series.length ?? 0) === 4 && (rival?.change7.subscribers ?? 0) > 0 && !rival?.error, JSON.stringify(rival?.change7));
  const rx = view.channels.find((r) => r.handle === '@rivalx');
  t('followed X account: rising followers', (rx?.change7.subscribers ?? 0) > 0);
  t('platforms say what each allows', view.platforms.tiktok.available === false && view.platforms.instagram.ready && view.platforms.x.ready && view.platforms.youtube.available);
  const theirs = await listCompetitors(c.other, { ...deps, now });
  t('another workspace sees none of ours; its Instagram is not ready without results', theirs.channels.every((r) => r.own) && theirs.platforms.instagram.ready === false);
}

async function main(): Promise<void> {
  await pure();
  await openCheckDb('audience-meta');
  const c = await setup();
  const { fakePlatformHttp } = await import('../stub/fakePlatforms');
  const { competitorBudget } = await import('../competitors/access');
  const { memoryQuotaStore } = await import('../quota');
  const http = fakePlatformHttp();
  await audiencePart(c, http);
  const deps = { http, budget: competitorBudget(memoryQuotaStore(), memoryQuotaStore()), now: Date.now(), apiKey: 'stub-key' };
  await addPart(c, deps);
  await dailyPart(c, deps);
}

main()
  .catch((e: Error) => { failed++; process.stdout.write(`FAIL crashed  ${e.stack ?? e.message}\n`); })
  .finally(async () => {
    await closeCheckDb();
    process.stdout.write(failed ? `\n${failed} FAILED\n` : '\nall passed\n');
    process.exit(failed ? 1 : 0);
  });
