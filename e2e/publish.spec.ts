import type { Page, Route } from '@playwright/test';
import { test, expect } from './support/test';
import { signIn } from './support/helpers';
import { API } from './support/editor';

/**
 * Publishing to YouTube and TikTok (backend services/social/, frontend
 * components/tape/publish). Nothing here reaches Google or TikTok:
 * - not set up: with no client ids on the server, Settings > Connected
 *   accounts says "Publishing to YouTube is not set up on this server yet"
 *   (and the same for TikTok) with no Connect button, and Library > Posts
 *   explains it calmly (skipped when the server has credentials);
 * - mocked provider: every /api/social call is answered by the test (route
 *   interception) as a set-up server with a connected channel and TikTok
 *   account. Connect goes to the address the API hands back; the composer,
 *   opened from Library > Edits on a mocked edit with a video export, asks
 *   the made-for-kids question before Publish, sends one post per chosen
 *   account with the right fields, then shows live status (uploading,
 *   processing on YouTube, published with a link; TikTok in the drafts);
 *   Library > Posts lists them by day and a failed one offers Try again.
 * Not yet run.
 */

const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const pathOf = (route: Route) => new URL(route.request().url()).pathname;

const NOW = new Date().toISOString();
const ACCOUNTS = [
  { id: 'acc-yt', platform: 'youtube', name: 'Cue Test Channel', status: 'connected', connectedBy: 'You', mine: true, canDisconnect: true, connectedAt: NOW },
  { id: 'acc-tt', platform: 'tiktok', name: 'cuetest', status: 'connected', connectedBy: 'You', mine: true, canDisconnect: true, connectedAt: NOW },
];
const PLATFORMS = {
  youtube: { setUp: true, audited: false, message: '', reviewNote: 'Uploads stay private until YouTube approves Cue.', quota: { used: 0, limit: 10000, remaining: 10000, uploadsLeft: 6, resetsAt: NOW } },
  tiktok: { setUp: true, audited: false, message: '', reviewNote: 'Videos go to your TikTok inbox as drafts until TikTok approves Cue.' },
};
const post = (over: Record<string, unknown>) => ({
  id: 'p1', platform: 'youtube', accountId: 'acc-yt', accountName: 'Cue Test Channel', source: { kind: 'export', id: 'exp-1', name: 'E2E publish' },
  title: 'Episode 12', scheduledAt: null, status: 'uploading', progress: 0.4, notes: [], privacy: 'private', createdAt: NOW, mine: true, ...over,
});
const EDIT_ROW = {
  id: 'edit-1', name: 'E2E publish', rev: 1, duration: 120, updatedAt: NOW, createdAt: NOW,
  show: { id: 'show-1', name: 'E2E show' }, take: { id: 'take-1', name: 'Take 1', key: 'take-1', thumbnail: false, audioOnly: false },
  exports: { state: 'ready', ready: 1, last: { id: 'exp-1', kind: 'video', format: 'mp4', resolution: '1920x1080', outdated: false, readyAt: NOW } },
};

async function mockSocial(page: Page, sent: unknown[]): Promise<{ setPosts: (p: unknown[]) => void }> {
  let posts: unknown[] = [];
  await page.route(`${API}/api/social/**`, async (route) => {
    const p = pathOf(route);
    const method = route.request().method();
    if (p.endsWith('/platforms')) return json(route, { success: true, platforms: PLATFORMS, categories: [{ id: '22', name: 'People & Blogs' }, { id: '27', name: 'Education' }] });
    if (p.endsWith('/accounts') && method === 'GET') return json(route, { success: true, accounts: ACCOUNTS });
    if (p.endsWith('/youtube/connect')) return json(route, { success: true, url: `${new URL(page.url()).origin}/dashboard/settings?s=connected&connected=youtube&name=Cue%20Test%20Channel` });
    if (p.endsWith('/compose')) {
      return json(route, { success: true, source: { kind: 'export', id: 'exp-1', name: 'E2E publish', aspect: '16:9', durationSec: 120, sizeBytes: 50_000_000, hasThumbnail: true, chapters: 3, short: false }, draft: { youtube: { title: 'Episode 12', description: 'About the show', tags: ['talk'] }, tiktok: { caption: 'New episode' }, chapterText: '0:00 Intro\n0:40 Guest\n1:30 Wrap' } });
    }
    if (p.endsWith('/posts') && method === 'POST') {
      sent.push(route.request().postDataJSON());
      posts = [post({}), post({ id: 'p2', platform: 'tiktok', accountId: 'acc-tt', accountName: 'cuetest', title: 'New episode', status: 'uploading', privacy: 'draft', notes: ['Goes to your TikTok inbox as a draft. Open TikTok to finish and post it.'] })];
      return json(route, { success: true, posts }, 201);
    }
    if (p.endsWith('/posts')) return json(route, { success: true, posts });
    return json(route, { success: false, message: 'not mocked' }, 404);
  });
  return { setPosts: (p) => { posts = p; } };
}

