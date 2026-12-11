import { execFileSync } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { API_URL, E2E, guestLeavesGreenRoom, hostEntersStudio, mongo, newPerson, resetSession, signIn } from './support/helpers';
import { api } from './support/editor';

/**
 * Growth loops (gap-growth-loops):
 * - the guest end screen: a guest who came from their own invite email gets one
 *   line, and its sign-up opens with their name and address already filled;
 *   the account is credited to the host (via guest-end);
 * - referrals: the host's link from Settings > Referrals; opening your own link
 *   counts nothing; a visitor through it who signs up is credited (first touch);
 *   a sign-up on the host's own company domain is refused and never counts;
 * - "Made with Cue": on a Free host's registration page and a 2-second end card
 *   on a Free export; a paid host turns it off and both lose it.
 * Accounts made here use @example.org (outbox mode: nothing is sent) and are
 * removed at the end with their referrals.
 */

const PROJECT = '6af40471c845a38a4dc6ee18';
const FIXTURE = path.join(__dirname, 'fixtures/short-clip.mp4');
const hostId = () => mongo(`print(String(db.users.findOne({email:"${E2E.email}"})._id))`);
const OUTBOX = process.env.E2E_OUTBOX_DIR ?? path.resolve(__dirname, '../backend/.outbox');
/** The join link in the newest invite email to this address written after `since` (EMAIL_MODE=outbox). */
function inviteLink(to: string, since: number): string {
  if (!fs.existsSync(OUTBOX)) return '';
  const mails = fs.readdirSync(OUTBOX).filter((f) => f.endsWith('.json') && fs.statSync(path.join(OUTBOX, f)).mtimeMs >= since - 1000)
    .map((f) => JSON.parse(fs.readFileSync(path.join(OUTBOX, f), 'utf8')) as { to: string; text: string })
    .filter((m) => String(m.to).toLowerCase().includes(to));
  const m = mails.length ? /https?:\/\/\S+\/join\/\S+/.exec(mails[mails.length - 1].text) : null;
  return m ? m[0].replace(/[).,]+$/, '') : '';
}
const cleanAccounts = () => mongo(`const ids=db.users.find({email:{$regex:/(\\.e2e@example\\.org|e2e-colleague@test\\.local)$/}}).toArray().map(u=>u._id); db.referrals.deleteMany({userId:{$in:ids}}); db.growthprofiles.deleteMany({userId:{$in:ids}}); db.users.deleteMany({_id:{$in:ids}})`);

