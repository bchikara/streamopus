import fs from 'node:fs';
import { test, expect, type Page } from './support/test';
import { E2E_PRODUCER, E2E_PRODUCER_HASH, mongo, newPerson } from './support/helpers';

/**
 * Team trust end to end (adv-audit-logs, adv-sso), against a stack whose API
 * runs with SSO_FAKE_IDP=1 and SSO_FAKE_DNS=1 (never in production):
 * - an admin sees the audit line for a role change in Settings > Audit log
 *   and downloads it as CSV;
 * - the owner sets up single sign-on with the in-process fake OpenID
 *   provider, runs the test sign-in, verifies the domain through the fake DNS
 *   and turns SSO on; a new person signs in with "Sign in with SSO" and lands
 *   in the workspace with the default role;
 * - with "Require SSO" on, a member's password sign-in is refused with the
 *   way to SSO, while the owner's break-glass password still works.
 * Accounts end in @sso-e2e-<run>.dev and are deleted at the end.
 */

const API = process.env.E2E_API_URL ?? 'https://localhost:8000';
const RUN = Date.now().toString(36);
const DOMAIN = `sso-e2e-${RUN}.dev`;
const PASSWORD = E2E_PRODUCER.password;
const FAKE_ISSUER = 'https://fake-idp.cue.test';
const OWNER = `owner@${DOMAIN}`;
const ADMIN = `admin@${DOMAIN}`;
const EDITOR = `ed@${DOMAIN}`;
let wsId = '';
let editorId = '';

function makeUser(email: string, name: string): string {
  return mongo(`print(db.users.insertOne({name:"${name}",email:"${email}",password:"${E2E_PRODUCER_HASH}",provider:"local",emailVerified:true,tokenVersion:0,plan:"free",createdAt:new Date(),updatedAt:new Date()}).insertedId.toString())`);
}

async function signInAs(page: Page, email: string): Promise<void> {
  await page.goto('/signin');
  await page.getByPlaceholder('you@example.com').fill(email);
  await page.getByPlaceholder('Enter your password').fill(PASSWORD);
  await page.getByPlaceholder('Enter your password').press('Enter');
}

