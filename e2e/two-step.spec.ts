import { test, expect, type Page } from './support/test';
import { E2E_PRODUCER, E2E_PRODUCER_HASH, mongo, newPerson } from './support/helpers';
import { totp } from './support/totp';

/**
 * Two-step sign-in end to end (backend services/twoStep/, Settings > Sign-in
 * & security, /signin/two-step):
 * - set it up with a code from an authenticator (e2e/support/totp.ts, written
 *   from RFC 6238), save the recovery codes, sign out, sign in needing the
 *   code, sign in with a recovery code, and wrong codes are limited (the
 *   waiting sign-in ends after 5, the next try is 429);
 * - a workspace owner turns on "Require two-step for all members": a member
 *   without it sees the note and loses the team's work until they turn it on.
 * Accounts end in @twostep-e2e.cue.dev and are deleted at the end.
 */

const API = process.env.E2E_API_URL ?? 'https://localhost:8000';
const DOMAIN = 'twostep-e2e.cue.dev';
const PASSWORD = E2E_PRODUCER.password;

function makeAccount(tag: string): string {
  const email = `${tag}-${Date.now()}@${DOMAIN}`;
  mongo(`db.users.insertOne({name:"${tag} Tester",email:"${email}",password:"${E2E_PRODUCER_HASH}",provider:"local",emailVerified:true,tokenVersion:0,plan:"free",createdAt:new Date(),updatedAt:new Date()})`);
  return email;
}

async function signInAs(page: Page, email: string): Promise<void> {
  await page.goto('/signin');
  await page.getByPlaceholder('you@example.com').fill(email);
  await page.getByPlaceholder('Enter your password').fill(PASSWORD);
  await page.getByPlaceholder('Enter your password').press('Enter');
}

/**
 * Leaves the app before its cookies go: a dashboard page still open when they are cleared gets a 401
 * on its next call and sends itself to /signin?expired=true (lib/auth/session.ts endSession), which
 * aborted the next page.goto('/signin') whenever it landed first.
 */
async function signOut(page: Page): Promise<void> {
  await page.evaluate(() => localStorage.clear());
  await page.goto('about:blank');
  await page.context().clearCookies();
}

