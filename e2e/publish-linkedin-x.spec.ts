import type { Page, Route } from '@playwright/test';
import { test, expect } from './support/test';
import { signIn } from './support/helpers';
import { API } from './support/editor';

/**
 * Publishing to LinkedIn and X (backend services/social/ linkedinApi, xApi,
 * lxSteps; frontend components/tape/publish LxFields). Nothing here reaches
 * LinkedIn or X:
 * - not set up: with no LINKEDIN_/X_ client ids on the server, Settings >
 *   Connected accounts says "Publishing to LinkedIn is not set up on this
 *   server yet" (and the same for X) with no Connect button (skipped when
 *   the server has credentials);
 * - mocked provider: every /api/social call is answered by the test (route
 *   interception). Connect on LinkedIn and on X goes to the address the API
 *   hands back (here straight back to Settings with connected=...), which
 *   shows "Connected ... on LinkedIn/X"; the composer, opened from Library >
 *   Edits on a mocked edit, offers "Post as" a Company Page, counts X's
 *   characters, and sends one target per account with the right fields.
 * Not yet run.
 */

const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const pathOf = (route: Route) => new URL(route.request().url()).pathname;

const NOW = new Date().toISOString();
const ACCOUNTS = [
  { id: 'acc-li', platform: 'linkedin', name: 'Sam Lee', status: 'connected', connectedBy: 'You', mine: true, canDisconnect: true, connectedAt: NOW, organizations: [{ urn: 'urn:li:organization:42', name: 'Cue Studio' }] },
  { id: 'acc-x', platform: 'x', name: 'Sam', handle: '@samtalks', status: 'connected', connectedBy: 'You', mine: true, canDisconnect: true, connectedAt: NOW, textLimit: 280 },
];
const off = (name: string) => ({ setUp: false, audited: false, message: `Publishing to ${name} is not set up on this server yet.`, reviewNote: '' });
const PLATFORMS = {
  youtube: off('YouTube'), tiktok: off('TikTok'),
  linkedin: { setUp: true, audited: true, message: '', reviewNote: '', orgPosting: true },
  x: { setUp: true, audited: true, message: '', reviewNote: '' },
};
const EDIT_ROW = {
  id: 'edit-1', name: 'E2E publish', rev: 1, duration: 60, updatedAt: NOW, createdAt: NOW,
  show: { id: 'show-1', name: 'E2E show' }, take: { id: 'take-1', name: 'Take 1', key: 'take-1', thumbnail: false, audioOnly: false },
  exports: { state: 'ready', ready: 1, last: { id: 'exp-1', kind: 'video', format: 'mp4', resolution: '1920x1080', outdated: false, readyAt: NOW } },
};
const post = (over: Record<string, unknown>) => ({
  id: 'p1', platform: 'linkedin', accountId: 'acc-li', accountName: 'Sam Lee', source: { kind: 'export', id: 'exp-1', name: 'E2E publish' },
  title: 'New episode', scheduledAt: null, status: 'uploading', progress: 0.2, notes: [], privacy: 'public', createdAt: NOW, mine: true, ...over,
});

async function mockSocial(page: Page, sent: unknown[]): Promise<void> {
  await page.route(`${API}/api/social/**`, async (route) => {
    const p = pathOf(route);
    const method = route.request().method();
    const origin = new URL(page.url()).origin;
    if (p.endsWith('/platforms')) return json(route, { success: true, platforms: PLATFORMS, categories: [] });
    if (p.endsWith('/accounts') && method === 'GET') return json(route, { success: true, accounts: ACCOUNTS });
    if (p.endsWith('/linkedin/connect')) return json(route, { success: true, url: `${origin}/dashboard/settings?s=connected&connected=linkedin&name=Sam%20Lee` });
    if (p.endsWith('/x/connect')) return json(route, { success: true, url: `${origin}/dashboard/settings?s=connected&connected=x&name=Sam` });
    if (p.endsWith('/compose')) {
      return json(route, { success: true, source: { kind: 'export', id: 'exp-1', name: 'E2E publish', aspect: '16:9', durationSec: 60, sizeBytes: 20_000_000, hasThumbnail: false, chapters: 0, short: false }, draft: { youtube: { title: 'Episode 12', description: '', tags: [] }, tiktok: { caption: '' }, chapterText: '', linkedin: { commentary: 'New episode #podcast' }, x: { text: 'New episode' } } });
    }
    if (p.endsWith('/posts') && method === 'POST') {
      sent.push(route.request().postDataJSON());
      return json(route, { success: true, posts: [post({}), post({ id: 'p2', platform: 'x', accountId: 'acc-x', accountName: 'Sam' })] }, 201);
    }
    if (p.endsWith('/posts')) return json(route, { success: true, posts: [post({}), post({ id: 'p2', platform: 'x', accountId: 'acc-x', accountName: 'Sam' })] });
    return json(route, { success: false, message: 'not mocked' }, 404);
  });
}

