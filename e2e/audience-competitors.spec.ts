import { test, expect, type Page } from './support/test';
import { E2E, mongo } from './support/helpers';

/**
 * Publish > Audience (social-demographics-competitors) on the fake platforms
 * (backend SOCIAL_STUB=1): the YouTube channel connected with results
 * allowed gets its stubbed age, gender, country and device shares after the
 * daily read (run now by the dev hook POST /api/dev/time/analytics-daily);
 * a followed channel added by id shows its first day, then a trend once the
 * hook has read the days before. The second test does the same for an
 * Instagram account (age, gender, cities, active hours), a Facebook Page
 * (countries and cities, with the line on what Facebook no longer gives),
 * the 100-follower privacy floor (stub followers set by
 * POST /api/social/stub/meta-followers), followed Instagram and X accounts,
 * and TikTok's "not available". Rows are removed at the end.
 */

const API = process.env.E2E_API_URL ?? 'https://localhost:8000';
const RIVAL = 'UCe2eRivalChannel0000000';
type Json = Record<string, unknown>;

async function call(page: Page, method: string, url: string, body?: unknown): Promise<{ status: number; body: Json }> {
  return page.evaluate(async ({ api, method, url, body }) => {
    const r = await fetch(`${api}${url}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => ({})) as Record<string, unknown> };
  }, { api: API, method, url, body });
}

function cleanup(): void {
  mongo(`const u = db.users.findOne({email:"${E2E.email}"}); const ws = db.workspaces.find({"members.userId":u._id}).toArray().map((w) => w._id);
db.competitors.deleteMany({workspaceId:{$in:ws}}); db.channelstats.deleteMany({workspaceId:{$in:ws}}); db.audiencesnapshots.deleteMany({workspaceId:{$in:ws}}); print("ok")`);
}

test.afterAll(cleanup);

async function connect(page: Page, platform: string, purposes: string[]): Promise<void> {
  const c = await call(page, 'POST', `/api/social/accounts/${platform}/connect`, { purposes });
  expect(c.status).toBe(200);
  await page.goto(String(c.body.url));
  await page.waitForURL(/\/dashboard\/settings/);
}

test('Instagram and Facebook audiences, the 100-follower floor, and followed Instagram and X accounts', async ({ page }) => {
  await page.goto('/dashboard/publish');
  cleanup();
  expect((await call(page, 'POST', '/api/social/stub/meta-followers', { count: 1520 })).status).toBe(200);
  await connect(page, 'instagram', ['publish', 'analytics']);
  await connect(page, 'facebook', ['publish', 'analytics']);
  await connect(page, 'x', ['publish']);
  expect((await call(page, 'POST', '/api/dev/time/analytics-daily', {})).status).toBe(200);

  await page.goto('/dashboard/publish?tab=audience');
  const ig = page.locator('[data-testid="audience-card"][data-platform="instagram"]').first();
  await expect(ig).toHaveAttribute('data-state', 'ready', { timeout: 60_000 });
  await expect(ig.getByTestId('audience-age')).toContainText('25-34');
  await expect(ig.getByTestId('audience-gender')).toContainText('Female');
  await expect(ig.getByTestId('audience-city')).toContainText('London, England');
  await expect(ig.getByTestId('audience-busiest')).toContainText('Busiest:');
  const fb = page.locator('[data-testid="audience-card"][data-platform="facebook"]').first();
  await expect(fb).toHaveAttribute('data-state', 'ready');
  await expect(fb.getByTestId('audience-country')).toContainText('United States');
  await expect(fb.getByTestId('audience-age')).toHaveCount(0);
  await expect(fb.getByTestId('audience-note')).toContainText('no longer shares their age, gender or active hours');
  await expect(page.locator('[data-testid="audience-card"][data-platform="x"]').first()).toHaveAttribute('data-state', 'not-available');

  const comp = page.getByTestId('competitors');
  await comp.getByTestId('competitor-tab-tiktok').click();
  await expect(comp.getByTestId('competitors-unavailable')).toContainText('Not available on TikTok');
  await comp.getByTestId('competitor-tab-instagram').click();
  await comp.getByTestId('competitor-input').fill('missingperson');
  await comp.getByTestId('competitor-add').click();
  await expect(comp.getByRole('alert')).toContainText('Business or Creator');
  await comp.getByTestId('competitor-input').fill('https://www.instagram.com/e2erival/');
  await comp.getByTestId('competitor-add').click();
  const igRival = comp.getByTestId('competitor-row').filter({ hasText: '@e2erival' });
  await expect(igRival).toContainText('one day so far');
  await expect(comp.getByTestId('competitor-row').first()).toHaveAttribute('data-own', 'yes');
  await comp.getByTestId('competitor-tab-x').click();
  await comp.getByTestId('competitor-input').fill('@e2erivalx');
  await comp.getByTestId('competitor-add').click();
  await expect(comp.getByTestId('competitor-row').filter({ hasText: '@e2erivalx' })).toBeVisible();

  expect((await call(page, 'POST', '/api/dev/time/analytics-daily', { backDays: 3 })).status).toBe(200);
  await page.reload();
  await page.getByTestId('competitors').getByTestId('competitor-tab-instagram').click();
  await expect(page.getByTestId('competitor-row').filter({ hasText: '@e2erival' }).getByTestId('competitor-spark')).toBeVisible({ timeout: 30_000 });

  // The privacy floor: under 100 followers Instagram shares nothing, and the card says so with the count.
  expect((await call(page, 'POST', '/api/social/stub/meta-followers', { count: 64 })).status).toBe(200);
  mongo(`const u = db.users.findOne({email:"${E2E.email}"}); const ws = db.workspaces.find({"members.userId":u._id}).toArray().map((w) => w._id);
db.audiencesnapshots.deleteMany({workspaceId:{$in:ws}, platform:"instagram"}); print("ok")`);
  expect((await call(page, 'POST', '/api/dev/time/analytics-daily', {})).status).toBe(200);
  expect((await call(page, 'POST', '/api/social/stub/meta-followers', { count: 1520 })).status).toBe(200);
  await page.reload();
  const small = page.locator('[data-testid="audience-card"][data-platform="instagram"]').first();
  await expect(small).toHaveAttribute('data-state', 'too-small', { timeout: 30_000 });
  await expect(small.getByTestId('audience-message')).toContainText('100 followers or more');
  await expect(small.getByTestId('audience-message')).toContainText('has 64');
});

test('audience shares from the stub, and a followed channel with its trend', async ({ page }) => {
  await page.goto('/dashboard/publish');
  cleanup();
  const c = await call(page, 'POST', '/api/social/accounts/youtube/connect', { purposes: ['publish', 'analytics'] });
  expect(c.status).toBe(200);
  await page.goto(String(c.body.url));
  await page.waitForURL(/\/dashboard\/settings/);
  expect((await call(page, 'POST', '/api/dev/time/analytics-daily', {})).status).toBe(200);

  await page.goto('/dashboard/publish?tab=audience');
  const card = page.locator('[data-testid="audience-card"][data-platform="youtube"]').filter({ has: page.locator('[data-testid="audience-age"]') }).first();
  await expect(card).toHaveAttribute('data-state', 'ready', { timeout: 60_000 });
  await expect(card.getByTestId('audience-age')).toContainText('25-34');
  await expect(card.getByTestId('audience-gender')).toContainText('Male');
  await expect(card.getByTestId('audience-country')).toContainText('United States');
  await expect(card.getByTestId('audience-device')).toContainText('Phone');

  const comp = page.getByTestId('competitors');
  await expect(comp.getByTestId('competitors-empty')).toBeVisible();
  await comp.getByTestId('competitor-input').fill('https://evil.example/channel/UCaaaaaaaaaaaaaaaaaaaaaa');
  await comp.getByTestId('competitor-add').click();
  await expect(comp.getByRole('alert')).toContainText('Paste a YouTube channel id');
  await comp.getByTestId('competitor-input').fill(RIVAL);
  await comp.getByTestId('competitor-add').click();
  const rival = comp.getByTestId('competitor-row').filter({ hasText: 'e2eRiv' });
  await expect(rival).toBeVisible();
  await expect(rival).toContainText('one day so far');
  await expect(comp.getByTestId('competitor-row').first()).toHaveAttribute('data-own', 'yes');

  expect((await call(page, 'POST', '/api/dev/time/analytics-daily', { backDays: 3 })).status).toBe(200);
  await page.reload();
  await expect(rival.getByTestId('competitor-spark')).toBeVisible({ timeout: 30_000 });
  await expect(rival.getByTestId('competitor-change')).toContainText('+');

  await rival.getByRole('button', { name: /Stop following/ }).click();
  await expect(rival).toHaveCount(0);
});