async function call(page: Page, method: string, url: string, body?: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
  return page.evaluate(async ({ api, method, url, body }) => {
    const r = await fetch(`${api}${url}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => ({})) as Record<string, unknown> };
  }, { api: API, method, url, body });
}

/** Settings > Sign-in & security > Set up, scan (read the key), one code, save the codes. */
async function setUpTwoStep(page: Page): Promise<{ secret: string; codes: string[] }> {
  await page.goto('/dashboard/settings?s=security');
  await page.getByTestId('two-step-set-up').click();
  const key = page.getByTestId('two-step-secret');
  await expect(key).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('img', { name: 'QR code for your authenticator app' })).toBeVisible();
  const secret = String(await key.getAttribute('data-secret'));
  await page.locator('#two-step-setup-code').fill(totp(secret));
  await page.getByRole('button', { name: 'Turn on' }).click();
  await expect(page.getByTestId('recovery-codes')).toBeVisible({ timeout: 20_000 });
  const codes = await page.getByTestId('recovery-code').allInnerTexts();
  expect(codes).toHaveLength(10);
  await expect(page.getByRole('button', { name: 'Done' })).toBeDisabled();
  await page.getByLabel('I saved these codes somewhere safe').check();
  await page.getByRole('button', { name: 'Done' }).click();
  // On: "Turn off", or a Required chip when a workspace requires it.
  await expect(page.getByText(/^On since /)).toBeVisible();
  return { secret, codes };
}

async function codePage(page: Page, email: string): Promise<void> {
  await signInAs(page, email);
  await page.waitForURL(/\/signin\/two-step/, { timeout: 30_000 });
  await expect(page.getByRole('heading', { name: 'Two-step sign-in' })).toBeVisible();
}

test.afterAll(() => {
  mongo(`const ids = db.users.find({email:/@${DOMAIN.replace(/\./g, '\\\\.')}$/}).toArray().map((u) => u._id); db.refreshtokens.deleteMany({userId:{$in:ids}}); db.twofactors.deleteMany({userId:{$in:ids}}); db.trusteddevices.deleteMany({userId:{$in:ids}}); db.twostepchallenges.deleteMany({userId:{$in:ids}}); db.signinevents.deleteMany({userId:{$in:ids}}); db.projects.deleteMany({userId:{$in:ids}}); db.workspaces.deleteMany({ownerId:{$in:ids}}); db.users.deleteMany({_id:{$in:ids}})`);
});

test('set up two-step, sign out, sign in with a code, with a recovery code; wrong codes are limited', async ({ browser }) => {
  const email = makeAccount('setup');
  const { ctx, page } = await newPerson(browser);
  await signInAs(page, email);
  await page.waitForURL((u) => u.pathname.startsWith('/dashboard'), { timeout: 60_000 });
  const { secret, codes } = await setUpTwoStep(page);

  await signOut(page);
  await codePage(page, email);
  // The code used to turn it on is spent: the next step's code signs in.
  await page.locator('#two-step-code').fill(totp(secret, 1));
  await page.getByRole('button', { name: 'Verify' }).click();
  await page.waitForURL((u) => u.pathname.startsWith('/dashboard'), { timeout: 60_000 });

  await signOut(page);
  await codePage(page, email);
  await page.getByRole('button', { name: 'Use a recovery code' }).click();
  await page.locator('#two-step-code').fill(codes[0]);
  await page.getByRole('button', { name: 'Verify' }).click();
  await page.waitForURL((u) => u.pathname.startsWith('/dashboard'), { timeout: 60_000 });
  await page.goto('/dashboard/settings?s=security');
  await expect(page.getByText('9 of 10 left.', { exact: false })).toBeVisible({ timeout: 20_000 });

  await signOut(page);
  await codePage(page, email);
  for (let i = 0; i < 4; i++) {
    await page.locator('#two-step-code').fill('000000');
    await page.getByRole('button', { name: 'Verify' }).click();
    await expect(page.locator('#two-step-error')).toContainText('did not work');
  }
  await page.locator('#two-step-code').fill('000000');
  await page.getByRole('button', { name: 'Verify' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in again' })).toBeVisible();
  const sixth = await page.request.post(`${API}/api/auth/two-step/verify`, { data: { code: totp(secret, 1) } });
  expect(sixth.status()).toBe(429);
  await ctx.close();
});

test('a workspace that requires two-step shuts out a member until they turn it on', async ({ browser }) => {
  const ownerEmail = makeAccount('owner');
  const memberEmail = makeAccount('member');
  const { ctx: oc, page: owner } = await newPerson(browser);
  await signInAs(owner, ownerEmail);
  await owner.waitForURL((u) => u.pathname.startsWith('/dashboard'), { timeout: 60_000 });
  await setUpTwoStep(owner);
  const team = `2FA Team ${Date.now()}`;
  expect((await call(owner, 'POST', '/api/workspaces', { name: team })).status).toBe(201);
  const ids = JSON.parse(mongo(`const ws = db.workspaces.findOne({name:"${team}"}); const m = db.users.findOne({email:"${memberEmail}"}); db.workspaces.updateOne({_id:ws._id},{$push:{members:{userId:m._id,role:"editor",joinedAt:new Date()}}}); db.users.updateOne({_id:m._id},{$set:{currentWorkspaceId:ws._id}}); const p = db.projects.insertOne({userId:ws.ownerId,workspaceId:ws._id,name:"Team show",createdAt:new Date(),updatedAt:new Date()}); print(JSON.stringify({ws:String(ws._id),project:String(p.insertedId)}))`)) as { ws: string; project: string };

  await owner.goto('/dashboard/settings?s=team');
  const rule = owner.getByRole('switch', { name: 'Require two-step for all members' });
  await expect(rule).toHaveAttribute('aria-checked', 'false', { timeout: 30_000 });
  await rule.click();
  await expect(rule).toHaveAttribute('aria-checked', 'true');

  const { ctx: mc, page: member } = await newPerson(browser);
  await signInAs(member, memberEmail);
  await member.waitForURL((u) => u.pathname.startsWith('/dashboard'), { timeout: 60_000 });
  await expect(member.getByTestId('two-step-required-note')).toContainText(team, { timeout: 30_000 });
  expect((await call(member, 'GET', `/api/projects/${ids.project}/activity`)).status).toBeGreaterThanOrEqual(403);
  expect((await call(member, 'GET', `/api/workspaces/${ids.ws}/members`)).body.code).toBe('two-step-required');

  await setUpTwoStep(member);
  await member.reload();
  await expect(member.getByTestId('two-step-required-note')).toHaveCount(0, { timeout: 30_000 });
  await expect.poll(async () => (await call(member, 'GET', `/api/projects/${ids.project}/activity`)).status, { timeout: 45_000 }).toBe(200);
  await oc.close();
  await mc.close();
});
