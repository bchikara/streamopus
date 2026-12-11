import type { Page } from '@playwright/test';
import { test, expect } from './support/test';
import { mongo } from './support/helpers';
import { API } from './support/editor';

/**
 * Stream presets, stream listings and drips (stream-platform-presets,
 * stream-titles-schedule, social-crosspost-drip), against the real API and
 * the in-process fake platforms (backend SOCIAL_STUB):
 * - pick a preset on a setup destination and see its settings and warning;
 * - list a booking on YouTube: the fake broadcast is created with the title
 *   and time, moved when the booking moves, deleted when it is cancelled;
 * - drip 5 clips over a week into the posting times, then cancel the drip.
 *
 * Needs: the backend with SOCIAL_STUB=true and E2E_MONGO_URI for the seed.
 * Skipped when the API has no fake platforms.
 */

type Json = Record<string, unknown>;

async function call(page: Page, method: string, url: string, body?: unknown): Promise<{ status: number; body: Json }> {
  return page.evaluate(async ({ api, method, url, body }) => {
    const r = await fetch(`${api}${url}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => ({})) as Record<string, unknown> };
  }, { api: API, method, url, body });
}

async function stubOn(page: Page): Promise<boolean> {
  return (await call(page, 'GET', '/api/social/stub/broadcasts')).status === 200;
}

async function youtubeAccount(page: Page): Promise<string> {
  const c = await call(page, 'POST', '/api/social/accounts/youtube/connect', { purposes: ['publish', 'live'] });
  expect(c.status).toBe(200);
  await page.goto(String(c.body.url));
  await page.waitForURL(/\/dashboard\/settings/);
  const accs = (await call(page, 'GET', '/api/social/accounts')).body.accounts as Array<{ id: string; platform: string }>;
  const yt = accs.find((a) => a.platform === 'youtube');
  expect(yt).toBeTruthy();
  return yt?.id ?? '';
}

const day = (n: number): string => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

test('pick a stream preset and see its settings', async ({ page }) => {
  await page.goto('/dashboard/setups');
  const made = await call(page, 'POST', '/api/setups', { name: `Presets ${Date.now()}`, quality: '1080p', destinations: [{ platform: 'twitch', rtmpUrl: 'rtmp://live.twitch.tv/app', streamKey: 'live_e2e_1234' }] });
  expect(made.status).toBe(201);
  const id = String((made.body.setup as Json).id);
  await page.goto(`/dashboard/setups?setup=${id}&mode=destinations`);
  const row = page.getByTestId('stream-settings').first();
  await expect(row.getByTestId('preset-line')).toHaveText('1920x1080 · 30 fps · 6,000 kbps · keyframe 2 s · AAC 160 kbps 48 kHz');
  await row.getByLabel('Stream settings').selectOption('720p');
  await expect(row.getByTestId('preset-line')).toHaveText('1280x720 · 30 fps · 4,500 kbps · keyframe 2 s · AAC 160 kbps 48 kHz');
  await row.getByLabel('Stream settings').selectOption('vertical');
  await expect(row.getByTestId('preset-line')).toHaveText(/^1080x1920/);
  await expect(row.getByTestId('platform-limit-warning')).toContainText('Twitch shows a vertical stream');
  await row.getByLabel('Stream settings').selectOption('1080p60');
  await expect(row.getByTestId('platform-limit-warning').first()).toContainText(/fps/);
  await page.getByRole('button', { name: 'Save setup' }).click();
  await expect.poll(async () => (((await call(page, 'GET', '/api/setups')).body.setups as Json[]).find((s) => s.id === id)?.destinations as Json[] | undefined)?.[0]?.preset).toBe('1080p60');
});

test('a listed booking makes, moves and cancels the fake YouTube broadcast', async ({ page }) => {
  await page.goto('/dashboard');
  test.skip(!(await stubOn(page)), 'needs SOCIAL_STUB on the API');
  const accountId = await youtubeAccount(page);
  const setup = await call(page, 'POST', '/api/setups', { name: `Listing ${Date.now()}`, destinations: [{ platform: 'youtube', accountId, live: { privacy: 'unlisted' } }] });
  expect(setup.status).toBe(201);
  const s = await call(page, 'POST', '/api/sessions', { name: 'Listed show', date: day(2), startTime: '18:00', endTime: '19:00', timezone: 'UTC' });
  expect(s.status).toBe(201);
  const sessionId = String((s.body.session as Json)._id ?? (s.body.session as Json).id);
  const title = `E2E listing ${Date.now()}`;
  const mine = async () => ((await call(page, 'GET', '/api/social/stub/broadcasts')).body.broadcasts as Json[]).find((b) => b.title === title);

  await page.goto(`/dashboard/schedule/${sessionId}/stream`);
  const card = page.getByTestId('listing-youtube');
  await card.getByLabel('Title').fill(title);
  await card.getByLabel('Description').fill('Made by the e2e run');
  await card.getByRole('button', { name: 'Save listing' }).click();
  await expect(card.getByTestId('listing-state')).toHaveText('Upcoming on YouTube');
  await expect.poll(async () => (await mine())?.scheduledStartTime).toBe(`${day(2)}T18:00:00.000Z`);

  expect((await call(page, 'PUT', `/api/sessions/${sessionId}`, { startTime: '20:30', endTime: '21:30' })).status).toBe(200);
  await expect.poll(async () => (await mine())?.scheduledStartTime).toBe(`${day(2)}T20:30:00.000Z`);

  expect((await call(page, 'PUT', `/api/sessions/${sessionId}`, { status: 'cancelled' })).status).toBe(200);
  await expect.poll(async () => (await mine())?.deleted).toBe(true);
});

test('drip 5 clips over a week into the posting times, then cancel the drip', async ({ page }) => {
  await page.goto('/dashboard');
  test.skip(!(await stubOn(page)), 'needs SOCIAL_STUB on the API');
  await youtubeAccount(page);
  const show = await call(page, 'POST', '/api/projects', { name: `Drip show ${Date.now()}` });
  expect(show.status).toBe(201);
  const showId = String((show.body.show as Json).id);
  const tag = `drip-${Date.now()}`;
  mongo(`const p = db.projects.findOne({_id: ObjectId('${showId}')}); const r = db.recordings.insertOne({projectId: p._id, name: 'Take', status: 'ready', duration: 600, createdAt: new Date(), updatedAt: new Date()}).insertedId;
    for (let k = 0; k < 5; k++) db.clips.insertOne({recordingId: r, projectId: p._id, userId: p.userId, title: '${tag} ' + (k + 1), transcript: 'A moment about creators number ' + (k + 1) + '.', startSec: k * 60, endSec: k * 60 + 30, status: 'ready', s3Key: 'clips/e2e/' + k + '.mp4', size: 2000000, aspectRatio: '9:16', score: 70, createdAt: new Date(), updatedAt: new Date()});`);
  const slots = [0, 1, 2, 3, 4, 5, 6].flatMap((d) => [{ day: d, minute: 9 * 60 }, { day: d, minute: 17 * 60 }]);
  expect((await call(page, 'PUT', '/api/social/schedule', { timeZone: 'UTC', slots })).status).toBe(200);

  await page.goto('/dashboard/publish');
  await page.getByTestId('posts-drip').click();
  const dialog = page.getByRole('dialog', { name: 'Drip clips' });
  for (let k = 1; k <= 5; k++) await dialog.getByText(`${tag} ${k}`, { exact: true }).click();
  await dialog.getByText('Stub YouTube channel').click();
  await dialog.getByLabel('Over how many days').selectOption('7');
  await dialog.getByTestId('drip-plan-button').click();
  await expect(dialog.getByTestId('drip-plan-time')).toHaveCount(5);
  await dialog.getByTestId('drip-schedule').click();
  await expect(dialog).toBeHidden();

  const card = page.getByTestId('drip-card').first();
  await expect(card).toContainText('5 waiting');
  const drips = (await call(page, 'GET', '/api/social/drips')).body.drips as Array<{ id: string; items: Array<{ at: string; posts: Json[] }> }>;
  const drip = drips[0];
  expect(drip.items).toHaveLength(5);
  const days = new Set(drip.items.map((i) => i.at.slice(0, 10)));
  expect(days.size).toBe(5);
  expect(Date.parse(drip.items[4].at) - Date.parse(drip.items[0].at)).toBeGreaterThanOrEqual(3 * 86_400_000);
  expect(drip.items.every((i) => i.posts.length === 1 && i.posts[0].status === 'scheduled')).toBe(true);

  await card.getByTestId('drip-cancel').click();
  await card.getByTestId('drip-cancel-yes').click();
  await expect(page.getByTestId('drip-card')).toHaveCount(0);
  const statuses = mongo(`print(JSON.stringify(db.socialposts.find({dripId: ObjectId('${drip.id}')}).toArray().map((p) => p.status)))`);
  expect(JSON.parse(statuses.trim().split('\n').pop() ?? '[]')).toEqual(['cancelled', 'cancelled', 'cancelled', 'cancelled', 'cancelled']);
});
