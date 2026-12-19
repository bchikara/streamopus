import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { io, type Socket } from 'socket.io-client';
import { test, expect, type Page } from './support/test';
import { API_URL, E2E, E2E_PRODUCER, SIGNED_OUT, ensureProducerAccount, mongo, signIn } from './support/helpers';

/**
 * AI trust (ux-ai-trust) and the small gaps after the recent merges, in the real app:
 *  - a new YouTube account's Publisher drafts a post and posts nothing until it is approved;
 *  - Settings > AI activity shows the draft; after approval, Unschedule there cancels the post;
 *  - a voice clone of someone else's track, or without the ticked statement, is refused; someone
 *    else's voice waits for their spoken consent, the link goes only to them, the maker cannot use
 *    it, and the owner signed in records the sentence;
 *  - a trashed recording's scheduled post is held (shown on Publish) and released on restore;
 *  - a producer ending the show while the host is away puts the recap in the host's inbox and on Today;
 *  - the series' settings reset the series guest link.
 * Needs: the API with SOCIAL_STUB=true and HOST_GRACE_SECONDS=10, storage (MinIO) with R2_* in this
 * process's env too. Every row it makes is removed.
 */

type Json = Record<string, unknown>;
const S3 = path.join(__dirname, 'support/s3-object.cjs');
const TAG = `ai-trust-${Date.now()}`;
const user = () => `db.users.findOne({email:"${E2E.email}"})._id`;

