import { test, expect } from './support/test';
import { SIGNED_OUT } from './support/helpers';
test.use({ storageState: SIGNED_OUT });
// An access token that expired long ago, and no refresh cookie: the sign-in is over.
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
const EXPIRED = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ userId: '000000000000000000000000', exp: 1000 })}.x`;
for (const path of ['/dashboard', '/dashboard/library', '/dashboard/setups']) {
  test(`expired sign-in on ${path} goes to sign in`, async ({ page }) => {
    await page.goto('/signin');
    await page.evaluate((t) => localStorage.setItem('token', t), EXPIRED);
    // A stale access cookie, as a browser has after its sign-in ran out.
    await page.context().addCookies([{ name: 'accessToken', value: EXPIRED, domain: new URL(page.url()).hostname, path: '/', secure: true, sameSite: 'Lax' }]);
    const started = Date.now();
    await page.goto(path);
    await page.waitForURL(/\/signin/, { timeout: 15_000 });
    console.log(path, 'to sign-in in', Date.now() - started, 'ms');
    await expect(page.getByText(/session has expired/i)).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('token'))).toBeNull();
  });
}
test('a guest on a join link is not sent away', async ({ page }) => {
  await page.goto('/signin');
  await page.evaluate((t) => localStorage.setItem('token', t), EXPIRED);
  await page.goto('/join/GsAhrKPYNdbG');
  await page.waitForTimeout(4000);
  expect(new URL(page.url()).pathname).toBe('/join/GsAhrKPYNdbG');
});
