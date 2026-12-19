/**
 * Comment mood, audience details and followed channels against a real Mongo
 * and the in-process fake YouTube (ana-seo-sentiment, social-demographics-competitors).
 *
 *   run:   npx tsx src/services/social/__checks__/audience-competitors-db.check.ts
 *   needs: a local mongod (CHECK_MONGO_URI or :27017); its own database, dropped at the end.
 *
 * Asserts: the mood summary counts per show and per post, leaves spam out,
 * reads older comments with the rules, lists open questions, refuses other
 * workspaces' posts and viewers; "Read with AI" with a fake model stores its
 * readings (abuse stays negative) and is refused without a key. Audience: a
 * YouTube account with results allowed gets a day's shares from the fake
 * Analytics API, without the permission it says so, TikTok says not
 * available, disconnect deletes the rows. Competitors: bad input never
 * reaches YouTube, an id and a handle are added (1 unit each), duplicates,
 * own channel and the 11th are refused, viewers cannot add; the daily read
 * stores own and followed channels and grows a trend; a day short of budget
 * waits; removing and workspace removal delete the rows.
 */
import { checkDbUri, closeCheckDb, openCheckDb } from '../../../utils/__checks__/checkDb';

process.env.MONGODB_URI = checkDbUri('audience-competitors');

