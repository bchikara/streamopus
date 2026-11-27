import fs from 'node:fs';
import path from 'node:path';
import { test, expect, type Page } from './support/test';
import { E2E_PRODUCER, mongo, newPerson } from './support/helpers';

/**
 * Auth flows end to end (docs/AUTH_FLOWS.md): sign up, open the verification
 * link from the outbox, sign in; sign up again with the same address (same
 * answer, "already have an account" email); reset the password through the
 * outbox link (single use, signs out other devices); an expired link shows
 * its own state; a sign-in `redirect` to another site is refused.
 *
 * The backend MUST run with EMAIL_MODE=outbox (e2e/README.md); checked first.
 * Every account it makes ends in @auth-e2e.cue.dev and is deleted at the end.
 */

const API = process.env.E2E_API_URL ?? 'https://localhost:8000';
const OUTBOX = process.env.E2E_OUTBOX_DIR ?? path.resolve(__dirname, '../backend/.outbox');
const DOMAIN = 'auth-e2e.cue.dev';
const PASSWORD = 'Tape-Deck-42';
const NEW_PASSWORD = 'Reel-To-Reel-77';

interface Mail { to: string; subject: string; text?: string; html: string }

function outbox(to: string): Mail[] {
  if (!fs.existsSync(OUTBOX)) return [];
  return fs.readdirSync(OUTBOX).filter((f) => f.endsWith('.json')).sort()
    .map((f) => JSON.parse(fs.readFileSync(path.join(OUTBOX, f), 'utf8')) as Mail)
    .filter((m) => m.to.toLowerCase() === to.toLowerCase());
}

async function nextMail(to: string, before: number): Promise<Mail> {
  await expect.poll(() => outbox(to).length, { timeout: 30_000 }).toBeGreaterThan(before);
  const all = outbox(to);
  return all[all.length - 1];
}

/** The app path of the first link to this site in a mail (verify, reset). */
function linkIn(mail: Mail, pathStart: string): string {
  const body = `${mail.text ?? ''}\n${mail.html}`;
  const match = body.match(new RegExp(`https?://[^\\s"'<>]+(${pathStart.replace(/\//g, '\\/')}[^\\s"'<>]*)`));
  if (!match) throw new Error(`No ${pathStart} link in "${mail.subject}"`);
  return match[1].replace(/&amp;/g, '&');
}

const freshEmail = (tag: string) => `${tag}-${Date.now()}@${DOMAIN}`;

async function signUp(page: Page, email: string): Promise<void> {
  await page.goto('/signup');
  await page.locator('#fullName').fill('Auth Tester');
  await page.locator('#email').fill(email);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#confirmPassword').fill(PASSWORD);
  await page.locator('input[name="agreeToTerms"]').check();
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.waitForURL(/\/verify-email/, { timeout: 30_000 });
}

async function signInAs(page: Page, email: string, password: string, query = ''): Promise<void> {
  await page.goto(`/signin${query}`);
  await page.getByPlaceholder('you@example.com').fill(email);
  await page.getByPlaceholder('Enter your password').fill(password);
  await page.getByPlaceholder('Enter your password').press('Enter');
}

test.beforeAll(async () => {
  const prev = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; // the local API uses the dev certificate
  try {
    const live = (await (await fetch(`${API}/health/live`)).json()) as { emailOutbox?: boolean };
    if (!live.emailOutbox) throw new Error('The backend is sending real email. Restart it with EMAIL_MODE=outbox (e2e/README.md) before running auth-flows.spec.ts.');
  } finally {
    if (prev === undefined) delete process.env.NODE_TLS_REJECT_UNAUTHORIZED; else process.env.NODE_TLS_REJECT_UNAUTHORIZED = prev;
  }
});

test.afterAll(() => {
  mongo(`const ids = db.users.find({email:/@${DOMAIN.replace(/\./g, '\\\\.')}$/}).toArray().map((u) => u._id); db.refreshtokens.deleteMany({userId:{$in:ids}}); db.workspaces.deleteMany({ownerId:{$in:ids}}); db.users.deleteMany({_id:{$in:ids}})`);
});

test('sign up, verify from the outbox, sign in; signing up again reveals nothing', async ({ browser }) => {
  const { ctx, page } = await newPerson(browser);
  const email = freshEmail('signup');
  const before = outbox(email).length;
  await signUp(page, email);
  const verify = await nextMail(email, before);
  const verifyPath = linkIn(verify, '/verify/');

  // Unverified: the right password says "verify first" and offers a new link; a wrong one is the generic failure.
  await signInAs(page, email, 'Wrong-Pass-11');
  await expect(page.getByRole('alert')).toContainText(/wrong email or password/i);
  await signInAs(page, email, PASSWORD);
  await expect(page.getByRole('alert')).toContainText(/verify your email/i);
  await expect(page.getByRole('link', { name: 'Send a new link' })).toBeVisible();

  await page.goto(verifyPath);
  await expect(page.getByRole('heading', { name: 'Email verified' })).toBeVisible({ timeout: 30_000 });
  // Single use: the same link again is refused.
  await page.goto(verifyPath);
  await expect(page.getByRole('heading', { name: 'This link did not work' })).toBeVisible({ timeout: 30_000 });

  await ctx.clearCookies();
  await signInAs(page, email, PASSWORD);
  await page.waitForURL((u) => u.pathname.startsWith('/dashboard'), { timeout: 60_000 });

  // Same address again: the same "check your email" path, and the mailbox gets an "already have an account" note.
  const { ctx: other, page: second } = await newPerson(browser);
  const mailsBefore = outbox(email).length;
  await signUp(second, email);
  const note = await nextMail(email, mailsBefore);
  expect(note.subject).toMatch(/already have a Cue account/i);
  await other.close();
  await ctx.close();
});

