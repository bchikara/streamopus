import fs from 'node:fs';
import path from 'node:path';
import { test, expect, type BrowserContext, type Page } from './support/test';
import { mongo, newPerson } from './support/helpers';

/**
 * The sign-in cookie across hosts (COOKIE_DOMAIN; docs/DEPLOY.md section 5,
 * docs/security/COOKIE_DOMAIN_REVIEW.md). Run it two ways:
 *
 * - Two hosts, as in production (app.<domain> + api.<domain>): the API with
 *   COOKIE_DOMAIN=.cue.localhost, FRONTEND_URL=https://app.cue.localhost:<port>,
 *   PUBLIC_API_URL=https://api.cue.localhost:<port>; the web app with
 *   NEXT_PUBLIC_API_URL pointing at api.cue.localhost; then
 *   E2E_BASE_URL=https://app.cue.localhost:<port> E2E_API_URL=https://api.cue.localhost:<port>
 *   E2E_COOKIE_DOMAIN=cue.localhost. Chrome resolves *.localhost to this
 *   machine, so no /etc/hosts entry; the certificate needs those names.
 * - One host (local dev, CI): E2E_COOKIE_DOMAIN unset; the cookie stays host only.
 *
 * Sign up, verify through the outbox link (a sign-in held by the HTTP-only
 * cookie alone), reach the dashboard and the studio, reload both, sign out
 * from the account menu and find every page signed out; then a password
 * sign-in. At every step exactly one `accessToken` cookie exists, the API's.
 *
 * The backend MUST run with EMAIL_MODE=outbox (e2e/README.md).
 */

const API = process.env.E2E_API_URL ?? 'https://localhost:8000';
const OUTBOX = process.env.E2E_OUTBOX_DIR ?? path.resolve(__dirname, '../backend/.outbox');
const SHARED = (process.env.E2E_COOKIE_DOMAIN ?? '').replace(/^\./, '');
const DOMAIN = 'cookie-domain-e2e.cue.dev';
const PASSWORD = 'Tape-Deck-42';

interface Mail { to: string; subject: string; text?: string; html: string }

function outbox(to: string): Mail[] {
  if (!fs.existsSync(OUTBOX)) return [];
  return fs.readdirSync(OUTBOX).filter((f) => f.endsWith('.json')).sort()
    .map((f) => JSON.parse(fs.readFileSync(path.join(OUTBOX, f), 'utf8')) as Mail)
    .filter((m) => m.to.toLowerCase() === to.toLowerCase());
}

