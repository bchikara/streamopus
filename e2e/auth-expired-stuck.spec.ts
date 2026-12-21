import { test, expect, type BrowserContext } from './support/test';
import { API_URL, newPerson } from './support/helpers';

/**
 * An ended sign-in must never strand the person (frontend lib/auth/session.ts
 * endSession, middleware.ts). Seen live: an expired HTTP-only accessToken
 * cookie, every /api call 401, Today stuck on "Your sign-in ended. Taking you
 * to sign in." and /signin bounced straight back to /dashboard by the stale
 * cookie. The page never learned who was signed in, so it never signed out.
 */

/** An access cookie the API refuses, set where the API's own cookie lives, with no refresh cookie beside it. */
async function staleCookie(ctx: BrowserContext, value: string): Promise<void> {
  await ctx.addCookies([{ name: 'accessToken', value, url: API_URL, httpOnly: true, secure: API_URL.startsWith('https'), sameSite: 'Lax' }]);
}

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
const EXPIRED_JWT = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ userId: '000000000000000000000000', exp: 1_600_000_000 })}.c2ln`;

for (const [name, value] of [['garbage', 'stale.stale.stale'], ['expired', EXPIRED_JWT]] as const) {
  test(`a ${name} access cookie on /dashboard lands on sign in, not stuck`, async ({ browser }) => {
    const { ctx, page } = await newPerson(browser);
    await staleCookie(ctx, value);
    await page.goto('/dashboard');
    await page.waitForURL((u) => u.pathname === '/signin', { timeout: 5_000 });
    await expect(page.getByPlaceholder('you@example.com')).toBeVisible({ timeout: 5_000 });
    await expect(page.getByPlaceholder('Enter your password')).toBeVisible();
    // The way back is kept, and the server cleared the stale cookie.
    expect(new URL(page.url()).searchParams.get('redirect')).toBe('/dashboard');
    expect((await ctx.cookies(API_URL)).find((c) => c.name === 'accessToken')).toBeUndefined();
    await ctx.close();
  });
}

test('middleware lets /signin?expired=true load on a stale cookie', async ({ browser }) => {
  const { ctx, page } = await newPerson(browser);
  await staleCookie(ctx, 'stale.stale.stale');
  await page.goto('/signin?expired=true&redirect=%2Fdashboard');
  await expect(page.getByPlaceholder('you@example.com')).toBeVisible({ timeout: 5_000 });
  expect(new URL(page.url()).pathname).toBe('/signin');
  await ctx.close();
});

test('a public page with a stale cookie is not sent to sign in', async ({ browser }) => {
  const { ctx, page } = await newPerson(browser);
  await staleCookie(ctx, 'stale.stale.stale');
  await page.goto('/pricing');
  await page.waitForTimeout(4_000);
  expect(new URL(page.url()).pathname).toBe('/pricing');
  await ctx.close();
});
