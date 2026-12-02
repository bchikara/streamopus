import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { request as httpRequest, type APIRequestContext, type Page } from '@playwright/test';
import { test, expect } from './support/test';
import { signIn } from './support/helpers';
import { API, api, findVideoTake } from './support/editor';
import { feedProblems } from '../backend/src/services/podcast/feedCheck';

/**
 * Podcast hosting end to end (backend controllers/podcast*.ts, frontend
 * components/tape/podcasts/): create a podcast from the Library's Podcasts
 * tab, fill its details and a 1400 x 1400 cover, publish an episode from an
 * MP3 export of the test take, then as a signed-out podcast app: read the
 * feed (Apple's required tags, the episode, its enclosure), HEAD and byte
 * ranges on the episode file, and the download counter (one listener counts
 * once a day; a later range, a probe and a bot do not). The podcast and the
 * edit are named "E2E podcast" and deleted at the end.
 */

const NAME = 'E2E podcast';
const TAKE = process.env.E2E_VIDEO_TAKE ?? findVideoTake();
const RENDER_MS = 480_000;
const PLAYER = 'E2E-Player/1.0 (podcast app test)';

type Body = Record<string, unknown> & { podcast?: { id: string; feedUrl: string; missing: unknown[] }; episodes?: Array<{ id: string; title: string; downloads: number; live: boolean; enclosureUrl?: string; media: { state: string } }>; podcasts?: Array<{ id: string; title: string }> };
const call = async (page: Page, method: string, p: string, body?: unknown) => (await api(page, method, p, body)) as unknown as { status: number; body: Body | null };

async function dropPodcasts(page: Page): Promise<void> {
  for (const p of (await call(page, 'GET', '/api/podcasts')).body?.podcasts ?? []) if (p.title.startsWith(NAME)) await call(page, 'DELETE', `/api/podcasts/${p.id}`);
}

function coverFile(): string {
  const file = path.join(os.tmpdir(), `e2e-podcast-cover-${Date.now()}.png`);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0xC7F000:s=1400x1400', '-frames:v', '1', file]);
  return file;
}

async function readyMp3Export(page: Page): Promise<{ editId: string; exportId: string }> {
  const made = await call(page, 'POST', '/api/edits', { recordingId: TAKE, name: NAME });
  expect(made.status).toBe(201);
  const editId = (made.body as { edit: { id: string } }).edit.id;
  const ex = await call(page, 'POST', `/api/edits/${editId}/exports`, { kind: 'audio', format: 'mp3' });
  expect([200, 202]).toContain(ex.status);
  const exportId = (ex.body as { export: { id: string } }).export.id;
  await expect.poll(async () => ((await call(page, 'GET', `/api/exports/${exportId}`)).body as { export?: { status: string } }).export?.status, { timeout: RENDER_MS, intervals: [3000] }).toBe('ready');
  return { editId, exportId };
}

async function createInLibrary(page: Page): Promise<string> {
  await page.goto('/dashboard/library?tab=podcasts');
  await page.getByRole('button', { name: 'New podcast' }).first().click();
  await page.getByLabel('Podcast name').fill(NAME);
  await page.getByRole('button', { name: 'Create podcast' }).click();
  await page.waitForURL(/\/dashboard\/library\/podcasts\/[0-9a-f]{24}$/);
  return page.url().split('/').pop() ?? '';
}

async function publishFromExport(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'New episode' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'New episode' });
  const source = dialog.getByLabel('Sound');
  await expect(source.locator('option', { hasText: `${NAME}` }).first()).toBeAttached({ timeout: 30_000 });
  const value = await source.locator('optgroup[label="Audio exports"] option', { hasText: NAME }).first().getAttribute('value');
  await source.selectOption(value ?? '');
  await dialog.getByLabel('Title').fill('E2E episode one & <two>');
  await dialog.getByLabel('Show notes').fill('Line one\n\n<a href="https://cue.invalid/notes">Notes</a>');
  await dialog.getByRole('radio', { name: 'Publish now' }).click();
  await dialog.getByTestId('episode-save').click();
  await expect(page.getByTestId('podcast-episode').first()).toHaveAttribute('data-status', 'live', { timeout: 120_000 });
}

async function readFeed(app: APIRequestContext, feedUrl: string): Promise<{ xml: string; enclosure: string; length: number }> {
  const res = await app.get(feedUrl);
  expect(res.status()).toBe(200);
  expect(res.headers()['content-type']).toContain('application/rss+xml');
  expect(res.headers().etag).toBeTruthy();
  expect(res.headers()['last-modified']).toBeTruthy();
  const xml = await res.text();
  expect(feedProblems(xml)).toEqual([]);
  expect(xml).toContain('<title>E2E episode one &amp; &lt;two&gt;</title>');
  expect(xml).toContain('<itunes:email>owner@cue.invalid</itunes:email>');
  const again = await app.get(feedUrl, { headers: { 'If-None-Match': res.headers().etag } });
  expect(again.status()).toBe(304);
  const m = /<enclosure url="([^"]+)" length="(\d+)" type="audio\/mpeg"\/>/.exec(xml);
  expect(m).not.toBeNull();
  return { xml, enclosure: (m?.[1] ?? '').replace(/&amp;/g, '&'), length: Number(m?.[2]) };
}

