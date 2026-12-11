import fs from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import { test, expect } from './support/test';
import type { BrowserContext, Page } from '@playwright/test';
import { API_URL, E2E, mongo, newPerson, signIn } from './support/helpers';
import { api } from './support/editor';

/**
 * The embeddable player (stream-embed-player-chat), framed on another site's
 * page (https://127.0.0.1:18797/blog, served by the test):
 * - public: the host makes the embed and copies its code; the frame starts on
 *   Play, the waiting room's chat works (the viewer chats under a name, the
 *   host hides a line with the existing moderation and it goes), the framing
 *   page gets 'ready'; the replay plays and sends play, pause and ended;
 * - gated (registration, the default): the frame shows Register to watch
 *   linking to the registration page, never a player; the API gives no viewer;
 *   a viewer link made while it was public stops working; tickets refuse
 *   public; listed sites become the page's frame-ancestors.
 */

// Another site: a small HTTPS server on 127.0.0.1 (a different site from the app's localhost) serving a blog page
// that frames the player. A real server, so Chrome's local-network rules see a local page, and only the CSP decides.
const PARENT_PORT = Number(process.env.E2E_EMBED_PARENT_PORT ?? 18797);
const PARENT = `https://127.0.0.1:${PARENT_PORT}/blog`;
const SESSION = E2E.sessionId;
let frameSrc = '';
let parentServer: https.Server | null = null;

test.beforeAll(async () => {
  const certs = path.join(__dirname, '../certs');
  parentServer = https.createServer({ key: fs.readFileSync(path.join(certs, 'key.pem')), cert: fs.readFileSync(path.join(certs, 'cert.pem')) }, (_req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end(`<!doctype html><html><body><h1>My blog</h1><script>window.__events=[];addEventListener('message',function(e){if(e.data&&e.data.source==='cue-embed')window.__events.push(e.data.event)});</script><iframe id="cue" src="${frameSrc.replace(/"/g, '&quot;')}" width="960" height="420" allow="autoplay; fullscreen"></iframe></body></html>`);
  });
  await new Promise<void>((resolve) => parentServer!.listen(PARENT_PORT, '127.0.0.1', resolve));
});
test.afterAll(async () => { await new Promise<void>((resolve) => (parentServer ? parentServer.close(() => resolve()) : resolve())); });

function bookIn(minutes: number): void {
  const start = new Date(Date.now() + minutes * 60_000);
  const end = new Date(start.getTime() + 60 * 60_000);
  const hm = (d: Date) => d.toISOString().slice(11, 16);
  mongo(`db.sessions.updateOne({_id:ObjectId("${SESSION}")},{$set:{status:"scheduled",date:new Date("${start.toISOString().slice(0, 10)}"),startTime:"${hm(start)}",endTime:"${hm(end)}",timezone:"UTC"},$unset:{endedAt:1,startedAt:1}})`);
}

async function parentWithFrame(ctx: BrowserContext, src: string): Promise<Page> {
  frameSrc = src;
  const page = await ctx.newPage();
  await page.goto(PARENT);
  return page;
}
const events = (page: Page) => page.evaluate(() => (window as unknown as { __events: string[] }).__events);

async function makeEmbed(host: Page, access: 'Anyone' | 'Registered viewers'): Promise<{ code: string; embedId: string }> {
  await host.goto(`/dashboard/schedule/${SESSION}/registration`);
  const section = host.getByRole('region', { name: 'Embed on your site' });
  await section.getByTestId('embed-make').click({ timeout: 60_000 });
  await section.getByRole('radio', { name: access }).click();
  await expect(section.getByRole('radio', { name: access })).toHaveAttribute('aria-checked', 'true');
  const code = await section.getByTestId('embed-code').inputValue();
  const embedId = /\/embed\/([A-Za-z0-9_-]{16})/.exec(code)?.[1] ?? '';
  expect(embedId).not.toBe('');
  return { code, embedId };
}

test.beforeEach(async ({ page }) => {
  mongo(`db.sessionembeds.deleteMany({sessionId:ObjectId("${SESSION}")}); db.registrants.deleteMany({sessionId:ObjectId("${SESSION}")}); db.audiencemessages.deleteMany({sessionId:ObjectId("${SESSION}")}); db.webinars.deleteMany({sessionId:ObjectId("${SESSION}")})`);
  bookIn(10);
  await signIn(page);
  await api(page, 'PUT', `/api/webinars/session/${SESSION}`, {});
  mongo(`db.webinars.updateOne({sessionId:ObjectId("${SESSION}")},{$set:{"audience.enabled":true,"audience.chat":true,"waitingRoom.chat":true,"waitingRoom.opensMin":30}})`);
});
test.afterEach(() => {
  mongo(`db.sessionembeds.deleteMany({sessionId:ObjectId("${SESSION}")}); db.registrants.deleteMany({sessionId:ObjectId("${SESSION}")}); db.audiencemessages.deleteMany({sessionId:ObjectId("${SESSION}")}); db.webinars.deleteMany({sessionId:ObjectId("${SESSION}")})`);
  bookIn(-600);
});