test.beforeEach(() => {
  cleanAccounts();
  resetSession();
  mongo(`db.users.updateOne({email:"${E2E.email}"},{$set:{plan:"free"}}); db.growthprofiles.updateOne({userId:ObjectId("${hostId()}")},{$set:{badgeOff:false,visits:0}})`);
});
test.afterEach(() => {
  cleanAccounts();
  mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{status:"scheduled",invitees:[]},$unset:{endedAt:1,startedAt:1}}); db.users.updateOne({email:"${E2E.email}"},{$set:{plan:"free"}})`);
  resetSession();
});

async function fillSignup(page: Page, password = 'GoodPass123'): Promise<void> {
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByLabel('Confirm password').fill(password);
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.waitForURL((u) => u.pathname.startsWith('/verify-email'), { timeout: 60_000 });
}

test('guest end screen: sign-up opens with their name and invited address, credited to the host', async ({ page: host, browser }) => {
  test.setTimeout(480_000);
  const email = 'gina.e2e@example.org';
  await signIn(host);
  // The host invites Gina by email; her own link (read from the outbox) carries an opaque key, never her address.
  const since = Date.now();
  expect((await api(host, 'POST', `/api/sessions/${E2E.sessionId}/invites`, { emails: [email], role: 'guest' })).status).toBe(200);
  let link = '';
  await expect.poll(() => { link = inviteLink(email, since); return link; }, { timeout: 30_000 }).toMatch(/\/join\/[^?]+\?i=[A-Za-z0-9_-]{22}$/);
  expect(link).not.toContain('gina');
  expect(Buffer.from(new URL(link).searchParams.get('i') ?? '', 'base64url').toString('latin1')).not.toContain('gina');
  await hostEntersStudio(host);
  const { ctx, page: guest } = await newPerson(browser);
  await guest.goto(`${new URL(link).pathname}${new URL(link).search}`);
  await guest.getByLabel('Your name').fill('Gina Guest', { timeout: 120_000 });
  await guest.getByRole('button', { name: /Join now/i }).click();
  await guestLeavesGreenRoom(guest);

  await host.getByTitle('Leave or end the session').click();
  await host.getByRole('menuitem', { name: /End for everyone/ }).click();
  await host.getByRole('button', { name: /^End session$/ }).click();

  await expect(guest.getByRole('heading', { name: 'Thanks for joining' })).toBeVisible({ timeout: 60_000 });
  const line = guest.getByTestId('end-growth');
  await expect(line).toContainText('Record your own show free');
  await guest.screenshot({ path: test.info().outputPath('guest-end-line.png') });
  await line.getByRole('button', { name: 'Sign up as Gina' }).click();
  await guest.waitForURL((u) => u.pathname === '/signup' && u.searchParams.get('via') === 'guest-end' && /^[a-z0-9]{8}$/.test(u.searchParams.get('ref') ?? ''), { timeout: 60_000 });
  await expect(guest.getByLabel('Full name')).toHaveValue('Gina Guest');
  await expect(guest.getByLabel('Email address')).toHaveValue(email);
  await guest.screenshot({ path: test.info().outputPath('signup-prefilled.png') });
  await fillSignup(guest);
  await expect.poll(() => mongo(`const u=db.users.findOne({email:"${email}"}); const r=u&&db.referrals.findOne({userId:u._id}); print(r?String(r.referrerId)+" "+r.via+" "+r.status:"none")`), { timeout: 20_000 })
    .toBe(`${hostId()} guest-end signed-up`);
  await ctx.close();
});

test('referrals: own link counts nothing, a visitor is credited first-touch, the same company domain is refused', async ({ page: host, browser }) => {
  await signIn(host);
  await host.goto('/dashboard/settings?s=referrals');
  const link = await host.getByTestId('referral-link').inputValue({ timeout: 60_000 });
  expect(link).toMatch(/\/made-with-cue\?ref=[a-z0-9]{8}&via=link$/);
  const local = new URL(link);
  // Your own link: no cookie, no count.
  await host.goto(`${local.pathname}${local.search}`);
  await expect(host.getByRole('heading', { name: /recorded, cut and shared with Cue/ })).toBeVisible();
  await host.waitForTimeout(1500);
  expect(mongo(`print(db.growthprofiles.findOne({userId:ObjectId("${hostId()}")}).visits)`)).toBe('0');

  // A visitor through the link signs up: credited.
  const a = await newPerson(browser);
  await a.page.goto(`${local.pathname}${local.search}`);
  await a.page.getByTestId('landing-signup').click();
  await a.page.waitForURL((u) => u.pathname === '/signup' && Boolean(u.searchParams.get('ref')));
  await a.page.getByLabel('Full name').fill('Newbie Person');
  await a.page.getByLabel('Email address').fill('newbie.e2e@example.org');
  await fillSignup(a.page);
  await expect.poll(() => mongo(`const u=db.users.findOne({email:"newbie.e2e@example.org"}); const r=u&&db.referrals.findOne({userId:u._id}); print(r?r.via+" "+r.status:"none")`), { timeout: 20_000 }).toBe('link signed-up');
  await a.ctx.close();

  // Someone on the host's own company domain: refused, kept with the reason, never counted.
  const b = await newPerson(browser);
  await b.page.goto(`${local.pathname}${local.search}`);
  await b.page.getByTestId('landing-signup').click();
  await b.page.getByLabel('Full name').fill('Colleague Person');
  await b.page.getByLabel('Email address').fill('e2e-colleague@test.local');
  await fillSignup(b.page);
  await expect.poll(() => mongo(`const u=db.users.findOne({email:"e2e-colleague@test.local"}); const r=u&&db.referrals.findOne({userId:u._id}); print(r?r.status+" "+r.reason:"none")`), { timeout: 20_000 }).toBe('refused same-domain');
  await b.ctx.close();

  // The page: two invited, one signed up once they confirm their email, nothing paid.
  mongo('db.users.updateOne({email:"newbie.e2e@example.org"},{$set:{emailVerified:true}})');
  await host.goto('/dashboard/settings?s=referrals');
  const counts = host.getByTestId('referral-counts');
  await expect(counts).toContainText('Invited2');
  await expect(counts).toContainText('Signed up1');
  await expect(counts).toContainText('Started a paid plan0');
  await expect(host.getByText('Rewards for referrals are not set yet.')).toBeVisible();
  await expect(host.getByText(/Not counted \(same company address\)/)).toBeVisible();
  await host.screenshot({ path: test.info().outputPath('referrals-page.png'), fullPage: true });
});

interface ExportRow { id: string; status: string; durationSec?: number }

async function exportOnce(page: Page, editId: string): Promise<ExportRow> {
  const made = (await api(page, 'POST', `/api/edits/${editId}/exports`, { kind: 'video', resolution: '720p', format: 'mp4' })) as unknown as { status: number; body: { export: ExportRow } };
  expect([200, 202]).toContain(made.status);
  let row: ExportRow = made.body.export;
  await expect.poll(async () => {
    const list = (await api(page, 'GET', `/api/edits/${editId}/exports`)) as unknown as { body: { exports: ExportRow[] } };
    row = list.body.exports.find((e) => e.id === made.body.export.id) ?? row;
    return row.status;
  }, { timeout: 300_000, intervals: [2000] }).toBe('ready');
  return row;
}

test('Made with Cue: on a Free export and registration page, off on a paid plan', async ({ page }) => {
  test.setTimeout(900_000);
  await signIn(page);
  // A take from the fixture, through the Library's own upload route.
  const token = await page.evaluate(() => localStorage.getItem('token'));
  const up = await page.request.post(`${API_URL}/api/upload`, { headers: { Authorization: `Bearer ${token}` }, multipart: { projectId: PROJECT, name: 'E2E badge take', file: { name: 'short-clip.mp4', mimeType: 'video/mp4', buffer: fs.readFileSync(FIXTURE) } } });
  expect(up.ok()).toBe(true);
  let takeId = '';
  await expect.poll(() => { takeId = mongo(`const r=db.recordings.find({name:"E2E badge take"}).sort({createdAt:-1}).limit(1).toArray()[0]; print(r&&r.prep&&r.prep.state==="ready"?String(r._id):"")`); return takeId; }, { timeout: 180_000, intervals: [2000] }).not.toBe('');
  const made = (await api(page, 'POST', '/api/edits', { recordingId: takeId, name: 'E2E badge edit' })).body!.edit!;
  const length = (made.doc as unknown as { clips: Array<{ start: number; end: number }> }).clips.reduce((s, c) => s + c.end - c.start, 0);

  // Free: the export ends with the 2-second card; the registration page carries the badge with the host's code.
  const free = await exportOnce(page, made.id);
  expect(Math.abs((free.durationSec ?? 0) - (length + 2))).toBeLessThan(0.15);
  // The signed storage link is fetched without the sign-in header (storage refuses a request carrying two signatures).
  const links = (await (await page.request.get(`${API_URL}/api/exports/${free.id}/download`, { headers: { Authorization: `Bearer ${token}` } })).json()) as { files: Array<{ url: string }> };
  const dl = await fetch(links.files[0].url);
  const file = test.info().outputPath('free-export.mp4');
  fs.writeFileSync(file, Buffer.from(await dl.arrayBuffer()));
  const lastFrame = test.info().outputPath('free-export-end-card.png');
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-sseof', '-1', '-i', file, '-frames:v', '1', lastFrame]);
  expect(fs.statSync(lastFrame).size).toBeGreaterThan(1000);
  await api(page, 'PUT', `/api/webinars/session/${E2E.sessionId}`, {});
  const publicId = mongo(`print(db.webinars.findOne({sessionId:ObjectId("${E2E.sessionId}")}).publicId)`);
  await page.goto(`/register/${publicId}`);
  const badge = page.getByTestId('made-with-cue');
  await expect(badge).toBeVisible({ timeout: 60_000 });
  await expect(badge).toHaveAttribute('href', /\/made-with-cue\?ref=[a-z0-9]{8}&via=badge$/);
  await page.screenshot({ path: test.info().outputPath('register-badge.png'), fullPage: true });

  // Free cannot turn it off; a paid plan can, and both surfaces lose it.
  await page.goto('/dashboard/settings?s=referrals');
  await expect(page.getByRole('switch', { name: 'Show Made with Cue' })).toBeDisabled();
  mongo(`db.users.updateOne({email:"${E2E.email}"},{$set:{plan:"pro"}})`);
  await page.reload();
  const sw = page.getByRole('switch', { name: 'Show Made with Cue' });
  await expect(sw).toBeEnabled();
  await sw.click();
  await expect(sw).toHaveAttribute('aria-checked', 'false');
  // The same kind of export again: the first is deleted so a new one renders.
  await api(page, 'DELETE', `/api/exports/${free.id}`);
  const paid = await exportOnce(page, made.id);
  expect(paid.id).not.toBe(free.id);
  expect(Math.abs((paid.durationSec ?? 0) - length)).toBeLessThan(0.15);
  await page.goto(`/register/${publicId}`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('made-with-cue')).toHaveCount(0);

  await api(page, 'DELETE', `/api/edits/${made.id}`);
  await api(page, 'DELETE', `/api/recordings/${takeId}`);
  mongo(`db.webinars.deleteMany({sessionId:ObjectId("${E2E.sessionId}")})`);
});