async function call(page: Page, method: string, url: string, body?: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
  return page.evaluate(async ({ api, method, url, body }) => {
    const r = await fetch(`${api}${url}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => ({})) as Record<string, unknown> };
  }, { api: API, method, url, body });
}

test.beforeAll(() => {
  const owner = makeUser(OWNER, 'Olive Owner');
  const admin = makeUser(ADMIN, 'Ada Admin');
  editorId = makeUser(EDITOR, 'Ed Editor');
  wsId = mongo(`print(db.workspaces.insertOne({name:"Acme ${RUN}",ownerId:ObjectId("${owner}"),members:[{userId:ObjectId("${owner}"),role:"owner",joinedAt:new Date()},{userId:ObjectId("${admin}"),role:"admin",joinedAt:new Date()},{userId:ObjectId("${editorId}"),role:"editor",joinedAt:new Date()}],settings:{},createdAt:new Date(),updatedAt:new Date()}).insertedId.toString())`);
  mongo(`db.users.updateMany({email:/@${DOMAIN.replace(/\./g, '\\.')}$/},{$set:{currentWorkspaceId:ObjectId("${wsId}")}})`);
});

test.afterAll(() => {
  const re = `/@${DOMAIN.replace(/\./g, '\\.')}$/`;
  mongo(`const ids = db.users.find({email:${re}}).toArray().map((u) => u._id); const ws = ObjectId("${wsId}");
    db.activities.deleteMany({workspaceId:ws}); db.ssoconnections.deleteMany({workspaceId:ws}); db.ssodomains.deleteMany({workspaceId:ws}); db.ssoidentities.deleteMany({workspaceId:ws}); db.ssoattempts.deleteMany({workspaceId:ws});
    db.workspaces.deleteMany({$or:[{_id:ws},{ownerId:{$in:ids}}]}); db.refreshtokens.deleteMany({userId:{$in:ids}}); db.signinevents.deleteMany({userId:{$in:ids}}); db.users.deleteMany({_id:{$in:ids}})`);
});

test('an admin sees the role change in the audit log and downloads it as CSV', async ({ browser }) => {
  const owner = await newPerson(browser);
  await signInAs(owner.page, OWNER);
  await owner.page.waitForURL((u) => !u.pathname.startsWith('/signin'), { timeout: 60_000 });
  expect((await call(owner.page, 'PATCH', `/api/workspaces/${wsId}/members/${editorId}`, { role: 'viewer' })).status).toBe(200);
  await call(owner.page, 'PATCH', `/api/workspaces/${wsId}/members/${editorId}`, { role: 'editor' });
  await owner.ctx.close();

  const admin = await newPerson(browser);
  await signInAs(admin.page, ADMIN);
  await admin.page.waitForURL((u) => !u.pathname.startsWith('/signin'), { timeout: 60_000 });
  await admin.page.goto('/dashboard/settings?s=audit');
  const log = admin.page.getByTestId('audit-log');
  await expect(log).toBeVisible({ timeout: 60_000 });
  const line = log.locator('[data-testid="activity-entry"][data-action="member.role_changed"]').first();
  await expect(line).toContainText('changed the role of Ed Editor');
  await expect(log.locator('[data-action="account.signed_in"]').first()).toBeVisible();
  await expect(log).toContainText('Your plan shows the last 7 days.');
  const [download] = await Promise.all([admin.page.waitForEvent('download'), admin.page.getByTestId('audit-export').click()]);
  const csv = fs.readFileSync(await download.path(), 'utf8');
  expect(download.suggestedFilename()).toMatch(/^cue-audit-.*\.csv$/);
  expect(csv).toContain('Time (UTC),Person,Action');
  expect(csv).toContain('member.role_changed');
  await admin.ctx.close();
});

async function setUpSso(page: Page): Promise<void> {
  await page.goto('/dashboard/settings?s=sso');
  await expect(page.getByTestId('sso-settings')).toBeVisible({ timeout: 60_000 });
  await page.getByRole('radio', { name: 'Other (OpenID Connect)' }).click();
  await page.getByTestId('sso-issuer').fill(FAKE_ISSUER);
  await page.getByTestId('sso-client-id').fill('cue-fake-client');
  await page.getByTestId('sso-client-secret').fill('cue-fake-secret');
  await page.getByTestId('sso-save').click();
  await expect(page.getByTestId('sso-test')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('sso-test').click();
  await page.waitForURL(/s=sso&tested=1/, { timeout: 60_000 });
  await expect(page.getByText(/^Worked on /)).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('sso-domain-input').fill(DOMAIN);
  await page.getByTestId('sso-add-domain').click();
  const value = await page.getByTestId('sso-txt-value').innerText();
  const r = await page.request.post(`${API}/api/dev/fake-dns`, { data: { name: `_cue-verification.${DOMAIN}`, value } });
  expect(r.ok()).toBe(true);
  await page.getByTestId('sso-verify').click();
  await expect(page.locator(`[data-domain="${DOMAIN}"]`)).toContainText('Verified');
  await page.getByRole('switch', { name: 'Single sign-on' }).click();
  await expect(page.getByRole('switch', { name: 'Single sign-on' })).toHaveAttribute('aria-checked', 'true');
}

test('the owner turns on SSO; a new person signs in through it and joins with the default role', async ({ browser }) => {
  const owner = await newPerson(browser);
  await signInAs(owner.page, OWNER);
  await owner.page.waitForURL((u) => !u.pathname.startsWith('/signin'), { timeout: 60_000 });
  await setUpSso(owner.page);
  await owner.ctx.close();

  const newbie = await newPerson(browser);
  await newbie.page.goto('/signin');
  await newbie.page.getByTestId('signin-sso').click();
  await newbie.page.getByTestId('sso-email').fill(`newbie@${DOMAIN}`);
  await newbie.page.getByTestId('sso-continue').click();
  await newbie.page.waitForURL(/\/dashboard/, { timeout: 90_000 });
  const role = mongo(`const u = db.users.findOne({email:"newbie@${DOMAIN}"}); const w = db.workspaces.findOne({_id:ObjectId("${wsId}")}); print(w.members.find((m) => String(m.userId) === String(u._id)).role + "," + String(u.currentWorkspaceId))`);
  expect(role).toBe(`viewer,${wsId}`);
  await newbie.ctx.close();
});

test('with Require SSO, a member\'s password sign-in is refused; the owner\'s break-glass password works', async ({ browser }) => {
  const owner = await newPerson(browser);
  await signInAs(owner.page, OWNER);
  await owner.page.waitForURL((u) => !u.pathname.startsWith('/signin'), { timeout: 60_000 });
  await owner.page.goto('/dashboard/settings?s=sso');
  const require = owner.page.getByRole('switch', { name: `Require SSO for ${DOMAIN}` });
  await expect(require).toBeEnabled({ timeout: 60_000 });
  await require.click();
  await expect(require).toHaveAttribute('aria-checked', 'true');
  await owner.ctx.close();

  const member = await newPerson(browser);
  await signInAs(member.page, EDITOR);
  await expect(member.page.getByText('Your organization requires single sign-on.')).toBeVisible({ timeout: 30_000 });
  await expect(member.page.getByTestId('signin-use-sso')).toBeVisible();
  await member.ctx.close();

  const glass = await newPerson(browser);
  await signInAs(glass.page, OWNER);
  await glass.page.waitForURL((u) => !u.pathname.startsWith('/signin'), { timeout: 60_000 });
  expect(mongo(`print(db.activities.countDocuments({workspaceId:ObjectId("${wsId}"),action:"account.signed_in",detail:/break-glass/}))`)).not.toBe('0');
  await glass.ctx.close();
});
