import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import type { Page } from '@playwright/test';
import { test, expect } from './support/test';
import { signIn } from './support/helpers';
import { API } from './support/editor';

/**
 * The content engine's two promises, against the real API and the
 * in-process fake of the platforms (backend SOCIAL_STUB, services/social/stub):
 * - publishing never fails silently: a scheduled post meets an expired
 *   sign-in, is held (not failed), the person gets an inbox line and an
 *   email, Publish shows the reconnect row, one click reconnects through the
 *   (fake) platform sign-in back to Publish, and the held post goes out; a
 *   passing outage is retried by itself;
 * - directed clipping: a prompt finds the part of the take about it, with
 *   the matched lines and signals on each clip; a transcript selection
 *   becomes a clip.
 *
 * Needs: the backend with SOCIAL_STUB=true, EMAIL_MODE=outbox (E2E_OUTBOX_DIR
 * = its EMAIL_OUTBOX_DIR), SOCIAL_RETRY_SCALE small, storage (MinIO) with
 * R2_* in this process's env too, and e2e/support/seed-content-engine.cjs
 * (run here). Skipped when the API has no fake platforms.
 */

const OUTBOX = process.env.E2E_OUTBOX_DIR ?? '';
type Json = Record<string, unknown>;

function seed(): { recordingId: string; exportId: string } {
  const out = execFileSync('node', [path.join(__dirname, 'support/seed-content-engine.cjs')], { encoding: 'utf8', env: { ...process.env, MONGODB_URI: process.env.E2E_MONGO_URI ?? '' } });
  return JSON.parse(out.trim().split('\n').pop() ?? '{}') as { recordingId: string; exportId: string };
}