let failed = 0;
const t = (name: string, ok: boolean, extra = ''): void => { if (!ok) failed++; process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra ? `  ${extra}` : ''}\n`); };
const DAY = 86_400_000;
const YT = 'https://www.googleapis.com/auth/';

async function setup() {
  const mongoose = (await import('mongoose')).default;
  const User = (await import('../../../models/User')).default;
  const { Workspace } = await import('../../../models/Workspace');
  const { SocialAccount } = await import('../../../models/SocialAccount');
  const { sealTokens } = await import('../tokens');
  const id = () => new mongoose.Types.ObjectId();
  const [me, viewer, other] = [id(), id(), id()];
  const ws = await Workspace.create({ name: 'Team', ownerId: me, members: [{ userId: me, role: 'owner' }, { userId: viewer, role: 'viewer' }] });
  const ws2 = await Workspace.create({ name: 'Other', ownerId: other, members: [{ userId: other, role: 'owner' }] });
  await User.collection.insertMany([
    { _id: me, email: `ac-me-${process.pid}@example.test`, name: 'Me', currentWorkspaceId: ws._id },
    { _id: viewer, email: `ac-v-${process.pid}@example.test`, name: 'V', currentWorkspaceId: ws._id },
    { _id: other, email: `ac-o-${process.pid}@example.test`, name: 'O', currentWorkspaceId: ws2._id },
  ]);
  const tokens = (access: string, scopes: string[]) => sealTokens({ accessToken: access, refreshToken: 'stub-youtube-refresh-1', expiresAt: new Date(Date.now() + 3600_000), scopes });
  const yt = await SocialAccount.create({ workspaceId: ws._id, userId: me, platform: 'youtube', externalId: 'UCstubYouTubeChannel00001', name: 'Stub channel', ...tokens('stub-youtube-access-1', [`${YT}youtube.upload`, `${YT}youtube.readonly`, `${YT}yt-analytics.readonly`]) });
  const yt2 = await SocialAccount.create({ workspaceId: ws2._id, userId: other, platform: 'youtube', externalId: 'UCotherChannel0000000000', name: 'Other channel', ...tokens('stub-youtube-access-2', [`${YT}youtube.upload`]) });
  const tt = await SocialAccount.create({ workspaceId: ws._id, userId: me, platform: 'tiktok', externalId: 'tt1', name: 'tt', ...tokens('stub-tiktok-access-1', ['video.list']) });
  type Oid = InstanceType<typeof mongoose.Types.ObjectId>;
  const oid = (d: { _id: unknown }) => ({ _id: d._id as Oid });
  return { mongoose, me: String(me), viewer: String(viewer), other: String(other), ws: oid(ws), ws2: oid(ws2), yt: oid(yt), yt2: oid(yt2), tt: oid(tt) };
}

type Ctx = Awaited<ReturnType<typeof setup>>;

async function sentimentPart(c: Ctx): Promise<void> {
  const { EngageComment } = await import('../../../models/EngageComment');
  const { SocialPost } = await import('../../../models/SocialPost');
  const { Project } = await import('../../../models/Project');
  const { sentimentSummary, readWithAi } = await import('../../engage/sentiment');
  const show = await Project.create({ userId: c.me, name: 'Mood show' });
  const post = (title: string) => SocialPost.create({ workspaceId: c.ws._id, userId: c.me, accountId: c.yt._id, platform: 'youtube', accountName: 'Stub', projectId: show._id, status: 'published', source: { kind: 'clip', id: new c.mongoose.Types.ObjectId(), name: title }, youtube: { title } });
  const [p1, p2] = [await post('Post one'), await post('Post two')];
  let n = 0;
  const comment = (postId: unknown, text: string, category: string, extra: Record<string, unknown> = {}) => EngageComment.create({
    workspaceId: c.ws._id, accountId: c.yt._id, platform: 'youtube', externalId: `c${++n}`, threadId: `c${n}`, remoteVideoId: 'v', postId, author: { handle: `fan${n}`, platformId: 'x' },
    text, writtenAt: new Date(Date.now() - n * 60_000), category, status: 'new', purgeAt: new Date(Date.now() + 30 * DAY), ...extra,
  });
  await comment(p1._id, 'Loved it, thank you!', 'praise', { sentiment: 'positive', sentimentBy: 'rules' });
  await comment(p1._id, 'What camera is that?', 'question');
  await comment(p1._id, 'free subs here', 'spam');
  await comment(p2._id, 'This was boring', 'negative');
  await comment(p2._id, 'you idiot, amazing', 'abuse');
  const all = await sentimentSummary(c.me, { kind: 'all' });
  t('mood over the workspace leaves spam out', all.counts.total === 4 && all.counts.positive === 1 && all.counts.question === 1 && all.counts.negative === 2, JSON.stringify(all.counts));
  t('grouped per show', all.groups.length === 1 && all.groups[0].title === 'Mood show');
  t('open questions listed', all.questions.length === 1 && all.questions[0].text === 'What camera is that?' && all.questions[0].post?.title === 'Post one');
  t('older comments read and saved by the rules', (await EngageComment.countDocuments({ sentiment: { $exists: true } })) === 4, String(await EngageComment.countDocuments({ sentiment: { $exists: true } })));
  const perShow = await sentimentSummary(c.me, { kind: 'show', id: String(show._id) });
  t('per show: grouped per post', perShow.groups.length === 2 && perShow.title === 'Mood show');
  const perPost = await sentimentSummary(c.me, { kind: 'post', id: String(p2._id) });
  t('per post', perPost.counts.negative === 2 && perPost.counts.total === 2);
  const refused = await sentimentSummary(c.other, { kind: 'post', id: String(p1._id) }).then(() => 0, (e: { status?: number }) => e.status ?? 0);
  t("another workspace's post is not found", refused === 404, String(refused));
  const viewerRefused = await sentimentSummary(c.viewer, { kind: 'all' }).then(() => 0, (e: { status?: number }) => e.status ?? 0);
  t('viewers do not see comment mood', viewerRefused === 403);
  const llm = {
    available: true,
    generateJson: async <T>() => ({ value: { items: [{ n: 1, sentiment: 'positive' }, { n: 2, sentiment: 'positive' }, { n: 3, sentiment: 'question' }, { n: 9, sentiment: 'negative' }] } as T, model: 'm', inputTokens: 1, outputTokens: 1 }),
  };
  const r = await readWithAi(llm, c.me, { kind: 'post', id: String(p2._id) });
  const abuse = await EngageComment.findOne({ category: 'abuse' }).lean<{ sentiment: string; sentimentBy: string }>();
  t('AI read stored, unknown numbers dropped, abuse stays negative', r.read === 2 && abuse?.sentiment === 'negative' && abuse?.sentimentBy === 'ai', JSON.stringify(r));
  const off = await readWithAi({ available: false, generateJson: async () => { const { LlmError } = await import('../../llm'); throw new LlmError('unavailable', 'off'); } }, c.me, { kind: 'all' }).then(() => '', (e: { code?: string }) => e.code ?? '');
  t('no key: refused as unavailable', off === 'unavailable');
}

async function audiencePart(c: Ctx, http: import('../types').Http): Promise<void> {
  const { AudienceSnapshot } = await import('../../../models/AudienceSnapshot');
  const { audiencePass, audienceView } = await import('../audience/audience');
  const before = await audienceView(c.me);
  t('before the first read: waiting', before.find((a) => a.platform === 'youtube')?.state === 'waiting');
  t('TikTok: not available, in words', before.find((a) => a.platform === 'tiktok')?.state === 'not-available' && /not available from TikTok/.test(before.find((a) => a.platform === 'tiktok')?.message ?? ''));
  const read = await audiencePass(http, Date.now());
  t('one account read (the other has no results permission)', read === 1, String(read));
  const view = (await audienceView(c.me)).find((a) => a.platform === 'youtube');
  const s = view?.snapshot;
  t('shares stored and shown', view?.state === 'ready' && (s?.age.length ?? 0) === 6 && s?.gender[0]?.key === 'male' && s?.country[0]?.key === 'US' && s?.device[0]?.key === 'MOBILE', JSON.stringify(view));
  t('age shares add to 1', Math.abs((s?.age ?? []).reduce((x, a) => x + a.share, 0) - 1) < 0.01);
  t('read once a day', (await audiencePass(http, Date.now())) === 0);
  const theirs = (await audienceView(c.other)).find((a) => a.platform === 'youtube');
  t('without results permission: asks for it', theirs?.state === 'needs-permission');
  const { deleteAudienceOf } = await import('../audience/audience');
  await deleteAudienceOf({ accountId: c.yt2._id });
  t('rows stay with their own account', (await AudienceSnapshot.countDocuments({ accountId: c.yt._id })) === 1);
}

async function competitorsAdd(c: Ctx, deps: import('../competitors/access').CompetitorDeps): Promise<void> {
  const { addCompetitor } = await import('../competitors/competitors');
  const code = (p: Promise<unknown>) => p.then(() => 'ok', (e: { code?: string; status?: number }) => e.code || String(e.status));
  t('bad input refused before YouTube', (await code(addCompetitor(c.me, 'https://evil.example/channel/UCaaaaaaaaaaaaaaaaaaaaaa', deps))) === 'bad-channel');
  t('viewers cannot add', (await code(addCompetitor(c.viewer, 'UCaaaaaaaaaaaaaaaaaaaaaa', deps))) === '403');
  const a = await addCompetitor(c.me, 'UCaaaaaaaaaaaaaaaaaaaaaa', deps);
  t('added by id with its first numbers', a.channelId === 'UCaaaaaaaaaaaaaaaaaaaaaa' && typeof a.latest?.subscribers === 'number');
  const h = await addCompetitor(c.me, 'https://www.youtube.com/@rivalshow', deps);
  t('added by handle link', h.channelId.startsWith('UCrivalshow'));
  t('duplicate refused', (await code(addCompetitor(c.me, 'UCaaaaaaaaaaaaaaaaaaaaaa', deps))) === 'duplicate');
  t('unknown channel: not found', (await code(addCompetitor(c.me, 'UCMissingaaaaaaaaaaaaaaa', deps))) === 'not-found');
  for (let i = 0; i < 8; i++) await addCompetitor(c.me, `UCbbbbbbbbbbbbbbbbbbbbb${i}`, deps);
  t('the 11th refused', (await code(addCompetitor(c.me, 'UCcccccccccccccccccccccc', deps))) === 'limit');
  const used = (await deps.budget.view(deps.now)).used;
  t('one unit per add try that reached YouTube', used === 11, String(used));
}

async function competitorsDaily(c: Ctx, deps: import('../competitors/access').CompetitorDeps): Promise<void> {
  const { ChannelStat, Competitor } = await import('../../../models/Competitor');
  const { readWorkspace } = await import('../competitors/daily');
  const { listCompetitors, removeCompetitor, deleteCompetitorsOf } = await import('../competitors/competitors');
  const { memoryQuotaStore } = await import('../quota');
  const now = Date.now();
  for (let d = 3; d >= 0; d--) await readWorkspace(c.ws._id, { ...deps, now: now - d * DAY });
  const view = await listCompetitors(c.me, { ...deps, now });
  const own = view.channels.find((x) => x.own);
  const a = view.channels.find((x) => x.channelId === 'UCaaaaaaaaaaaaaaaaaaaaaa');
  t('own channel listed first with its numbers', view.channels[0].own && (own?.series.length ?? 0) === 4);
  t('a followed channel has 4 days and a rising trend', (a?.series.length ?? 0) === 4 && (a?.change7.subscribers ?? 0) > 0 && typeof a?.latest?.avgViews === 'number', JSON.stringify(a?.change7));
  t('next read planned for tomorrow', (await Competitor.countDocuments({ workspaceId: c.ws._id, nextReadAt: { $gt: new Date(now) } })) === 10);
  const sharedFull = memoryQuotaStore();
  await sharedFull.add((await import('../quota')).pacificDay(now), 9000);
  const waiting = await readWorkspace(c.ws._id, { ...deps, budget: (await import('../competitors/access')).competitorBudget(sharedFull, memoryQuotaStore()) });
  t('short of budget: waits for the reset, nothing read', waiting.waiting === true && waiting.units === 0);
  const viewerView = await listCompetitors(c.viewer, { ...deps, now });
  t('viewers read but cannot edit', viewerView.canEdit === false && viewerView.channels.length === 11);
  await removeCompetitor(c.me, String(a?.id));
  t('remove deletes its numbers', (await ChannelStat.countDocuments({ workspaceId: c.ws._id, channelId: 'UCaaaaaaaaaaaaaaaaaaaaaa' })) === 0);
  const otherRemove = await removeCompetitor(c.other, String(view.channels[2].id)).then(() => 0, (e: { status?: number }) => e.status ?? 0);
  t("another workspace cannot remove ours", otherRemove === 404);
  await deleteCompetitorsOf({ workspaceIds: [c.ws._id] });
  t('workspace removal deletes channels and numbers', (await Competitor.countDocuments({ workspaceId: c.ws._id })) === 0 && (await ChannelStat.countDocuments({ workspaceId: c.ws._id })) === 0);
}

async function main(): Promise<void> {
  await openCheckDb('audience-competitors');
  const c = await setup();
  const { fakePlatformHttp } = await import('../stub/fakePlatforms');
  const { competitorBudget } = await import('../competitors/access');
  const { memoryQuotaStore } = await import('../quota');
  const http = fakePlatformHttp();
  await sentimentPart(c);
  await audiencePart(c, http);
  const deps = { http, budget: competitorBudget(memoryQuotaStore(), memoryQuotaStore()), now: Date.now(), apiKey: '' };
  await competitorsAdd(c, deps);
  await competitorsDaily(c, deps);
}

main()
  .catch((e: Error) => { failed++; process.stdout.write(`FAIL crashed  ${e.stack ?? e.message}\n`); })
  .finally(async () => {
    await closeCheckDb();
    process.stdout.write(failed ? `\n${failed} FAILED\n` : '\nall passed\n');
    process.exit(failed ? 1 : 0);
  });