function verifyLink(mail: Mail): string {
  const match = `${mail.text ?? ''}\n${mail.html}`.match(/https?:\/\/[^\s"'<>]+(\/verify\/[^\s"'<>]*)/);
  if (!match) throw new Error(`No verify link in "${mail.subject}"`);
  return match[1].replace(/&amp;/g, '&');
}

/** Every accessToken cookie the browser holds, on any host. */
const accessCookies = async (ctx: BrowserContext) => (await ctx.cookies()).filter((c) => c.name === 'accessToken');
const readable = (page: Page) => page.evaluate(() => ({ token: localStorage.getItem('token'), cookie: document.cookie.includes('accessToken=') }));

/** Exactly one accessToken cookie, HTTP-only and Secure, on the shared domain (or the API host when unset). */
async function oneServerCookie(ctx: BrowserContext): Promise<void> {
  const all = await accessCookies(ctx);
  expect(all.map((c) => c.domain)).toHaveLength(1);
  const [c] = all;
  expect(c.httpOnly).toBe(true);
  expect(c.secure).toBe(true);
  expect(c.path).toBe('/');
  if (SHARED) expect(c.domain).toBe(`.${SHARED}`);
  else expect(c.domain).toBe(new URL(API).hostname);
  // The refresh cookie never leaves the API host.
  const refresh = (await ctx.cookies()).filter((r) => r.name === 'refreshToken');
  expect(refresh).toHaveLength(1);
  expect(refresh[0].domain).toBe(new URL(API).hostname);
  expect(refresh[0].path).toBe('/api/auth');
}

/** What the API says about this browser's cookies (no bearer token sent). */
const profileStatus = (page: Page) => page.evaluate(async (api) => (await fetch(`${api}/api/user/profile`, { credentials: 'include' })).status, API);

test.beforeAll(async () => {
  const prev = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; // the local API uses the dev certificate
  try {
    const live = (await (await fetch(`${API}/health/live`)).json()) as { emailOutbox?: boolean };
    if (!live.emailOutbox) throw new Error('The backend is sending real email. Restart it with EMAIL_MODE=outbox (e2e/README.md).');
  } finally {
    if (prev === undefined) delete process.env.NODE_TLS_REJECT_UNAUTHORIZED; else process.env.NODE_TLS_REJECT_UNAUTHORIZED = prev;
  }
});

test.afterAll(() => {
  mongo(`const ids = db.users.find({email:/@${DOMAIN.replace(/\./g, '\\\\.')}$/}).toArray().map((u) => u._id); db.sessions.deleteMany({userId:{$in:ids}}); db.refreshtokens.deleteMany({userId:{$in:ids}}); db.workspaces.deleteMany({ownerId:{$in:ids}}); db.users.deleteMany({_id:{$in:ids}})`);
});

/** Home with its app bar. A brand-new account first meets the two start questions (components/tape/onboarding/StartQuestions.tsx), again on each load until answered: skip them. */
async function signedInHome(page: Page): Promise<void> {
  const menu = page.getByRole('button', { name: 'Account menu' });
  const skip = page.getByRole('button', { name: 'Skip for now' });
  await expect(menu.or(skip)).toBeVisible({ timeout: 120_000 });
  // A click before the page hydrates is lost: press Skip again until home shows.
  await expect(async () => {
    if (await skip.isVisible()) await skip.click();
    await expect(menu).toBeVisible({ timeout: 5_000 });
  }).toPass({ timeout: 120_000 });
}

test('sign up, verify by link, dashboard and studio survive a reload, sign out ends it everywhere', async ({ browser }) => {
  const { ctx, page } = await newPerson(browser);
  const email = `domain-${Date.now()}@${DOMAIN}`;

  await page.goto('/signup');
  await page.locator('#fullName').fill('Domain Tester');
  await page.locator('#email').fill(email);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#confirmPassword').fill(PASSWORD);
  await page.locator('input[name="agreeToTerms"]').check();
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.waitForURL(/\/verify-email/, { timeout: 30_000 });
  await expect.poll(() => outbox(email).length, { timeout: 30_000 }).toBeGreaterThan(0);

  // Verified by the link: signed in by the HTTP-only cookie alone.
  await page.goto(verifyLink(outbox(email)[0]));
  await expect(page.getByRole('heading', { name: 'Email verified' })).toBeVisible({ timeout: 30_000 });
  expect(await readable(page)).toEqual({ token: null, cookie: false });
  await oneServerCookie(ctx);
  await page.waitForURL((u) => !u.pathname.startsWith('/verify') && !u.pathname.startsWith('/signin'), { timeout: 60_000 });

  // The dashboard's middleware sees the cookie: no bounce to /signin, before or after a reload.
  await page.goto('/dashboard');
  await signedInHome(page);
  expect(new URL(page.url()).pathname.startsWith('/dashboard')).toBe(true);
  await page.reload();
  await signedInHome(page);
  expect(new URL(page.url()).pathname.startsWith('/dashboard')).toBe(true);
  await page.goto('/dashboard/settings');
  expect(new URL(page.url()).pathname).toBe('/dashboard/settings');

  // A session of their own, made with the cookie alone, and its studio.
  const made = await page.evaluate(async (api) => {
    const day = new Date(Date.now() + 3600_000);
    const r = await fetch(`${api}/api/sessions`, {
      method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Domain check', date: day.toISOString().slice(0, 10), startTime: '10:00', endTime: '11:00' }),
    });
    const b = (await r.json()) as { session?: { _id?: string } };
    return { status: r.status, id: b.session?._id ?? '' };
  }, API);
  expect(made.status).toBe(201);
  const studio = page.getByRole('button', { name: /Enter studio|Join now/i }).first();
  await page.goto(`/studio/${made.id}`);
  await expect(page.getByText('Taking you to sign in')).toHaveCount(0);
  await expect(studio).toBeVisible({ timeout: 120_000 });
  await page.reload();
  await expect(studio).toBeVisible({ timeout: 120_000 });
  expect(new URL(page.url()).pathname.startsWith('/studio/')).toBe(true);
  await oneServerCookie(ctx);

  // Sign out from the account menu: both cookies gone on every host, every page signed out.
  await page.goto('/dashboard');
  await signedInHome(page);
  await page.getByRole('button', { name: 'Account menu' }).click();
  const loggedOut = page.waitForResponse((r) => r.url().endsWith('/api/auth/logout'), { timeout: 30_000 });
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  expect((await loggedOut).status()).toBe(200);
  await expect.poll(async () => (await accessCookies(ctx)).length, { timeout: 30_000 }).toBe(0);
  expect((await ctx.cookies()).filter((c) => c.name === 'refreshToken')).toHaveLength(0);
  await page.goto('/dashboard');
  await page.waitForURL(/\/signin/, { timeout: 60_000 });
  expect(await profileStatus(page)).toBe(401);
  await page.goto(`/studio/${made.id}`);
  await expect(studio).toHaveCount(0, { timeout: 30_000 });

  // A password sign-in afterwards: still exactly one accessToken cookie, the API's.
  await page.goto('/signin');
  await page.getByPlaceholder('you@example.com').fill(email);
  await page.getByPlaceholder('Enter your password').fill(PASSWORD);
  await page.getByPlaceholder('Enter your password').press('Enter');
  await page.waitForURL((u) => !u.pathname.startsWith('/signin'), { timeout: 60_000 });
  // Home or the first-run questions: either way on /dashboard, not sent back to /signin.
  await page.goto('/dashboard');
  await expect(page.getByRole('main')).toBeVisible({ timeout: 120_000 });
  expect(new URL(page.url()).pathname.startsWith('/dashboard')).toBe(true);
  expect((await readable(page)).cookie).toBe(false);
  await oneServerCookie(ctx);
  expect(await profileStatus(page)).toBe(200);
  await ctx.close();
});