async function call(page: Page, method: string, url: string, body?: unknown): Promise<{ status: number; body: Json }> {
  return page.evaluate(async ({ api, method, url, body }) => {
    const r = await fetch(`${api}${url}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => ({})) as Record<string, unknown> };
  }, { api: API, method, url, body });
}

const mails = (kind: string): Json[] => (OUTBOX && fs.existsSync(OUTBOX) ? fs.readdirSync(OUTBOX).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(fs.readFileSync(path.join(OUTBOX, f), 'utf8')) as Json).filter((m) => m.kind === kind) : []);

async function post(page: Page, id: string): Promise<Json> {
  return ((await call(page, 'GET', `/api/social/posts/${id}`)).body.post ?? {}) as Json;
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

/** The [data-w] words the page's selection touches, lowest and highest. */
const pickedWords = (page: Page) => page.evaluate(() => {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return [] as number[];
  const range = sel.getRangeAt(0);
  const ids = [...document.querySelectorAll<HTMLElement>('[data-w]')].filter((el) => range.intersectsNode(el)).map((el) => Number(el.dataset.w));
  return ids.length ? [Math.min(...ids), Math.max(...ids)] : [];
});

/**
 * Drags from the n-th word's left edge to the m-th word's right edge and returns the words selected. Content
 * above the transcript that fills in late (cards and lines with their own requests) can move the words between
 * reading a spot and pressing on it, so the press lands on the line before: seen 24..55 for 30..55 (the end of
 * the previous speaker's line) and 30..47 earlier. Each spot is read just before the mouse uses it, after the
 * words held still for 600 ms, and a drag that missed is cleared and done again (at most 4 times).
 */
async function dragSelect(page: Page, n: number, m: number): Promise<number[]> {
  const words = page.locator('[data-w]');
  const spot = async () => JSON.stringify([await words.nth(n).boundingBox(), await words.nth(m).boundingBox()]);
  const want = [Number(await words.nth(n).getAttribute('data-w')), Number(await words.nth(m).getAttribute('data-w'))];
  let picked: number[] = [];
  for (let attempt = 0; attempt < 4; attempt++) {
    let last = '';
    await expect.poll(async () => { const now = await spot(); const still = now === last; last = now; return still; }, { intervals: [600], timeout: 15_000 }).toBe(true);
    await page.evaluate(() => window.getSelection()?.removeAllRanges());
    const a = await words.nth(n).boundingBox();
    if (!a) throw new Error('words not laid out');
    await page.mouse.move(a.x + 2, a.y + a.height / 2);
    await page.mouse.down();
    const b = await words.nth(m).boundingBox();
    if (!b) throw new Error('words not laid out');
    await page.mouse.move(b.x + b.width - 2, b.y + b.height / 2, { steps: 12 });
    await page.mouse.up();
    picked = await pickedWords(page);
    if (picked[0] === want[0] && picked[1] === want[1]) return picked;
  }
  return picked;
}

const target = (accountId: string, title: string) => ({ accountId, youtube: { title, description: '', madeForKids: false, privacy: 'private', tags: [], categoryId: '22' } });

test.describe('content engine', () => {
  let ids: { recordingId: string; exportId: string };
  test.beforeAll(() => { ids = seed(); });

  test.beforeEach(async ({ page }) => {
    await signIn(page);
    const f = await call(page, 'POST', '/api/social/stub/fault', { reset: true });
    test.skip(f.status === 404, 'this API has no fake platforms (SOCIAL_STUB)');
  });

  test('a scheduled post meets an expired sign-in: held, alert, email, reconnect, then it goes out', async ({ page }) => {
    const accountId = await connectYoutube(page);
    const before = mails('notify_account_reconnect').length;
    await call(page, 'POST', '/api/social/stub/fault', { platform: 'youtube', fault: 'expired' });
    const made = await call(page, 'POST', '/api/social/posts', { source: { kind: 'export', id: ids.exportId }, when: 'at', scheduledAt: new Date(Date.now() + 4000).toISOString(), requestKey: `e2e-held-${Date.now()}`, targets: [target(accountId, 'E2E scheduled')] });
    expect(made.status).toBe(201);
    const postId = String((made.body.posts as Json[])[0].id);

    await expect.poll(async () => (await post(page, postId)).hold, { timeout: 60_000 }).toBe('reconnect');
    const held = await post(page, postId);
    expect(held.status).toBe('waiting');
    expect(String(held.error)).toMatch(/reconnect YouTube/);
    expect(mails('notify_account_reconnect').length).toBe(before + 1);
    const inbox = (await call(page, 'GET', '/api/notifications')).body.notifications as Array<{ kind: string; link?: string }>;
    const line = inbox.find((n) => n.kind === 'account_reconnect');
    expect(line?.link).toBe(`/dashboard/publish?reconnect=${accountId}`);

    // The alert's link: Publish shows the account's row and the post's held state.
    await page.goto(line?.link ?? '/dashboard/publish');
    await expect(page.getByTestId('health-banner')).toBeVisible();
    await expect(page.getByTestId(`health-row-${accountId}`)).toHaveAttribute('data-state', 'reconnect');
    await expect(page.getByTestId(`post-status-${postId}`)).toHaveAttribute('data-tone', 'held');

    await page.getByTestId(`reconnect-${accountId}`).click();
    await page.waitForURL(/\/dashboard\/publish/);
    await expect(page.getByTestId('health-resolved')).toHaveAttribute('data-ok', 'true');
    await expect.poll(async () => (await post(page, postId)).status, { timeout: 60_000 }).toBe('published');
    expect(String((await post(page, postId)).url)).toMatch(/youtu/);
    await expect(page.getByTestId('health-banner')).toHaveCount(0, { timeout: 15_000 });
  });

  test('a passing outage is retried by itself and the post goes out', async ({ page }) => {
    const accountId = await connectYoutube(page);
    await call(page, 'POST', '/api/social/stub/fault', { platform: 'youtube', fault: 'transient', count: 2 });
    const made = await call(page, 'POST', '/api/social/posts', { source: { kind: 'export', id: ids.exportId }, when: 'now', requestKey: `e2e-retry-${Date.now()}`, targets: [target(accountId, 'E2E retry')] });
    const postId = String((made.body.posts as Json[])[0].id);
    await expect.poll(async () => (await post(page, postId)).status, { timeout: 90_000 }).toBe('published');
    const faults = (await call(page, 'GET', '/api/social/stub/fault')).body.faults as Record<string, { fault: string; left: number }>;
    expect(faults.youtube.fault).toBe('none');
    const p = await post(page, postId);
    expect(p.hold).toBeUndefined();
    expect(p.failureKind).toBeUndefined();
  });

  test('a prompt finds clips about the topic, each with why it was picked', async ({ page }) => {
    await page.goto(`/dashboard/library/rec-${ids.recordingId}?tab=moments`);
    const form = page.getByTestId('find-clips');
    await expect(form).toBeVisible();
    await page.getByTestId('find-clips-prompt').fill('find clips about pricing');
    await page.getByTestId('find-clips-min').fill('10');
    await page.getByTestId('find-clips-max').fill('40');
    await page.getByTestId('find-clips-count').fill('2');
    await page.getByTestId('find-clips-submit').click();
    const run = page.locator('[data-testid^="clip-run-"]').filter({ hasText: 'pricing' }).first();
    await expect(run).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId('clip-run-keyword')).toBeVisible();
    const why = run.locator('[data-testid^="clip-why-"]').first();
    await expect(why).toContainText(/price|cost|subscription|dollars/i);
    const clips = (await call(page, 'GET', `/api/clips?recordingId=${ids.recordingId}`)).body.clips as Array<{ direction?: { source: string; lines: Array<{ text: string }>; prompt?: string }; endSec: number; startSec: number }>;
    const found = clips.filter((c) => c.direction?.prompt === 'find clips about pricing');
    expect(found.length).toBeGreaterThan(0);
    expect(found.length).toBeLessThanOrEqual(2);
    for (const c of found) {
      expect(c.direction?.source).toBe('keyword');
      expect(c.direction?.lines.some((l) => /price|cost/i.test(l.text))).toBe(true);
      expect(c.endSec - c.startSec).toBeLessThanOrEqual(40.5);
    }
  });

  test('a transcript selection becomes a clip', async ({ page }) => {
    await page.goto(`/dashboard/library/rec-${ids.recordingId}?tab=transcript`);
    const words = page.locator('[data-w]');
    await expect(words.nth(40)).toBeVisible({ timeout: 30_000 });
    // The Chapters card arrives after the words and pushes them down: a drag on positions read before that
    // started and ended on other words (18 selected instead of 26). Wait for it, then for the words to stay put.
    await expect(page.getByRole('region', { name: 'Chapters' })).toBeVisible({ timeout: 30_000 });
    // Both ends well inside the window: a drag that ends near its edge makes Chrome scroll while selecting,
    // and the end lands on another word (30..47 seen).
    await words.nth(42).evaluate((el) => el.scrollIntoView({ block: 'center' }));
    // The words under the drag are the ones meant (the clip is made from exactly these).
    const want = [Number(await words.nth(30).getAttribute('data-w')), Number(await words.nth(55).getAttribute('data-w'))];
    expect(await dragSelect(page, 30, 55)).toEqual(want);
    await page.getByTestId('clip-selection-make').click();
    await expect(page.getByTestId('clip-selection-done')).toBeVisible({ timeout: 30_000 });
    const clips = (await call(page, 'GET', `/api/clips?recordingId=${ids.recordingId}`)).body.clips as Array<{ direction?: { source: string }; transcript: string }>;
    const sel = clips.filter((c) => c.direction?.source === 'selection');
    expect(sel.length).toBe(1);
    // Exactly the selected words: the clip starts where the selection starts, never snapped back to a sentence start.
    expect(sel[0].transcript.split(' ')).toHaveLength(want[1] - want[0] + 1);
    expect(sel[0].transcript.startsWith((await words.nth(30).textContent())?.trim() ?? '?')).toBe(true);
  });
});
