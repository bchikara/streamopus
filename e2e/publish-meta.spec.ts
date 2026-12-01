import type { Page, Route } from '@playwright/test';
import { test, expect } from './support/test';
import { signIn } from './support/helpers';
import { API } from './support/editor';

/**
 * Publishing to Instagram and Facebook Pages (backend services/social/meta*,
 * frontend components/tape/publish). Nothing here reaches Meta:
 * - not set up: with no META_APP_ID on the server, Settings > Connected
 *   accounts says "Publishing to Instagram is not set up on this server yet"
 *   (and the same for Facebook) with no Connect button (skipped when the
 *   server has Meta credentials);
 * - connect: every /api/social call is answered by the test as a set-up
 *   server with no accounts; pressing Connect on Instagram asks the API for
 *   the Facebook Login address and the browser goes there. facebook.com is
 *   intercepted and answered with a stub page, so the test stops at the
 *   redirect and checks the address carries the app id, state and the
 *   Instagram publishing scope. Coming back with ?connected=instagram shows
 *   one calm line.
 * Not yet run.
 */

const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const pathOf = (route: Route) => new URL(route.request().url()).pathname;

const OFF = { setUp: false, audited: false, message: '', reviewNote: '' };
const ON = { setUp: true, audited: false, message: '' };
const PLATFORMS = {
  youtube: { ...OFF, message: 'Publishing to YouTube is not set up on this server yet.' },
  tiktok: { ...OFF, message: 'Publishing to TikTok is not set up on this server yet.' },
  instagram: { ...ON, reviewNote: 'Until Meta approves Cue, only people added to Cue\'s Meta app can connect an Instagram account.', postsPerDay: 50 },
  facebook: { ...ON, reviewNote: 'Until Meta approves Cue, only people added to Cue\'s Meta app can connect a Facebook Page.', reelsPerDay: 30 },
};
const LOGIN = 'https://www.facebook.com/v23.0/dialog/oauth';

async function mockMeta(page: Page, connectCalls: string[]): Promise<void> {
  await page.route(`${API}/api/social/**`, async (route) => {
    const p = pathOf(route);
    const method = route.request().method();
    if (p.endsWith('/platforms')) return json(route, { success: true, platforms: PLATFORMS, categories: [] });
    if (p.endsWith('/accounts') && method === 'GET') return json(route, { success: true, accounts: [] });
    const connect = /\/accounts\/(instagram|facebook)\/connect$/.exec(p);
    if (connect && method === 'POST') {
      connectCalls.push(connect[1]);
      const q = new URLSearchParams({
        client_id: 'e2e-app', redirect_uri: `${API}/api/social/oauth/${connect[1]}/callback`, state: 'e2e-state', response_type: 'code',
        scope: 'instagram_basic,instagram_content_publish,pages_show_list,pages_read_engagement,business_management',
      });
      return json(route, { success: true, url: `${LOGIN}?${q.toString()}` });
    }
    return json(route, { success: false, message: 'not mocked' }, 404);
  });
  await page.route('https://www.facebook.com/**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Facebook Login (stub)</title><p>stub login</p>' }));
}

test('Instagram and Facebook: not set up says so calmly', async ({ page }) => {
  await signIn(page);
  const r = await page.request.get(`${API}/api/social/platforms`, { ignoreHTTPSErrors: true });
  const body = (await r.json().catch(() => ({}))) as { platforms?: { instagram?: { setUp?: boolean }; facebook?: { setUp?: boolean } } };
  test.skip(Boolean(body.platforms?.instagram?.setUp || body.platforms?.facebook?.setUp), 'this server has Meta credentials');
  await page.goto('/dashboard/settings?s=connected');
  await expect(page.getByText('Publishing to Instagram is not set up on this server yet.')).toBeVisible();
  await expect(page.getByText('Publishing to Facebook is not set up on this server yet.')).toBeVisible();
  await expect(page.getByTestId('platform-instagram').getByRole('button', { name: /Connect/ })).toHaveCount(0);
  await expect(page.getByTestId('platform-facebook').getByRole('button', { name: /Connect/ })).toHaveCount(0);
});

test('Instagram: Connect goes to Facebook Login (intercepted), return shows one line', async ({ page }) => {
  const calls: string[] = [];
  await signIn(page);
  await mockMeta(page, calls);

  await page.goto('/dashboard/settings?s=connected');
  const card = page.getByTestId('platform-instagram');
  await expect(card).toContainText('linked to a Facebook Page');
  await expect(card).toContainText('Until Meta approves Cue');
  await expect(page.getByTestId('platform-youtube').getByRole('button', { name: /Connect/ })).toHaveCount(0);

  await Promise.all([page.waitForURL((u) => u.href.startsWith(LOGIN)), card.getByRole('button', { name: 'Connect', exact: true }).click()]);
  expect(calls).toEqual(['instagram']);
  const q = new URL(page.url()).searchParams;
  expect(q.get('client_id')).toBe('e2e-app');
  expect(q.get('state')).toBe('e2e-state');
  expect(q.get('redirect_uri')).toContain('/api/social/oauth/instagram/callback');
  expect(q.get('scope')?.split(',')).toContain('instagram_content_publish');
  await expect(page.getByText('stub login')).toBeVisible();

  await page.goto('/dashboard/settings?s=connected&connected=instagram&name=2%20Instagram%20accounts');
  await expect(page.getByRole('status')).toHaveText('Connected 2 Instagram accounts on Instagram.');
  await page.goto('/dashboard/settings?s=connected&platform=instagram&error=No%20Instagram%20professional%20account%20came%20back.');
  await expect(page.getByRole('alert').first()).toContainText('No Instagram professional account came back.');
});

test('Facebook: Connect asks the API for the Page login address', async ({ page }) => {
  const calls: string[] = [];
  await signIn(page);
  await mockMeta(page, calls);
  await page.goto('/dashboard/settings?s=connected');
  await Promise.all([page.waitForURL((u) => u.href.startsWith(LOGIN)), page.getByTestId('platform-facebook').getByRole('button', { name: 'Connect', exact: true }).click()]);
  expect(calls).toEqual(['facebook']);
  expect(new URL(page.url()).searchParams.get('redirect_uri')).toContain('/api/social/oauth/facebook/callback');
});
