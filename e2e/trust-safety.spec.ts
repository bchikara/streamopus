import fs from 'node:fs';
import path from 'node:path';
import { test, expect, type Browser, type Page } from './support/test';
import { E2E, E2E_PRODUCER, E2E_PRODUCER_HASH, SIGNED_OUT, ensureProducerAccount, mongo, signIn } from './support/helpers';

/**
 * Trust and safety and the admin console in the real app (backend CLAUDE.md
 * "Trust and safety and the admin console"):
 *  - a viewer reports a replay from its watch page, staff take it down from
 *    /admin, the owner is emailed (outbox) and the watch page and replay are 410;
 *  - staff suspend an account: it cannot sign in, its token cannot post, its
 *    scheduled post is held; unsuspend brings sign-in and the post back;
 *  - "view as" is read only (banner, every write 403), and ends back in /admin;
 *  - a DMCA notice through /dmca, staff take it down, the owner sends a
 *    counter-notice from /dmca/counter/<id>, the complainant gets it.
 * Staff = the producer test account (E2E_PRODUCER), whose id must be in the
 * backend's SUPPORT_STAFF_IDS; without it the specs stop with that message.
 * Needs EMAIL_MODE=outbox (E2E_OUTBOX_DIR when not backend/.outbox).
 */

const API = process.env.E2E_API_URL ?? 'https://localhost:8000';
const OUTBOX = process.env.E2E_OUTBOX_DIR ?? path.resolve(__dirname, '../backend/.outbox');
interface Mail { to: string; subject: string; text?: string }

function outbox(to: string): Mail[] {
  if (!fs.existsSync(OUTBOX)) return [];
  return fs.readdirSync(OUTBOX).filter((f) => f.endsWith('.json')).sort()
    .map((f) => JSON.parse(fs.readFileSync(path.join(OUTBOX, f), 'utf8')) as Mail)
    .filter((m) => m.to.toLowerCase() === to.toLowerCase());
}