async function call(page: Page, method: string, url: string, body?: unknown): Promise<{ status: number; body: Json }> {
  return page.evaluate(async ({ api, method, url, body }) => {
    const r = await fetch(`${api}${url}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => ({})) as Record<string, unknown> };
  }, { api: API_URL, method, url, body });
}

/** A show with one take, two voices (the host's own track and a guest's) and one ready clip with its file. */
function seedTake(): { show: string; take: string; own: string; guest: string; clip: string; stranger: string } {
  const key = `uploads/e2e-ai/${TAG}.mp4`;
  execFileSync('node', [S3, 'put', key, '200000']);
  const out = mongo(`
    const u=${user()}; const now=new Date(); const ws=db.users.findOne({_id:u}).currentWorkspaceId;
    const show=db.projects.insertOne({userId:u,...(ws?{workspaceId:ws}:{}),name:"${TAG} show",recordings:[],edits:[],exports:[],createdAt:now,updatedAt:now}).insertedId;
    const take=db.recordings.insertOne({projectId:show,name:"${TAG} take",duration:120,status:"ready",tracks:[],participants:[],trackIds:[],deletedAt:null,createdAt:now,updatedAt:now}).insertedId;
    db.projects.updateOne({_id:show},{$set:{recordings:[take]}});
    const own=db.tracks.insertOne({recordingId:take,participantId:u,type:"audio",sourceType:"microphone",sourceName:"Mic",status:"ready",s3Key:"uploads/e2e-ai/own.wav",size:4096,createdAt:now,updatedAt:now}).insertedId;
    const p=db.users.findOne({email:"${E2E_PRODUCER.email}"})._id;
    const guest=db.tracks.insertOne({recordingId:take,participantId:p,type:"audio",sourceType:"microphone",sourceName:"Guest mic",status:"ready",s3Key:"uploads/e2e-ai/guest.wav",size:4096,createdAt:now,updatedAt:now}).insertedId;
    const stranger=db.tracks.insertOne({recordingId:take,participantId:new ObjectId(),type:"audio",sourceType:"microphone",sourceName:"Stranger mic",status:"ready",s3Key:"uploads/e2e-ai/stranger.wav",size:4096,createdAt:now,updatedAt:now}).insertedId;
    const clip=db.clips.insertOne({recordingId:take,projectId:show,userId:u,startSec:5,endSec:35,transcript:"A great moment about consistency.",title:"${TAG} clip",score:92,signals:{paceRatio:1,energyRatio:1,laughter:0,questions:0,overlap:0,keywords:0},hostMarked:false,reasons:["a strong hook"],status:"ready",s3Key:"${key}",size:200000,aspectRatio:"9:16",detectorVersion:"e2e",createdAt:now,updatedAt:now}).insertedId;
    print([show,take,own,guest,clip,stranger].map(String).join(" "));`);
  const [show, take, own, guest, clip, stranger] = out.split(' ');
  return { show, take, own, guest, clip, stranger };
}

function dropAll(show: string): void {
  mongo(`const s=ObjectId("${show}"); const r=db.recordings.find({projectId:s}).toArray().map(x=>x._id);
    db.socialposts.deleteMany({projectId:s}); db.publisherdrafts.deleteMany({projectId:s}); db.voiceclones.deleteMany({"source.projectId":s});
    db.clips.deleteMany({projectId:s}); db.tracks.deleteMany({recordingId:{$in:r}}); db.recordings.deleteMany({projectId:s}); db.projects.deleteOne({_id:s});`);
}

async function connectYoutube(page: Page): Promise<string> {
  const c = await call(page, 'POST', '/api/social/accounts/youtube/connect', {});
  expect(c.status).toBe(200);
  await page.goto(String(c.body.url));
  await page.waitForURL(/\/dashboard\/settings/);
  const accs = (await call(page, 'GET', '/api/social/accounts')).body.accounts as Array<{ id: string; platform: string; status: string }>;
  return accs.find((a) => a.platform === 'youtube')?.id ?? '';
}

let ids: ReturnType<typeof seedTake>;
test.beforeAll(() => { ensureProducerAccount(); ids = seedTake(); });
test.afterAll(() => { if (ids) dropAll(ids.show); mongo(`db.notifications.deleteMany({kind:{$in:["show_recap","voice_consent"]}}); db.sessions.deleteMany({name:"${TAG} show date"})`); });

test.beforeEach(async ({ page }) => {
  await signIn(page);
  const f = await call(page, 'POST', '/api/social/stub/fault', { reset: true });
  test.skip(f.status === 404, 'this API has no fake platforms (SOCIAL_STUB)');
});

test('a new account drafts and waits for approval; the AI activity log shows it and Unschedule undoes it', async ({ page }) => {
  // A fresh workspace setting: nothing stored, so the defaults decide (approve first).
  mongo(`const ws=db.users.findOne({_id:${user()}}).currentWorkspaceId; db.publishersettings.deleteMany(ws?{workspaceId:ws}:{}); db.postingschedules.deleteMany(ws?{workspaceId:ws}:{})`);
  const accountId = await connectYoutube(page);
  const pub = (await call(page, 'GET', '/api/social/publisher')).body.publisher as Json;
  const acc = (pub.accounts as Array<Json>).find((a) => a.accountId === accountId);
  expect(pub.enabled).toBe(true);
  expect(acc?.mode).toBe('drafts');
  const slots = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, minute: 12 * 60 }));
  expect((await call(page, 'PUT', '/api/social/schedule', { timeZone: 'UTC', slots })).status).toBe(200);

  // Autopilot needs its warning accepted.
  const auto = await call(page, 'PUT', `/api/social/publisher/accounts/${accountId}`, { mode: 'auto' });
  expect(auto.status).toBe(400);
  expect(String(auto.body.message)).toContain('without asking you first');

  expect((await call(page, 'POST', '/api/social/publisher/run', {})).status).toBeLessThan(300);
  await expect.poll(async () => ((await call(page, 'GET', '/api/social/publisher/drafts?status=pending')).body.drafts as Json[] ?? []).filter((d) => (d.clip as Json | undefined)?.id === ids.clip).length, { timeout: 90_000 }).toBe(1);
  expect(mongo(`print(db.socialposts.countDocuments({"source.id":ObjectId("${ids.clip}")}))`)).toBe('0');

  await page.goto('/dashboard/settings?s=ai-activity');
  const entry = page.getByTestId('ai-entry').filter({ hasText: `${TAG} clip` });
  await expect(entry).toContainText('Waiting for approval', { timeout: 60_000 });
  await expect(entry.getByRole('button', { name: 'Reject draft' })).toBeVisible();
  await expect(page.getByTestId('ai-entry').filter({ hasText: /Proposed \d+ clips? from/ }).first()).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('ai-activity-draft.png'), fullPage: true });

  // Approved by a person: a scheduled post; Unschedule in the log cancels it.
  const draft = ((await call(page, 'GET', '/api/social/publisher/drafts?status=pending')).body.drafts as Json[]).find((d) => (d.clip as Json | undefined)?.id === ids.clip);
  expect((await call(page, 'POST', `/api/social/publisher/drafts/${String(draft?.id)}/approve`, {})).status).toBe(200);
  await expect.poll(() => mongo(`print(db.socialposts.findOne({"source.id":ObjectId("${ids.clip}")})?.status ?? "")`), { timeout: 30_000 }).toBe('scheduled');
  await page.reload();
  await expect(entry).toContainText('Approved by', { timeout: 30_000 });
  await entry.getByRole('button', { name: 'Unschedule' }).click();
  await expect(page.getByTestId('ai-undo-note')).toContainText('Unscheduled');
  expect(mongo(`print(db.socialposts.findOne({"source.id":ObjectId("${ids.clip}")}).status)`)).toBe('cancelled');
  await page.screenshot({ path: test.info().outputPath('ai-activity-undone.png'), fullPage: true });
});

test('a voice clone is blocked without consent', async ({ page }) => {
  const base = { recordingId: ids.take, name: 'E2E voice' };
  const asMine = await call(page, 'POST', '/api/voices/clones', { ...base, trackId: ids.guest, whose: 'mine', consent: { agree: true, signedName: 'E2E Host' } });
  expect(asMine.status).toBe(403);
  expect(asMine.body.code).toBe('not-own-voice');
  const noBox = await call(page, 'POST', '/api/voices/clones', { ...base, trackId: ids.own, whose: 'mine', consent: { agree: false, signedName: 'E2E Host' } });
  expect(noBox.status).toBe(403);
  expect(noBox.body.code).toBe('consent-required');
  const stranger = await call(page, 'POST', '/api/voices/clones', { ...base, trackId: ids.stranger, whose: 'someone', subjectName: 'Stranger' });
  expect(stranger.status).toBe(409);
  expect(stranger.body.code).toBe('cannot-ask');
  const other = await call(page, 'POST', '/api/voices/clones', { ...base, trackId: ids.guest, whose: 'someone', subjectName: 'Guest Person' });
  expect(other.status).toBe(201);
  expect(JSON.stringify(other.body)).not.toContain('voice-consent/');
  const vid = String((other.body.voice as Json).id);
  const gate = await call(page, 'GET', `/api/voices/clones/${vid}/consent`);
  expect(gate.status).toBe(403);
  expect(gate.body.code).toBe('consent-required');
  // The link went only to the voice's owner; even holding it, the maker cannot use it.
  const link = mongo(`print(db.notifications.find({userId:db.users.findOne({email:"${E2E_PRODUCER.email}"})._id,kind:"voice_consent"}).sort({_id:-1}).limit(1).toArray()[0]?.link ?? "")`);
  expect(link).toMatch(/^\/voice-consent\/[A-Za-z0-9_-]{32}$/);
  expect(mongo(`print(db.notifications.countDocuments({userId:${user()},kind:"voice_consent"}))`)).toBe('0');
  const token = link.split('/').pop() ?? '';
  expect((await call(page, 'GET', `/api/voice-consent/${token}`)).status).toBe(403);

  await page.goto('/dashboard/settings?s=voices');
  await expect(page.getByTestId('voice-row').filter({ hasText: 'Guest Person' })).toHaveAttribute('data-status', 'awaiting-consent', { timeout: 60_000 });
  await page.screenshot({ path: test.info().outputPath('voice-waiting.png'), fullPage: true });

  // The voice's owner, signed in, says the sentence and sends it.
  const ctx = await page.context().browser()!.newContext({ storageState: SIGNED_OUT, ignoreHTTPSErrors: true });
  const gp = await ctx.newPage();
  const origin = new URL(page.url()).origin;
  await gp.goto(`${origin}/signin`);
  await gp.getByPlaceholder('you@example.com').fill(E2E_PRODUCER.email);
  await gp.getByPlaceholder('Enter your password').fill(E2E_PRODUCER.password);
  await gp.getByPlaceholder('Enter your password').press('Enter');
  await gp.waitForURL((u) => !u.pathname.startsWith('/signin'), { timeout: 120_000 });
  await gp.goto(`${origin}${link}`);
  await expect(gp.getByTestId('consent-phrase')).toContainText('Guest Person', { timeout: 60_000 });
  await gp.getByRole('button', { name: 'Record the sentence' }).click();
  await gp.waitForTimeout(5000);
  await gp.getByRole('button', { name: 'Stop' }).click();
  await gp.getByTestId('consent-send').click();
  await expect(gp.getByTestId('consent-done')).toBeVisible({ timeout: 30_000 });
  await gp.screenshot({ path: test.info().outputPath('voice-consent-done.png'), fullPage: true });
  await ctx.close();
  expect((await call(page, 'GET', `/api/voices/clones/${vid}/consent`)).status).toBe(200);
});

test('a trashed recording\'s scheduled post is held, then released on restore', async ({ page }) => {
  const accountId = await connectYoutube(page);
  const at = new Date(Date.now() + 3 * 86_400_000).toISOString();
  const made = await call(page, 'POST', '/api/social/posts', { source: { kind: 'clip', id: ids.clip }, when: 'at', scheduledAt: at, targets: [{ accountId, youtube: { title: `${TAG} held`, description: '', madeForKids: false, privacy: 'private', tags: [], categoryId: '22' } }] });
  expect(made.status).toBeLessThan(300);
  const postId = String(((made.body.posts as Json[]) ?? [])[0]?.id);
  expect((await call(page, 'DELETE', `/api/recordings/${ids.take}`)).status).toBe(200);
  const held = (await call(page, 'GET', `/api/social/posts/${postId}`)).body.post as Json;
  expect(held.hold).toBe('trash');

  await page.goto('/dashboard/publish');
  await expect(page.getByText('Held: recording in Trash').first()).toBeVisible({ timeout: 60_000 });
  await page.screenshot({ path: test.info().outputPath('publish-held.png'), fullPage: true });

  expect((await call(page, 'POST', `/api/trash/take/${ids.take}/restore`)).status).toBe(200);
  const back = (await call(page, 'GET', `/api/social/posts/${postId}`)).body.post as Json;
  expect(back.hold).toBeUndefined();
  expect(back.status).toBe('scheduled');
  await call(page, 'DELETE', `/api/social/posts/${postId}`);
});

function connect(token: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const s = io(API_URL, { auth: { token }, transports: ['websocket'], rejectUnauthorized: false });
    s.once('connect', () => resolve(s));
    s.once('connect_error', reject);
  });
}

test('the host gets the recap when a producer ends the show', async ({ page, browser }) => {
  ensureProducerAccount();
  const producerId = mongo(`print(String(db.users.findOne({email:"${E2E_PRODUCER.email}"})._id))`);
  const sessionId = mongo(`const now=new Date(); print(String(db.sessions.insertOne({userId:${user()},projectId:ObjectId("${ids.show}"),name:"${TAG} show date",shareToken:"${TAG}-g",producerToken:"${TAG}-p",status:"active",crew:[{userId:ObjectId("${producerId}"),role:"producer"}],stage:[],invitees:[],date:now,startTime:"10:00",endTime:"11:00",timezone:"UTC",createdAt:now,updatedAt:now}).insertedId))`);
  const hostToken = String(await page.evaluate(() => localStorage.getItem('token')));
  const pctx = await browser.newContext({ storageState: SIGNED_OUT, ignoreHTTPSErrors: true });
  const signin = await pctx.request.post(`${API_URL}/api/auth/signin`, { data: { email: E2E_PRODUCER.email, password: E2E_PRODUCER.password } });
  const producerToken = String(((await signin.json()) as { data?: { accessToken?: string } }).data?.accessToken ?? '');
  await pctx.close();
  expect(producerToken).not.toBe('');

  // The producer is in the studio covering when the host leaves, so the show stays open for them to end.
  const producer = await connect(producerToken);
  producer.emit('join-studio', { studioId: sessionId, userName: 'E2E Producer' });
  const host = await connect(hostToken);
  host.emit('join-studio', { studioId: sessionId, userName: 'E2E Host' });
  await new Promise((r) => setTimeout(r, 2000));
  host.emit('leave-studio', sessionId);
  host.disconnect();
  // The host's grace (HOST_GRACE_SECONDS, 10 on the test stack) must pass before a producer may end it.
  await expect.poll(async () => {
    producer.emit('end-session', sessionId);
    await new Promise((r) => setTimeout(r, 1500));
    return mongo(`print(db.sessions.findOne({_id:ObjectId("${sessionId}")}).status)`);
  }, { timeout: 60_000, intervals: [3000] }).toBe('ended');
  producer.disconnect();

  await expect.poll(async () => ((await call(page, 'GET', '/api/notifications')).body.notifications as Json[] ?? []).filter((n) => n.kind === 'show_recap' && n.link === `/dashboard/recap/${sessionId}`).length, { timeout: 30_000 }).toBe(1);
  await page.goto('/dashboard');
  const card = page.getByTestId('recap-notice').filter({ hasText: `${TAG} show date` });
  await expect(card).toBeVisible({ timeout: 60_000 });
  await page.screenshot({ path: test.info().outputPath('today-recap.png'), fullPage: true });
  await card.getByRole('link', { name: 'See the recap' }).click();
  await page.waitForURL(new RegExp(`/dashboard/recap/${sessionId}`));
});

test('the series settings reset the series guest link', async ({ page }) => {
  const NAME = `${TAG} series`;
  const created = await call(page, 'POST', '/api/series', {
    projectId: ids.show, name: NAME, date: new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10), startTime: '10:00', endTime: '11:00',
    timezone: 'UTC', invitees: [], repeat: { freq: 'weekly', count: 4 },
  });
  expect(created.status).toBeLessThan(300);
  const seriesId = mongo(`print(String(db.sessionseries.findOne({name:"${NAME}"})._id))`);
  const before = mongo(`print(db.sessionseries.findOne({_id:ObjectId("${seriesId}")}).shareToken)`);
  try {
    await page.goto('/dashboard/schedule');
    const row = page.getByRole('listitem').filter({ hasText: NAME }).first();
    await row.getByRole('button', { name: `More for ${NAME}` }).click({ timeout: 60_000 });
    await page.getByRole('menuitem', { name: 'Edit this date' }).click();
    await page.getByTestId('series-link-reset-guest').click();
    await page.getByTestId('series-link-reset-confirm').click();
    await expect(page.getByTestId('series-link-new')).toContainText('/join/', { timeout: 30_000 });
    await page.screenshot({ path: test.info().outputPath('series-link-reset.png'), fullPage: true });
    const after = mongo(`print(db.sessionseries.findOne({_id:ObjectId("${seriesId}")}).shareToken)`);
    expect(after).not.toBe(before);
    await expect(page.getByTestId('series-link-new')).toContainText(after);
  } finally {
    mongo(`const s=ObjectId("${seriesId}"); db.sessions.deleteMany({seriesId:s}); db.sessionseries.deleteOne({_id:s})`);
  }
});