async function checkEnclosure(app: APIRequestContext, url: string, length: number): Promise<void> {
  const head = await app.head(url, { headers: { 'User-Agent': PLAYER } });
  expect(head.status()).toBe(200);
  expect(Number(head.headers()['content-length'])).toBe(length);
  expect(head.headers()['accept-ranges']).toBe('bytes');
  const first = await app.get(url, { headers: { Range: 'bytes=0-1023', 'User-Agent': PLAYER } });
  expect(first.status()).toBe(206);
  expect(first.headers()['content-range']).toBe(`bytes 0-1023/${length}`);
  expect((await first.body()).length).toBe(1024);
  const later = await app.get(url, { headers: { Range: `bytes=${length - 100}-`, 'User-Agent': PLAYER } });
  expect(later.status()).toBe(206);
  expect((await later.body()).length).toBe(100);
  expect((await app.get(url, { headers: { Range: `bytes=${length + 10}-` } })).status()).toBe(416);
}

/** Distribution tab: checklist with no failures, Apple ready; hiding the owner email takes it out of the feed and blocks Spotify. */
async function checkDistribution(page: Page, app: APIRequestContext, id: string, feedUrl: string) {
  await page.getByTestId('podcast-tab-distribution').click();
  await expect(page.getByTestId('podcast-distribution')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('[data-testid="dist-checks"] li[data-state="fail"]')).toHaveCount(0);
  await expect(page.getByTestId('dist-dir-apple')).toContainText('Ready to submit');
  await page.getByRole('radio', { name: 'Hidden' }).click();
  await expect(page.getByTestId('dist-email-line')).toContainText('Hidden from the feed');
  await expect(page.getByTestId('dist-dir-spotify')).toContainText('Needs owner email');
  expect(await (await app.get(feedUrl)).text()).not.toContain('owner@cue.invalid');
  const back = await call(page, 'PUT', `/api/podcasts/${id}/distribution/email`, { mode: 'temporary', days: 3 });
  expect(back.status).toBe(200);
  expect(await (await app.get(feedUrl)).text()).toContain('owner@cue.invalid');
  const live = await call(page, 'PUT', `/api/podcasts/${id}/distribution/directories/spotify`, { status: 'live', url: 'https://evil.invalid/x' });
  expect(live.status).toBe(400);
  await page.getByTestId('podcast-tab-episodes').click();
}

const downloadsOf = async (page: Page, id: string) => (await call(page, 'GET', `/api/podcasts/${id}`)).body?.episodes?.[0]?.downloads ?? -1;

test('podcast hosting: create, publish from an export, public feed, ranges, download stats', async ({ page }) => {
  test.setTimeout(700_000);
  await signIn(page);
  await page.goto('/dashboard/library');
  await dropPodcasts(page);
  const cover = coverFile();
  let editId = '';
  const app = await httpRequest.newContext({ ignoreHTTPSErrors: true, storageState: { cookies: [], origins: [] } });
  try {
    ({ editId } = await readyMp3Export(page));
    const id = await createInLibrary(page);
    const patched = await call(page, 'PATCH', `/api/podcasts/${id}`, { author: 'E2E Author', description: 'A test show & more', category: 'Technology', language: 'en', ownerEmail: 'owner@cue.invalid', ownerName: 'E2E Owner' });
    expect(patched.status).toBe(200);
    await page.reload();
    await page.getByTestId('podcast-tab-details').click();
    await page.getByTestId('podcast-cover-input').setInputFiles(cover);
    await expect(page.getByText(/Cover saved at 1400 x 1400/)).toBeVisible({ timeout: 30_000 });
    await page.getByTestId('podcast-tab-episodes').click();

    await publishFromExport(page);
    await page.reload();
    await expect(page.getByText('Ready to submit to podcast apps.')).toBeVisible();
    const feedUrl = await page.getByTestId('podcast-feed-url').innerText();
    expect(feedUrl.startsWith(API)).toBe(true);
    await checkDistribution(page, app, id, feedUrl);

    // Signed out, as a podcast app.
    expect((await app.get(`${API}/api/podcasts/${id}`)).status()).toBe(401);
    const { enclosure, length } = await readFeed(app, feedUrl);
    expect((await app.get(feedUrl.replace('feed.xml', 'cover.png'))).status()).toBe(200);
    await checkEnclosure(app, enclosure, length);

    // Download stats: the first range counted once; later ranges, a repeat, a probe and a bot are not.
    await expect.poll(() => downloadsOf(page, id)).toBe(1);
    await app.get(enclosure, { headers: { 'User-Agent': PLAYER } });
    await app.get(enclosure, { headers: { Range: 'bytes=0-1', 'User-Agent': 'AppleCoreMedia/1.0 probe' } });
    await app.get(enclosure, { headers: { 'User-Agent': 'curl/8.4.0' } });
    await app.get(enclosure, { headers: { 'User-Agent': 'Overcast/3.0 (+http://overcast.fm/)' } });
    await expect.poll(() => downloadsOf(page, id)).toBe(2);
    await page.reload();
    await expect(page.getByTestId('podcast-downloads-total')).toHaveText('2');
    await expect(page.getByTestId('podcast-episode-downloads').first()).toHaveText('2 downloads');

    // Deleting the podcast takes the feed down.
    expect((await call(page, 'DELETE', `/api/podcasts/${id}`)).status).toBe(200);
    expect((await app.get(feedUrl)).status()).toBe(404);
  } finally {
    await app.dispose();
    await dropPodcasts(page);
    if (editId) await call(page, 'DELETE', `/api/edits/${editId}`);
    fs.rmSync(cover, { force: true });
  }
});
