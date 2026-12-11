import path from 'node:path';
import { execFileSync } from 'node:child_process';
import type { Page } from '@playwright/test';
import { test, expect } from './support/test';
import { signIn } from './support/helpers';
import { API } from './support/editor';

/**
 * Captions to YouTube (backend services/social/youtubeCaptions.ts): a long
 * video export published to the fake YouTube (SOCIAL_STUB) with caption
 * tracks in two languages, the transcript's own (English) and a translation
 * (Arabic, right to left). The composer offers the languages with English
 * ticked and says what the tracks cost in YouTube units; after the post goes
 * out, the fake YouTube holds both tracks as SRT with the RLE..PDF marks on
 * the Arabic line, and the post counts 800 caption units on top of the upload.
 *
 * Needs: the backend with SOCIAL_STUB=true, storage (R2 or MinIO) with R2_*
 * in this process's env too, and e2e/support/seed-captions-keys.cjs (run here).
 * Skipped when the API has no fake platforms.
 */

type Json = Record<string, unknown>;

function seed(): { recordingId: string; exportId: string } {
  const out = execFileSync('node', [path.join(__dirname, 'support/seed-captions-keys.cjs')], { encoding: 'utf8', env: { ...process.env, MONGODB_URI: process.env.E2E_MONGO_URI ?? '' } });
  return JSON.parse(out.trim().split('\n').pop() ?? '{}') as { recordingId: string; exportId: string };
}

async function call(page: Page, method: string, url: string, body?: unknown): Promise<{ status: number; body: Json }> {
  return page.evaluate(async ({ api, method, url, body }) => {
    const r = await fetch(`${api}${url}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => ({})) as Record<string, unknown> };
  }, { api: API, method, url, body });
}

async function connectYoutube(page: Page): Promise<string> {
  const c = await call(page, 'POST', '/api/social/accounts/youtube/connect', {});
  expect(c.status).toBe(200);
  await page.goto(String(c.body.url));
  await page.waitForURL(/\/dashboard\/settings/);
  const accs = (await call(page, 'GET', '/api/social/accounts')).body.accounts as Array<{ id: string; platform: string; status: string }>;
  const yt = accs.find((a) => a.platform === 'youtube');
  expect(yt?.status).toBe('connected');
  return yt?.id ?? '';
}

test.describe('captions to YouTube', () => {
  let ids: { recordingId: string; exportId: string };
  test.beforeAll(() => { ids = seed(); });

  test.beforeEach(async ({ page }) => {
    await signIn(page);
    const f = await call(page, 'POST', '/api/social/stub/fault', { reset: true });
    test.skip(f.status === 404, 'this API has no fake platforms (SOCIAL_STUB)');
  });

  test('a long video goes to the fake YouTube with English and Arabic caption tracks', async ({ page }) => {
    const accountId = await connectYoutube(page);

    // The composer's data: the transcript language first (ticked by default), then the translations.
    const compose = await call(page, 'GET', `/api/social/compose?kind=export&id=${ids.exportId}`);
    expect(compose.status).toBe(200);
    expect((compose.body.captions as Array<{ language: string; original: boolean }>).map((c) => `${c.language}:${c.original}`)).toEqual(['en:true', 'es:false', 'ar:false']);

    // The composer in the page (Publish > New post): English ticked, Spanish not, Arabic picked, the units line says 800.
    await page.goto('/dashboard/publish');
    await page.getByTestId('posts-new').click();
    await page.getByTestId('new-post-source').filter({ hasText: 'E2E captions cut' }).click();
    await page.getByTestId('publish-account').filter({ hasText: /YouTube|Stub/ }).first().click();
    await expect(page.getByTestId('yt-captions')).toBeVisible();
    await expect(page.getByTestId('yt-caption-en')).toBeChecked();
    await expect(page.getByTestId('yt-caption-es')).not.toBeChecked();
    await expect(page.getByTestId('yt-captions-quota')).toContainText('400');
    await page.getByTestId('yt-caption-ar').check();
    await expect(page.getByTestId('yt-captions-quota')).toContainText('800');
    await page.keyboard.press('Escape');

    const before = Number(((await call(page, 'GET', '/api/social/platforms')).body.platforms as { youtube?: { quota?: { used: number } } }).youtube?.quota?.used ?? 0);
    const made = await call(page, 'POST', '/api/social/posts', {
      source: { kind: 'export', id: ids.exportId }, when: 'now', requestKey: `e2e-captions-${Date.now()}`,
      targets: [{ accountId, youtube: { title: 'E2E captions', description: '', madeForKids: false, privacy: 'private', tags: [], categoryId: '22', captions: ['en', 'ar'] } }],
    });
    expect(made.status).toBe(201);
    const postId = String((made.body.posts as Json[])[0].id);
    await expect.poll(async () => ((await call(page, 'GET', `/api/social/posts/${postId}`)).body.post as Json).status, { timeout: 90_000 }).toBe('published');
    const post = (await call(page, 'GET', `/api/social/posts/${postId}`)).body.post as Json;
    const videoId = String(post.url).split('/').pop();

    const held = (await call(page, 'GET', `/api/social/stub/captions?videoId=${videoId}`)).body.captions as Array<{ language: string; name: string; srt: string }>;
    expect(held.map((c) => c.language)).toEqual(['en', 'ar']);
    expect(held[0].srt).toMatch(/^1\n00:00:00,000 --> 00:00:0\d,\d{3}\nHello and welcome/);
    expect(held[1].name).toBe('Translation');
    expect(held[1].srt).toContain('‫مرحبا بكم في برنامج اليوم.‬');
    expect((post.notes as string[] | undefined ?? []).join(' ')).not.toMatch(/captions/i);

    // Quota: the day's ledger grew by the upload plus 2 x 400 caption units.
    const after = Number(((await call(page, 'GET', '/api/social/platforms')).body.platforms as { youtube?: { quota?: { used: number } } }).youtube?.quota?.used ?? 0);
    expect(after - before).toBeGreaterThanOrEqual(800);
  });
});