test('public embed on another site: plays, chat works with moderation, events reach the page', async ({ page: host, browser }) => {
  const { code, embedId } = await makeEmbed(host, 'Anyone');
  expect(code).toContain('allowfullscreen');
  const src = /src="([^"]+)"/.exec(code)![1].replace(/&amp;/g, '&');
  const { ctx } = await newPerson(browser);
  const site = await parentWithFrame(ctx, src);
  const frame = site.frameLocator('#cue');
  await frame.getByTestId('embed-play').click({ timeout: 60_000 });
  // The waiting room: the countdown in the frame, chat beside it.
  await frame.getByRole('button', { name: 'Change' }).click({ timeout: 60_000 });
  await frame.getByLabel('Your name in chat').fill('Pat Viewer');
  await frame.getByRole('button', { name: 'Save' }).click();
  await expect(frame.getByText('Chatting as')).toContainText('Pat Viewer');
  await frame.getByLabel('Message').fill('Hello from the blog');
  await frame.getByRole('button', { name: 'Send' }).click();
  const chat = frame.getByRole('list', { name: 'Chat' });
  await expect(chat).toContainText('Pat Viewer Hello from the blog');
  await expect.poll(() => events(site)).toContain('ready');
  await site.screenshot({ path: test.info().outputPath('embed-public-chat.png') });
  // The host's moderation: hide the line; it leaves the embed.
  const mid = mongo(`print(String(db.audiencemessages.findOne({sessionId:ObjectId("${SESSION}"),text:"Hello from the blog"})._id))`);
  const hidden = await api(host, 'POST', `/api/webinars/session/${SESSION}/audience/messages/${mid}/hide`, { hidden: true });
  expect(hidden.status).toBe(200);
  await expect(chat).not.toContainText('Hello from the blog', { timeout: 20_000 });
  // The viewer row is an embed viewer: never in the host's registrant list.
  expect(mongo(`print(db.registrants.countDocuments({sessionId:ObjectId("${SESSION}"),source:"embed"}))`)).toBe('1');
  const list = await api(host, 'GET', `/api/webinars/session/${SESSION}/registrants`) as unknown as { body: { registrants: unknown[] } };
  expect(list.body.registrants).toHaveLength(0);

  // After the show, the replay plays in the frame and the page hears play, pause and ended.
  const takeKey = `e2e/embed-replay-${Date.now()}.mp4`;
  const token = await host.evaluate(() => localStorage.getItem('token'));
  bookIn(-120);
  mongo(`db.sessions.updateOne({_id:ObjectId("${SESSION}")},{$set:{status:"ended",endedAt:new Date(Date.now()-3600000)}})`);
  const exportRow = await seedReplay(host, token ?? '', takeKey);
  await site.reload();
  const video = site.frameLocator('#cue').locator('video');
  await expect(video).toBeVisible({ timeout: 60_000 });
  await video.evaluate((v: HTMLVideoElement) => { v.muted = true; void v.play(); });
  await expect.poll(() => events(site), { timeout: 30_000 }).toContain('play');
  await video.evaluate((v: HTMLVideoElement) => v.pause());
  await expect.poll(() => events(site)).toContain('pause');
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => Number.isFinite(v.duration) && v.duration > 0)).toBe(true);
  await video.evaluate((v: HTMLVideoElement) => { v.currentTime = Math.max(0, v.duration - 0.3); void v.play(); });
  await expect.poll(() => events(site), { timeout: 30_000 }).toContain('ended');
  await site.screenshot({ path: test.info().outputPath('embed-replay.png') });
  mongo(`db.exports.deleteOne({_id:ObjectId("${exportRow}")})`);
  await ctx.close();
  void embedId;
});

