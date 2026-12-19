import fs from 'node:fs';
import path from 'node:path';
import { test, expect, type Page } from './support/test';
import { mongo, newPerson } from './support/helpers';

/**
 * A sign-in held only in the HTTP-only cookie is a sign-in (frontend
 * lib/auth/sessionRules.ts). Verifying an email signs the person in with the
 * cookie alone: before the fix the studio looped on "Taking you to sign in"
 * and the 15-minute token was never renewed. Here: sign up, open the
 * verification link from the outbox, open a session's studio and reach the
 * green room with no token in readable storage; then the access cookie goes
 * stale and the page renews it from the refresh cookie by itself.
 *
 * The backend MUST run with EMAIL_MODE=outbox (e2e/README.md).
 */

const API = process.env.E2E_API_URL ?? 'https://localhost:8000';
const OUTBOX = process.env.E2E_OUTBOX_DIR ?? path.resolve(__dirname, '../backend/.outbox');
const DOMAIN = 'cookie-e2e.cue.dev';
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

/** What scripts on the page can see of the sign-in. */
const readable = (page: Page) => page.evaluate(() => ({ token: localStorage.getItem('token'), cookie: document.cookie.includes('accessToken=') }));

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

test('verified by the email link (cookie only): the studio opens to the green room and the sign-in renews', async ({ browser }) => {
  const { ctx, page } = await newPerson(browser);
  const email = `verify-${Date.now()}@${DOMAIN}`;

  await page.goto('/signup');
  await page.locator('#fullName').fill('Cookie Tester');
  await page.locator('#email').fill(email);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#confirmPassword').fill(PASSWORD);
  await page.locator('input[name="agreeToTerms"]').check();
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.waitForURL(/\/verify-email/, { timeout: 30_000 });
  await expect.poll(() => outbox(email).length, { timeout: 30_000 }).toBeGreaterThan(0);

  await page.goto(verifyLink(outbox(email)[0]));
  await expect(page.getByRole('heading', { name: 'Email verified' })).toBeVisible({ timeout: 30_000 });
  // Signed in with the HTTP-only cookie alone: nothing readable holds the token.
  expect(await readable(page)).toEqual({ token: null, cookie: false });
  // The verify page sends them on; the sign-in page lets a signed-in browser through.
  await page.waitForURL((u) => !u.pathname.startsWith('/verify') && !u.pathname.startsWith('/signin'), { timeout: 60_000 });

  // A session of their own, made with the cookie alone.
  const made = await page.evaluate(async (api) => {
    const day = new Date(Date.now() + 3600_000);
    const r = await fetch(`${api}/api/sessions`, {
      method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Cookie check', date: day.toISOString().slice(0, 10), startTime: '10:00', endTime: '11:00' }),
    });
    const b = (await r.json()) as { session?: { _id?: string } };
    return { status: r.status, id: b.session?._id ?? '' };
  }, API);
  expect(made.status).toBe(201);

  await page.goto(`/studio/${made.id}`);
  await expect(page.getByText('Taking you to sign in')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Enter studio|Join now/i }).first()).toBeVisible({ timeout: 120_000 });
  expect(new URL(page.url()).pathname.startsWith('/signin')).toBe(false);

  // The access cookie goes stale (as after 15 minutes): the page renews from the refresh cookie by itself.
  const stale = (await ctx.cookies(API)).find((c) => c.name === 'accessToken');
  expect(stale?.httpOnly).toBe(true);
  if (stale) await ctx.addCookies([{ ...stale, value: 'stale.stale.stale' }]);
  const refreshed = page.waitForResponse((r) => r.url().endsWith('/api/auth/refresh') && r.status() === 200, { timeout: 60_000 });
  await page.reload();
  await refreshed;
  await expect(page.getByRole('button', { name: /Enter studio|Join now/i }).first()).toBeVisible({ timeout: 120_000 });
  expect(new URL(page.url()).pathname.startsWith('/studio/')).toBe(true);
  const renewed = (await ctx.cookies(API)).find((c) => c.name === 'accessToken');
  expect(renewed?.value && renewed.value !== 'stale.stale.stale').toBeTruthy();
  expect(await readable(page)).toEqual({ token: null, cookie: false });
  await ctx.close();
});