async function api(page: Page, method: string, url: string, body?: unknown, bearer = true): Promise<{ status: number; json: Record<string, unknown> }> {
  return page.evaluate(async ({ api, method, url, body, bearer }) => {
    const token = bearer ? localStorage.getItem('token') : null;
    const r = await fetch(`${api}${url}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, json: (await r.json().catch(() => ({}))) as Record<string, unknown> };
  }, { api: API, method, url, body, bearer });
}

async function signInAs(browser: Browser, email: string, password: string): Promise<Page> {
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, storageState: SIGNED_OUT });
  const p = await ctx.newPage();
  await p.goto('/signin');
  await p.getByPlaceholder('you@example.com').fill(email);
  await p.getByPlaceholder('Enter your password').fill(password);
  await p.getByPlaceholder('Enter your password').press('Enter');
  await p.waitForURL((u) => !u.pathname.startsWith('/signin'), { timeout: 120_000 });
  return p;
}

async function staffPage(browser: Browser): Promise<Page> {
  ensureProducerAccount();
  const p = await signInAs(browser, E2E_PRODUCER.email, E2E_PRODUCER.password);
  const me = await api(p, 'GET', '/api/admin/me', undefined, false);
  if (me.status !== 200) throw new Error(`The staff test account is not staff (GET /api/admin/me ${me.status}). Start the backend with SUPPORT_STAFF_IDS=<id of ${E2E_PRODUCER.email}>.`);
  return p;
}

/** A finished webinar of the test host with a replay, and a registrant's watch token. */
async function replayFixture(page: Page, stamp: number): Promise<{ sessionId: string; token: string; recId: string }> {
  const day = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
  const made = await api(page, 'POST', '/api/sessions', { name: `E2E reported show ${stamp}`, date: `${day}T00:00:00.000Z`, startTime: '15:00', endTime: '16:00', timezone: 'UTC' });
  expect(made.status).toBe(201);
  const s = made.json.session as { id?: string; _id?: string };
  const sessionId = String(s.id ?? s._id);
  const w = await api(page, 'PUT', `/api/webinars/session/${sessionId}`, { open: true, replay: { enabled: true, expiresDays: null } });
  expect(w.status).toBe(200);
  const publicId = String((w.json.webinar as { publicId: string }).publicId);
  const reg = await api(page, 'POST', `/api/webinars/public/${publicId}/register`, { name: 'Rae Viewer', email: `viewer-${stamp}@example.test`, answers: {}, consent: true, timezone: 'UTC', website: '' }, false);
  expect(reg.status).toBe(201);
  const token = String(reg.json.watchUrl).split('/').pop() as string;
  const ended = new Date(Date.now() - 3600000).toISOString();
  mongo(`db.sessions.updateOne({_id:ObjectId("${sessionId}")},{$set:{status:"ended",endedAt:new Date("${ended}")}})`);
  mongo(`db.streamruns.insertOne({egressId:"e2e-ts-${stamp}",sessionId:"${sessionId}",userId:ObjectId(),startedAt:new Date(Date.now()-7200000),endedAt:new Date("${ended}")})`);
  const recId = mongo(`print(db.recordings.insertOne({name:"E2E reported take",sessionId:ObjectId("${sessionId}"),status:"ready",duration:60,createdAt:new Date(),updatedAt:new Date()}).insertedId.toString())`);
  mongo(`db.tracks.insertOne({recordingId:ObjectId("${recId}"),sourceType:"program",name:"e2e program",s3Key:"program/e2e/ts-${stamp}.mp4",createdAt:new Date(),updatedAt:new Date()})`);
  return { sessionId, token, recId };
}

function dropFixture(f: { sessionId: string; recId: string }): void {
  mongo(`const s=ObjectId("${f.sessionId}"); db.tracks.deleteMany({recordingId:ObjectId("${f.recId}")}); db.recordings.deleteMany({_id:ObjectId("${f.recId}")}); db.registrants.deleteMany({sessionId:s}); db.webinars.deleteMany({sessionId:s}); db.streamruns.deleteMany({sessionId:"${f.sessionId}"}); db.sessions.deleteOne({_id:s});`);
}

async function staffAct(staff: Page, label: string, note: string): Promise<void> {
  await staff.getByRole('button', { name: label, exact: true }).click();
  await staff.getByLabel(`Note for ${label}`).fill(note);
  await staff.getByRole('button', { name: label, exact: true }).click();
}

test('a viewer reports a replay, staff take it down, the owner is emailed, the page is 410', async ({ page, browser }) => {
  test.setTimeout(240_000);
  const stamp = Date.now();
  await signIn(page);
  await page.goto('/dashboard');
  const f = await replayFixture(page, stamp);
  const viewer = await (await browser.newContext({ ignoreHTTPSErrors: true, storageState: SIGNED_OUT })).newPage();
  const staff = await staffPage(browser);
  try {
    await viewer.goto(`/watch/${f.token}`);
    await expect(viewer.getByLabel('Replay')).toBeVisible({ timeout: 60_000 });
    await viewer.getByRole('button', { name: 'Report' }).click();
    await viewer.getByLabel(/Harassment or bullying/).check();
    await viewer.getByLabel(/^Details/).fill(`Insults a guest at 2:10 (${stamp})`);
    await viewer.getByRole('button', { name: 'Send report' }).click();
    await expect(viewer.getByText('Thanks for telling us', { exact: false })).toBeVisible();
    const reportId = mongo(`print(db.trustreports.findOne({details:/${stamp}/})._id.toString())`);
    expect(mongo(`print(JSON.stringify(db.trustreports.findOne({_id:ObjectId("${reportId}")})).includes("${f.token}"))`)).toBe('false');

    await staff.goto('/admin');
    await staff.getByRole('tab', { name: 'Reports' }).click();
    await staff.getByTestId(`report-row-${reportId}`).click();
    await expect(staff.getByTestId('admin-report')).toContainText('E2E reported show');
    const before = outbox(E2E.email).length;
    await staffAct(staff, 'Take down', 'Harassment confirmed');
    await expect(staff.getByTestId('admin-report')).toContainText('taken down');

    await expect.poll(() => outbox(E2E.email).length, { timeout: 30_000 }).toBeGreaterThan(before);
    const mail = outbox(E2E.email).slice(-1)[0];
    expect(mail.subject).toContain('We took down');
    expect(mail.text).toContain('Ask us to look again');
    expect((await viewer.request.get(`${API}/api/webinars/watch/${f.token}`)).status()).toBe(410);
    expect((await viewer.request.get(`${API}/api/webinars/watch/${f.token}/replay?json=1`)).status()).toBe(410);
    await viewer.reload();
    await expect(viewer.getByText('This content is no longer available.')).toBeVisible({ timeout: 60_000 });
    expect(mongo(`print(db.staffaudits.countDocuments({action:"report.takedown",ref:{kind:"report",id:"${reportId}"}}))`)).toBe('1');
  } finally {
    mongo(`db.trustreports.deleteMany({details:/${stamp}/})`);
    dropFixture(f);
    await viewer.context().close();
    await staff.context().close();
  }
});

test('staff suspend an account: no sign-in, no posting, post held; unsuspend brings it back', async ({ browser }) => {
  test.setTimeout(240_000);
  const email = `e2e-suspend-${Date.now()}@test.local`;
  const uid = mongo(`print(db.users.insertOne({email:"${email}",name:"E2E Suspendee",password:"${E2E_PRODUCER_HASH}",provider:"local",emailVerified:true,tokenVersion:0,plan:"free",createdAt:new Date(),updatedAt:new Date()}).insertedId.toString())`);
  const postId = mongo(`print(db.socialposts.insertOne({userId:ObjectId("${uid}"),workspaceId:ObjectId(),accountId:ObjectId(),platform:"youtube",accountName:"Ch",status:"scheduled",scheduledAt:new Date(Date.now()+86400000),source:{kind:"clip",id:ObjectId()},attempts:0,jobSeq:0,createdAt:new Date(),updatedAt:new Date()}).insertedId.toString())`);
  const user = await signInAs(browser, email, 'TestPass123');
  const staff = await staffPage(browser);
  try {
    expect((await api(user, 'GET', '/api/auth/me', undefined, false)).status).toBe(200);
    await staff.goto('/admin');
    await staff.getByLabel('Find a person').fill(email);
    await staff.getByLabel('Find a person').press('Enter');
    await staff.getByTestId(`person-${uid}`).click();
    await staffAct(staff, 'Suspend', 'E2E: spam account');
    await expect(staff.getByTestId('admin-person')).toContainText('Suspended', { timeout: 30_000 });

    const post = await api(user, 'POST', '/api/projects', { name: 'Should not be made' }, false);
    expect(post.status).toBe(401);
    expect(mongo(`print(db.socialposts.findOne({_id:ObjectId("${postId}")}).hold)`)).toBe('suspended');
    const again = await (await browser.newContext({ ignoreHTTPSErrors: true, storageState: SIGNED_OUT })).newPage();
    await again.goto('/signin');
    await again.getByPlaceholder('you@example.com').fill(email);
    await again.getByPlaceholder('Enter your password').fill('TestPass123');
    await again.getByPlaceholder('Enter your password').press('Enter');
    await expect(again.getByText('This account is paused', { exact: false })).toBeVisible({ timeout: 30_000 });

    await staff.getByRole('button', { name: 'Unsuspend' }).click();
    await staff.getByRole('button', { name: 'Unsuspend' }).click();
    await expect(staff.getByTestId('admin-person')).not.toContainText('Suspended', { timeout: 30_000 });
    expect(mongo(`print(db.socialposts.findOne({_id:ObjectId("${postId}")}).hold === undefined)`)).toBe('true');
    const back = await signInAs(browser, email, 'TestPass123');
    expect((await api(back, 'GET', '/api/auth/me', undefined, false)).status).toBe(200);
    await again.context().close();
    await back.context().close();
  } finally {
    mongo(`db.socialposts.deleteOne({_id:ObjectId("${postId}")}); db.workspaces.deleteMany({ownerId:ObjectId("${uid}")}); db.users.deleteOne({_id:ObjectId("${uid}")})`);
    await user.context().close();
    await staff.context().close();
  }
});

test('view as user is read only, bannered, and ends back in the console', async ({ browser }) => {
  test.setTimeout(180_000);
  const staff = await staffPage(browser);
  const host = mongo(`print(db.users.findOne({email:"${E2E.email}"})._id.toString())`);
  try {
    await staff.goto(`/admin?user=${host}`);
    await expect(staff.getByTestId('admin-person')).toContainText(E2E.email, { timeout: 30_000 });
    await staff.getByRole('button', { name: 'View as user' }).click();
    await staff.getByRole('button', { name: 'Start read-only view' }).click();
    await staff.waitForURL(/\/dashboard/);
    const banner = staff.getByTestId('view-as-banner');
    await expect(banner).toContainText('Viewing as', { timeout: 30_000 });
    await expect(banner).toContainText('Read only');
    const me = await api(staff, 'GET', '/api/auth/me', undefined, false);
    expect((me.json.data as { user: { email: string } }).user.email).toBe(E2E.email);
    for (const [m, u] of [['POST', '/api/projects'], ['PATCH', '/api/user/profile'], ['DELETE', `/api/projects/${host}`], ['POST', '/api/trust/reports']] as const) {
      const r = await api(staff, m, u, { name: 'x' }, false);
      expect(r.status, `${m} ${u}`).toBe(403);
      expect(r.json.code).toBe('view-as-read-only');
    }
    expect((await api(staff, 'GET', '/api/admin/me', undefined, false)).status).toBe(403);
    await banner.getByRole('button', { name: 'End view' }).click();
    await staff.waitForURL(/\/admin/);
    await expect(staff.getByTestId('view-as-banner')).toHaveCount(0);
    expect((await api(staff, 'GET', '/api/admin/me', undefined, false)).status).toBe(200);
    expect(Number(mongo(`print(db.staffaudits.countDocuments({action:{$in:["user.view-as","user.view-as-end"]},userId:ObjectId("${host}")}))`))).toBeGreaterThanOrEqual(2);
  } finally {
    await staff.context().close();
  }
});

test('a DMCA notice, the takedown, then the owner\'s counter-notice', async ({ page, browser }) => {
  test.setTimeout(240_000);
  const stamp = Date.now();
  await signIn(page);
  await page.goto('/dashboard');
  const f = await replayFixture(page, stamp);
  const claimant = `claimant-${stamp}@example.test`;
  const c = await (await browser.newContext({ ignoreHTTPSErrors: true, storageState: SIGNED_OUT })).newPage();
  const staff = await staffPage(browser);
  try {
    await c.goto('/dmca');
    await c.getByLabel('Full legal name', { exact: true }).fill('Ada Claimant');
    await c.getByLabel('Postal address').fill('1 Rights Road, London');
    await c.getByLabel('Phone').fill('+44 20 7946 0000');
    await c.getByLabel('Email').fill(claimant);
    await c.getByLabel(/The copyrighted work/).fill(`My film "Engines" (${stamp})`);
    await c.getByLabel(/Where it is on Cue/).fill(`https://localhost:3000/watch/${f.token}`);
    await c.getByText(/I have a good faith belief/).click();
    await c.getByText(/The information in this notice is accurate/).click();
    await c.getByLabel(/^Signature/).fill('Ada Claimant');
    await c.getByRole('button', { name: 'Send notice' }).click();
    await expect(c.getByText('Copyright notice received')).toBeVisible();
    const caseId = mongo(`print(db.dmcacases.findOne({work:/${stamp}/})._id.toString())`);

    await staff.goto('/admin');
    await staff.getByRole('tab', { name: 'Copyright' }).click();
    await staff.getByTestId(`dmca-row-${caseId}`).click();
    await expect(staff.getByTestId('admin-dmca')).toContainText('webinar: E2E reported show');
    await staffAct(staff, 'Take down', 'Valid notice');
    await expect(staff.getByTestId('admin-dmca')).toContainText('strike', { timeout: 30_000 });
    expect((await c.request.get(`${API}/api/webinars/watch/${f.token}`)).status()).toBe(410);
    await expect.poll(() => outbox(E2E.email).some((m) => m.subject.includes('We took down') && (m.text ?? '').includes(`/dmca/counter/${caseId}`)), { timeout: 30_000 }).toBe(true);

    await page.goto(`/dmca/counter/${caseId}`);
    await expect(page.getByText('Ada Claimant')).toBeVisible({ timeout: 30_000 });
    await page.getByLabel('Full legal name', { exact: true }).fill('E2E Test Host');
    await page.getByLabel('Postal address').fill('2 Main Street, Springfield');
    await page.getByLabel('Phone').fill('+1 555 0100');
    await page.getByLabel('Email').fill(E2E.email);
    await page.getByLabel('Why the removal was a mistake').fill('This is my own film; I hold the rights.');
    await page.getByText(/I swear, under penalty of perjury/).click();
    await page.getByText(/I consent to the jurisdiction/).click();
    await page.getByLabel(/^Signature/).fill('E2E Test Host');
    await page.getByRole('button', { name: 'Send counter-notice' }).click();
    await expect(page.getByText('Counter-notice sent', { exact: false })).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => outbox(claimant).some((m) => m.subject.includes('counter-notice')), { timeout: 30_000 }).toBe(true);
    expect(mongo(`print(db.dmcacases.findOne({_id:ObjectId("${caseId}")}).status)`)).toBe('countered');
    const early = await api(staff, 'POST', `/api/admin/dmca/${caseId}/restore`, { note: 'too early' }, false);
    expect(early.status).toBe(409);
  } finally {
    mongo(`db.dmcacases.deleteMany({work:/${stamp}/})`);
    dropFixture(f);
    await c.context().close();
    await staff.context().close();
  }
});