test('publishing: not set up says so calmly', async ({ page }) => {
  await signIn(page);
  const r = await page.request.get(`${API}/api/social/platforms`, { ignoreHTTPSErrors: true });
  const body = (await r.json().catch(() => ({}))) as { platforms?: { youtube?: { setUp?: boolean }; tiktok?: { setUp?: boolean } } };
  test.skip(Boolean(body.platforms?.youtube?.setUp || body.platforms?.tiktok?.setUp), 'this server has publishing credentials');
  await page.goto('/dashboard/settings?s=connected');
  await expect(page.getByText('Publishing to YouTube is not set up on this server yet.')).toBeVisible();
  await expect(page.getByText('Publishing to TikTok is not set up on this server yet.')).toBeVisible();
  await expect(page.getByTestId('platform-youtube').getByRole('button', { name: /Connect/ })).toHaveCount(0);
  await page.goto('/dashboard/library?tab=posts');
  await expect(page.getByTestId('posts-empty')).toContainText('not set up on this server yet');
});

test('publishing: mocked YouTube and TikTok, connect, compose, status, posts list', async ({ page }) => {
  test.setTimeout(120_000);
  const sent: unknown[] = [];
  await signIn(page);
  const mock = await mockSocial(page, sent);

  await page.goto('/dashboard/settings?s=connected');
  await expect(page.getByTestId('connected-account')).toHaveCount(2);
  await page.getByTestId('platform-youtube').getByRole('button', { name: 'Connect another' }).click();
  await expect(page.getByText('Connected Cue Test Channel on YouTube.')).toBeVisible();

  await page.route(`${API}/api/edits/all**`, (route) => json(route, { success: true, edits: [EDIT_ROW], total: 1, page: 1, limit: 30, hasMore: false, shows: [{ id: 'show-1', name: 'E2E show', edits: 1 }] }));
  await page.goto('/dashboard/library?tab=edits');
  await page.getByRole('button', { name: 'More for E2E publish' }).click();
  await page.getByRole('menuitem', { name: 'Publish last export' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByTestId('publish-account').filter({ hasText: 'Cue Test Channel' }).click();
  await dialog.getByTestId('publish-account').filter({ hasText: 'cuetest' }).click();
  await expect(dialog.getByTestId('yt-title')).toHaveValue('Episode 12');
  await expect(dialog.getByRole('radio', { name: 'Public' })).toBeDisabled();
  await dialog.getByTestId('publish-send').click();
  await expect(dialog.getByRole('alert')).toContainText('made for kids');
  await dialog.getByRole('radio', { name: 'No, not made for kids' }).click();
  await dialog.getByTestId('publish-send').click();
  await expect(dialog.getByTestId('post-row')).toHaveCount(2);
  await expect(dialog.getByText('Uploading 40%').first()).toBeVisible();

  const body = sent[0] as { source: { kind: string; id: string }; targets: Array<{ accountId: string; youtube?: { privacy: string; madeForKids: boolean; chapters: boolean }; tiktok?: { mode: string } }>; when: string; requestKey: string };
  expect(body.source).toEqual({ kind: 'export', id: 'exp-1' });
  expect(body.when).toBe('now');
  expect(body.requestKey).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
  expect(body.targets.find((t) => t.accountId === 'acc-yt')?.youtube).toMatchObject({ privacy: 'private', madeForKids: false, chapters: true });
  expect(body.targets.find((t) => t.accountId === 'acc-tt')?.tiktok?.mode).toBe('inbox');

  mock.setPosts([
    post({ status: 'published', progress: 1, url: 'https://youtu.be/abc123' }),
    post({ id: 'p2', platform: 'tiktok', accountId: 'acc-tt', accountName: 'cuetest', title: 'New episode', status: 'inbox', privacy: 'draft' }),
    post({ id: 'p3', title: 'Older one', status: 'failed', error: 'YouTube did not accept the title. Keep it under 100 characters, without < or >.' }),
  ]);
  await expect(dialog.getByText('Published').first()).toBeVisible({ timeout: 15_000 });
  await expect(dialog.getByRole('link', { name: /Open/ })).toHaveAttribute('href', 'https://youtu.be/abc123');
  await dialog.getByRole('button', { name: 'Done' }).click();

  await page.goto('/dashboard/library?tab=posts');
  await expect(page.getByText('In your TikTok drafts')).toBeVisible();
  const failed = page.locator('[data-testid="post-row"][data-status="failed"]');
  await expect(failed).toContainText('YouTube did not accept the title.');
  await expect(failed.getByRole('button', { name: 'Try again' })).toBeVisible();
});