test('reset the password through the outbox; the link works once and other devices are signed out', async ({ browser }) => {
  const email = freshEmail('reset');
  mongo(`db.users.insertOne({name:"Reset Tester",email:"${email}",password:"$2b$12$MkJrpgiOOKbevL2TPoesDuG3sAjR3Fjrz1zXIb.Kd6s04LsTbnWBG",provider:"local",emailVerified:true,tokenVersion:0,plan:"free",createdAt:new Date(),updatedAt:new Date()})`);
  const { ctx: elsewhere, page: device } = await newPerson(browser);
  // The seeded hash is the e2e producer's password: sign in with it on a second device first.
  const seededPassword = E2E_PRODUCER.password;
  await signInAs(device, email, seededPassword);
  await device.waitForURL((u) => u.pathname.startsWith('/dashboard'), { timeout: 60_000 });

  const { ctx, page } = await newPerson(browser);
  await page.goto('/forgot-password');
  const before = outbox(email).length;
  await page.getByPlaceholder('you@example.com').fill(email);
  await page.getByPlaceholder('you@example.com').press('Enter');
  const mail = await nextMail(email, before);
  const resetPath = linkIn(mail, '/reset-password');

  await page.goto(resetPath);
  await page.locator('#password').fill(NEW_PASSWORD);
  await page.locator('#confirmPassword').fill(NEW_PASSWORD);
  await page.getByRole('button', { name: 'Reset password' }).click();
  await page.waitForURL(/\/signin/, { timeout: 30_000 });
  await expect.poll(() => outbox(email).some((m) => /password was changed/i.test(m.subject)), { timeout: 30_000 }).toBe(true);

  // Used link: the page shows the expired state, not the form.
  await page.goto(resetPath);
  await page.locator('#password').fill(`${NEW_PASSWORD}x`);
  await page.locator('#confirmPassword').fill(`${NEW_PASSWORD}x`);
  await page.getByRole('button', { name: 'Reset password' }).click();
  await expect(page.getByRole('heading', { name: 'This link did not work' })).toBeVisible({ timeout: 30_000 });

  // The other device's sign-in is over.
  const me = await device.evaluate(async (api) => (await fetch(`${api}/api/auth/me`, { credentials: 'include', headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } })).status, API);
  expect(me).toBe(401);

  await signInAs(page, email, NEW_PASSWORD);
  await page.waitForURL((u) => u.pathname.startsWith('/dashboard'), { timeout: 60_000 });
  await ctx.close();
  await elsewhere.close();
});

test('an expired verification link shows its own state with a way to get a new one', async ({ browser }) => {
  const { ctx, page } = await newPerson(browser);
  const email = freshEmail('expired');
  const before = outbox(email).length;
  await signUp(page, email);
  const verifyPath = linkIn(await nextMail(email, before), '/verify/');
  mongo(`db.users.updateOne({email:"${email}"},{$set:{emailVerificationExpires:new Date(Date.now() - 60000)}})`);
  await page.goto(verifyPath);
  await expect(page.getByRole('heading', { name: 'This link did not work' })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('link', { name: 'Send a new link' })).toBeVisible();
  await ctx.close();
});

test('a sign-in redirect to another site is refused', async ({ browser }) => {
  const email = freshEmail('redirect');
  mongo(`db.users.insertOne({name:"Redirect Tester",email:"${email}",password:"$2b$12$MkJrpgiOOKbevL2TPoesDuG3sAjR3Fjrz1zXIb.Kd6s04LsTbnWBG",provider:"local",emailVerified:true,tokenVersion:0,plan:"free",createdAt:new Date(),updatedAt:new Date()})`);
  const password = E2E_PRODUCER.password;
  for (const evil of ['https://evil.example/', '//evil.example', '/\\evil.example', '/%09/evil.example']) {
    const { ctx, page } = await newPerson(browser);
    await signInAs(page, email, password, `?redirect=${encodeURIComponent(evil)}`);
    await page.waitForURL((u) => u.pathname.startsWith('/dashboard'), { timeout: 60_000 });
    expect(page.url()).not.toContain('evil.example');
    await ctx.close();
  }
  // A same-site path is honoured.
  const { ctx, page } = await newPerson(browser);
  await signInAs(page, email, password, `?redirect=${encodeURIComponent('/dashboard/settings?s=security')}`);
  await page.waitForURL((u) => u.pathname === '/dashboard/settings' && u.searchParams.get('s') === 'security', { timeout: 60_000 });
  await ctx.close();
});