test('LinkedIn and X: not set up says so calmly', async ({ page }) => {
  await signIn(page);
  const r = await page.request.get(`${API}/api/social/platforms`, { ignoreHTTPSErrors: true });
  const body = (await r.json().catch(() => ({}))) as { platforms?: { linkedin?: { setUp?: boolean }; x?: { setUp?: boolean } } };
  test.skip(Boolean(body.platforms?.linkedin?.setUp || body.platforms?.x?.setUp), 'this server has LinkedIn or X credentials');
  await page.goto('/dashboard/settings?s=connected');
  await expect(page.getByText('Publishing to LinkedIn is not set up on this server yet.')).toBeVisible();
  await expect(page.getByText('Publishing to X is not set up on this server yet.')).toBeVisible();
  await expect(page.getByTestId('platform-linkedin').getByRole('button', { name: /Connect/ })).toHaveCount(0);
  await expect(page.getByTestId('platform-x').getByRole('button', { name: /Connect/ })).toHaveCount(0);
});

test('LinkedIn and X: connect redirect and compose (mocked)', async ({ page }) => {
  test.setTimeout(120_000);
  const sent: unknown[] = [];
  await signIn(page);
  await mockSocial(page, sent);

  await page.goto('/dashboard/settings?s=connected');
  await page.getByTestId('platform-linkedin').getByRole('button', { name: 'Connect another' }).click();
  await expect(page.getByText('Connected Sam Lee on LinkedIn.')).toBeVisible();
  await page.getByTestId('platform-x').getByRole('button', { name: 'Connect another' }).click();
  await expect(page.getByText('Connected Sam on X.')).toBeVisible();

  await page.route(`${API}/api/edits/all**`, (route) => json(route, { success: true, edits: [EDIT_ROW], total: 1, page: 1, limit: 30, hasMore: false, shows: [{ id: 'show-1', name: 'E2E show', edits: 1 }] }));
  await page.goto('/dashboard/library?tab=edits');
  await page.getByRole('button', { name: 'More for E2E publish' }).click();
  await page.getByRole('menuitem', { name: 'Publish last export' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByTestId('publish-account').filter({ hasText: 'Sam Lee' }).click();
  await dialog.getByTestId('publish-account').filter({ hasText: /Sam$/ }).click();
  await expect(dialog.getByTestId('li-commentary')).toHaveValue('New episode #podcast');
  await dialog.getByRole('radio', { name: 'Cue Studio' }).click();
  await dialog.getByTestId('x-text').fill('Watch the new episode https://example.com/ep12');
  await expect(dialog.getByText('45/280')).toBeVisible();
  await dialog.getByTestId('publish-send').click();
  await expect(dialog.getByTestId('post-row')).toHaveCount(2);

  const body = sent[0] as { targets: Array<{ accountId: string; linkedin?: { author: string; commentary: string }; x?: { text: string; thread: string[] } }> };
  expect(body.targets.find((t) => t.accountId === 'acc-li')?.linkedin).toMatchObject({ author: 'urn:li:organization:42', commentary: 'New episode #podcast' });
  expect(body.targets.find((t) => t.accountId === 'acc-x')?.x).toEqual({ text: 'Watch the new episode https://example.com/ep12', thread: [] });
});