/** A finished export holding a short file in storage, chosen as the webinar's replay. */
async function seedReplay(host: Page, token: string, key: string): Promise<string> {
  const file = fs.readFileSync(`${__dirname}/fixtures/short-clip.mp4`);
  // The API's own upload path stores the file; the export row points at it as a ready video.
  const up = await host.request.post(`${API_URL}/api/upload`, { headers: { Authorization: `Bearer ${token}` }, multipart: { projectId: '6af40471c845a38a4dc6ee18', name: 'E2E replay', file: { name: 'replay.mp4', mimeType: 'video/mp4', buffer: file } } });
  expect(up.ok()).toBe(true);
  const s3Key = mongo('const t=db.tracks.find({s3Key:{$regex:"^uploads/video/.*mp4$"}}).sort({createdAt:-1}).limit(1).toArray()[0]; print(t?t.s3Key:"")');
  expect(s3Key).not.toBe('');
  return mongo(`const u=db.users.findOne({email:"${E2E.email}"}); const r=db.exports.insertOne({userId:u._id,name:"E2E replay ${key}",kind:"video",status:"ready",files:[{key:"${s3Key}",name:"replay.mp4",contentType:"video/mp4",sizeBytes:${file.length}}],createdAt:new Date()}); db.webinars.updateOne({sessionId:ObjectId("${SESSION}")},{$set:{"replay.enabled":true,"replay.exportId":r.insertedId}}); print(String(r.insertedId))`);
}

test('gated webinar embed: asks to register, never plays, no viewer, old viewer links stop', async ({ page: host, browser }) => {
  // Public first, a viewer gets a link; then the host switches back to registration.
  const { embedId } = await makeEmbed(host, 'Anyone');
  const viewer = await host.request.post(`${API_URL}/api/embed/${embedId}/viewer`, { data: { name: 'Early' } });
  const early = ((await viewer.json()) as { token: string }).token;
  expect((await host.request.get(`${API_URL}/api/webinars/watch/${early}`)).status()).toBe(200);
  const section = host.getByRole('region', { name: 'Embed on your site' });
  await section.getByRole('radio', { name: 'Registered viewers' }).click();
  await expect(section.getByRole('radio', { name: 'Registered viewers' })).toHaveAttribute('aria-checked', 'true');

  const publicId = mongo(`print(db.webinars.findOne({sessionId:ObjectId("${SESSION}")}).publicId)`);
  const { ctx } = await newPerson(browser);
  const site = await parentWithFrame(ctx, `${new URL(host.url()).origin}/embed/${embedId}?autoplay=1`);
  const frame = site.frameLocator('#cue');
  const register = frame.getByTestId('embed-register');
  await expect(register).toBeVisible({ timeout: 60_000 });
  await expect(register).toHaveAttribute('href', new RegExp(`/register/${publicId}$`));
  await expect(register).toHaveAttribute('target', '_blank');
  await expect(frame.locator('video')).toHaveCount(0);
  await site.screenshot({ path: test.info().outputPath('embed-gated.png') });

  // Nothing leaks through the API either.
  const card = (await (await host.request.get(`${API_URL}/api/embed/${embedId}`)).json()) as { embed: Record<string, unknown> };
  expect(card.embed.plays).toBe(false);
  expect(card.embed.audience).toBeNull();
  expect(JSON.stringify(card)).not.toMatch(/m3u8|token|streamKey|replay/i);
  expect((await host.request.post(`${API_URL}/api/embed/${embedId}/viewer`, { data: {} })).status()).toBe(403);
  expect((await host.request.get(`${API_URL}/api/webinars/watch/${early}`)).status()).toBe(404);
  expect((await host.request.get(`${API_URL}/api/webinars/watch/${early}/replay`)).status()).toBe(404);

  // Tickets on: "Anyone" is refused.
  mongo(`db.webinars.updateOne({sessionId:ObjectId("${SESSION}")},{$set:{"tickets.enabled":true}})`);
  expect((await api(host, 'PUT', `/api/embed/session/${SESSION}`, { access: 'public' })).status).toBe(400);
  mongo(`db.webinars.updateOne({sessionId:ObjectId("${SESSION}")},{$set:{"tickets.enabled":false}})`);

  // Listed sites: the page may only be framed by them (and Cue itself).
  expect((await api(host, 'PUT', `/api/embed/session/${SESSION}`, { domains: ['blog.example.com'] })).status).toBe(200);
  await expect.poll(async () => (await host.request.get(`/embed/${embedId}`)).headers()['content-security-policy'] ?? '', { timeout: 45_000 })
    .toMatch(/frame-ancestors 'self' https:\/\/localhost:\d+ https:\/\/blog\.example\.com;/);
  expect((await host.request.get(`/embed/${embedId}`)).headers()['x-frame-options']).toBeUndefined();
  expect((await host.request.get('/dashboard')).headers()['x-frame-options']).toBe('DENY');
  await ctx.close();
});
