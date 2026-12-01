import fs from 'node:fs';
import path from 'node:path';
import { test, expect, type Page } from './support/test';
import { E2E_PRODUCER, mongo, newPerson } from './support/helpers';

/**
 * Auth flows end to end (docs/AUTH_FLOWS.md): sign up, open the verification
 * link from the outbox, sign in; sign up again with the same address (same
 * answer, "already have an account" email); reset the password through the
 * outbox link (single use, signs out other devices); an expired link shows
 * its own state; a sign-in `redirect` to another site is refused; the page
 * asked for survives sign up -> verify -> sign in; linked identities are
 * migrated, listed and unlinked (never the last way in); an OAuth-only account
 * adds a password once; provider buttons follow the server keys and the Google
 * nonce cookie. Real Google/GitHub sign-ins need real credentials and are not
 * driven here.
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
  await expect(page.getByRole('alert').filter({ hasText: /wrong email or password/i })).toBeVisible();
  await signInAs(page, email, PASSWORD);
  await expect(page.getByRole('alert').filter({ hasText: /verify your email/i })).toBeVisible();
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

/** An API call as the signed-in person on this page (bearer token from the page, cookies included). */
async function callApi(page: Page, method: string, apiPath: string, body?: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
  return page.evaluate(async ([api, m, p, b]) => {
    const r = await fetch(`${api}${p}`, {
      method: m, credentials: 'include',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` },
      body: b === undefined ? undefined : JSON.stringify(b),
    });
    return { status: r.status, body: (await r.json().catch(() => ({}))) as Record<string, unknown> };
  }, [API, method, apiPath, body] as const);
}

const SEEDED_HASH = '$2b$12$MkJrpgiOOKbevL2TPoesDuG3sAjR3Fjrz1zXIb.Kd6s04LsTbnWBG';

/** A verified account whose password is the e2e producer's (same seeded hash as above). */
function seedAccount(email: string, extra: string): void {
  mongo(`db.users.insertOne({name:"Methods Tester",email:"${email}",password:"${SEEDED_HASH}",provider:"local",emailVerified:true,tokenVersion:0,plan:"free",createdAt:new Date(),updatedAt:new Date(),${extra}})`);
}

test('the page asked for survives sign up, the verification link and sign in', async ({ browser }) => {
  const { ctx, page } = await newPerson(browser);
  const email = freshEmail('keep-redirect');
  const target = '/dashboard/settings?s=security';
  const before = outbox(email).length;
  await page.goto(`/signup?redirect=${encodeURIComponent(target)}`);
  await page.locator('#fullName').fill('Auth Tester');
  await page.locator('#email').fill(email);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#confirmPassword').fill(PASSWORD);
  await page.locator('input[name="agreeToTerms"]').check();
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.waitForURL((u) => u.pathname === '/verify-email' && u.searchParams.get('redirect') === target, { timeout: 30_000 });
  // The link itself carries only the token; the page is kept with it on the server.
  const verifyPath = linkIn(await nextMail(email, before), '/verify/');
  expect(verifyPath).not.toContain('redirect');

  await ctx.clearCookies();
  await page.goto(verifyPath);
  await expect(page.getByRole('heading', { name: 'Email verified' })).toBeVisible({ timeout: 30_000 });
  // The link also signs this browser in (backend verifyEmail), so /signin may pass straight on to the page.
  const atTarget = (u: URL) => u.pathname === '/dashboard/settings' && u.searchParams.get('s') === 'security';
  await page.waitForURL((u) => atTarget(u) || (u.pathname === '/signin' && u.searchParams.get('redirect') === target), { timeout: 30_000 });
  if (!atTarget(new URL(page.url()))) {
    const field = page.getByPlaceholder('you@example.com');
    await Promise.race([field.waitFor({ timeout: 15_000 }), page.waitForURL(atTarget, { timeout: 15_000 })]).catch(() => undefined);
    if (!atTarget(new URL(page.url()))) {
      await field.fill(email);
      await page.getByPlaceholder('Enter your password').fill(PASSWORD);
      await page.getByPlaceholder('Enter your password').press('Enter');
    }
  }
  await page.waitForURL((u) => u.pathname === '/dashboard/settings' && u.searchParams.get('s') === 'security', { timeout: 60_000 });
  await ctx.close();
});

test('linked identities: an old single Google pair is migrated, listed and unlinked with the password', async ({ browser }) => {
  const email = freshEmail('unlink');
  seedAccount(email, 'provider:"google",providerId:"g-e2e-1"');
  const { ctx, page } = await newPerson(browser);
  await signInAs(page, email, E2E_PRODUCER.password);
  await page.waitForURL((u) => u.pathname.startsWith('/dashboard'), { timeout: 60_000 });

  const listed = await callApi(page, 'GET', '/api/auth/sign-in-methods');
  const data = listed.body.data as { password: boolean; identities: Array<{ provider: string; providerId: string }> };
  expect(data.password).toBe(true);
  expect(data.identities.map((i) => `${i.provider}:${i.providerId}`)).toEqual(['google:g-e2e-1']);
  expect(mongo(`db.users.findOne({email:"${email}"}).identities.length`)).toBe('1');

  await page.goto('/dashboard/settings?s=account');
  await expect(page.getByText('Email and password')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Unlink' })).toBeVisible();

  const wrong = await callApi(page, 'DELETE', '/api/auth/identities/google/g-e2e-1', { password: 'Not-The-Pass-1' });
  expect(wrong.status).toBe(403);
  expect(wrong.body.reauth).toBe('password');
  const before = outbox(email).length;
  const done = await callApi(page, 'DELETE', '/api/auth/identities/google/g-e2e-1', { password: E2E_PRODUCER.password });
  expect(done.status).toBe(200);
  expect((await nextMail(email, before)).subject).toMatch(/Google sign-in removed/i);
  const missing = await callApi(page, 'DELETE', '/api/auth/identities/google/g-e2e-1', { password: E2E_PRODUCER.password });
  expect(missing.status).toBe(404);
  await ctx.close();
});

test('the last way in cannot be unlinked; an OAuth-only account adds a password once', async ({ browser }) => {
  const email = freshEmail('last-method');
  seedAccount(email, 'identities:[{provider:"github",providerId:"gh-e2e-1",email:"x@example.test",linkedAt:new Date()}]');
  const { ctx, page } = await newPerson(browser);
  await signInAs(page, email, E2E_PRODUCER.password);
  await page.waitForURL((u) => u.pathname.startsWith('/dashboard'), { timeout: 60_000 });
  // Now the account has only GitHub (the fresh sign-in still counts as recent).
  mongo(`db.users.updateOne({email:"${email}"},{$unset:{password:1}})`);

  const last = await callApi(page, 'DELETE', '/api/auth/identities/github/gh-e2e-1');
  expect(last.status).toBe(409);
  expect(last.body.reason).toBe('last-method');

  const weak = await callApi(page, 'POST', '/api/auth/password', { password: 'short' });
  expect(weak.status).toBe(400);
  const before = outbox(email).length;
  const added = await callApi(page, 'POST', '/api/auth/password', { password: NEW_PASSWORD });
  expect(added.status).toBe(200);
  expect((await nextMail(email, before)).subject).toMatch(/password was added/i);
  const again = await callApi(page, 'POST', '/api/auth/password', { password: NEW_PASSWORD });
  expect(again.status).toBe(409);

  // With a password, GitHub may go now.
  const unlinked = await callApi(page, 'DELETE', '/api/auth/identities/github/gh-e2e-1', { password: NEW_PASSWORD });
  expect(unlinked.status).toBe(200);
  await ctx.close();
});

test('provider buttons follow the server keys; the Google nonce lives in an HTTP-only cookie', async ({ browser }) => {
  const { ctx, page } = await newPerson(browser);
  await page.goto('/signin');
  const providers = (await callApi(page, 'GET', '/api/oauth/providers')).body.data as { google: boolean; github: boolean };
  const github = page.getByRole('button', { name: 'Continue with GitHub' });
  if (providers.github) await expect(github).toBeVisible({ timeout: 30_000 });
  else await expect(github).toHaveCount(0);

  const nonce = await callApi(page, 'GET', '/api/oauth/google/nonce');
  expect(nonce.status).toBe(providers.google ? 200 : 503);
  // The nonce cookie is scoped to /api/oauth.
  const cookies = await ctx.cookies(`${API}/api/oauth/google`);
  expect(cookies.some((c) => c.name === 'gNonce' && c.httpOnly)).toBe(providers.google);
  await ctx.close();
});
