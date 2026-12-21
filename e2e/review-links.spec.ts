import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { SIGNED_OUT, signIn } from './support/helpers';
import { api, findVideoTake } from './support/editor';

/**
 * Review link controls and live review (tracker collab-comment-live-push,
 * collab-link-password, collab-link-download-toggle, collab-internal-comments,
 * collab-frame-annotations; backend services/review/, frontend components/tape/review):
 * - live comments: two reviewer browsers on one link; a comment from one shows
 *   in the other without a reload, well before the 60 s fallback poll;
 * - password: a link with a password shows only the password card; a wrong one
 *   says so, the right one opens the review;
 * - download: off by default (no Download button, the route answers 403); the
 *   owner turns it on and the button fetches a signed attachment link with the
 *   reviewer key in a header (so the download is credited to them) and opens it;
 * - activity: the owner's link activity lists the comment and the reviewer's download by name;
 * - internal: a Team only comment from the owner is marked internal for the
 *   owner and never shows on the review page;
 * - drawing: a reviewer draws a box on the frame with a comment; the thread is
 *   marked, and opening it shows the drawing on the frame.
 * Uses the test account's two-person video take; removes its links and comments at the end.
 */

type Raw = { status: number; body: unknown };
const raw = (page: Page, method: string, p: string, body?: unknown) => api(page, method, p, body) as unknown as Promise<Raw>;

async function clearTake(page: Page, takeId: string): Promise<void> {
  const c = (await raw(page, 'GET', `/api/comments?take=${takeId}`)).body as { comments?: Array<{ id: string; parentId: string | null }> };
  for (const x of c.comments ?? []) if (!x.parentId) await raw(page, 'DELETE', `/api/comments/${x.id}`);
  const links = ((await raw(page, 'GET', `/api/shares?take=${takeId}`)).body as { shares?: Array<{ id: string; state: string }> }).shares ?? [];
  for (const s of links) if (s.state === 'open') await raw(page, 'DELETE', `/api/shares/${s.id}`);
}

async function makeLink(page: Page, takeId: string, extra: Record<string, unknown> = {}): Promise<{ id: string; url: string }> {
  const r = await raw(page, 'POST', '/api/shares', { kind: 'take', id: takeId, access: 'comment', expiresInDays: 1, ...extra });
  expect(r.status).toBe(201);
  const share = (r.body as { share: { id: string; url: string } }).share;
  return { id: share.id, url: share.url };
}

test('review links: live comments, password, download, internal comments, drawing on the frame', async ({ page, browser }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const takeId = findVideoTake();
  test.skip(!takeId, 'the test account has no two-person video take (run recording.spec.ts first)');
  await clearTake(page, takeId);
  const a = await browser.newContext({ ignoreHTTPSErrors: true, storageState: SIGNED_OUT });
  const b = await browser.newContext({ ignoreHTTPSErrors: true, storageState: SIGNED_OUT });
  try {
    // ---- live comments between two reviewer browsers
    const live = await makeLink(page, takeId);
    const pa = await a.newPage();
    const pb = await b.newPage();
    await pa.goto(live.url);
    await pb.goto(live.url);
    await expect(pa.getByTestId('review-title')).toBeVisible();
    await expect(pb.getByTestId('review-title')).toBeVisible();
    // Both pages' sockets have joined the link's room (data-live="on"): from here every nudge arrives.
    await expect(pa.getByTestId('review-page')).toHaveAttribute('data-live', 'on');
    await expect(pb.getByTestId('review-page')).toHaveAttribute('data-live', 'on');
    await pa.getByTestId('reviewer-name').fill('Ana Live');
    await pa.getByTestId('comment-box').locator('textarea').fill('E2E live: shows up on the other page');
    await pa.getByTestId('comment-box-send').click();
    await expect(pb.getByTestId('comment-thread').filter({ hasText: 'E2E live' })).toBeVisible({ timeout: 10_000 });

    // ---- internal comment: badge for the owner, never on the review page
    expect((await raw(page, 'POST', '/api/comments', { take: takeId, at: 2, body: 'E2E internal: team only note', internal: true })).status).toBe(201);
    await pb.reload();
    await expect(pb.getByTestId('comment-thread').filter({ hasText: 'E2E live' })).toBeVisible();
    await expect(pb.getByText('E2E internal')).toHaveCount(0);

    // ---- drawing on the frame
    await pa.getByTestId('review-player').evaluate((el: HTMLMediaElement) => { el.pause(); el.currentTime = 4; });
    await pa.getByTestId('comment-box').locator('textarea').fill('E2E drawing: this corner');
    await pa.getByTestId('draw-start').click();
    await pa.getByTestId('draw-tool-box').click();
    const layer = pa.getByTestId('annotation-layer');
    await expect(layer).toHaveAttribute('data-drawing', 'true');
    const box = await layer.boundingBox();
    expect(box).not.toBeNull();
    await pa.mouse.move(box!.x + box!.width * 0.2, box!.y + box!.height * 0.2);
    await pa.mouse.down();
    await pa.mouse.move(box!.x + box!.width * 0.5, box!.y + box!.height * 0.5, { steps: 5 });
    await pa.mouse.up();
    await expect(layer).toHaveAttribute('data-shapes', '1');
    await pa.getByTestId('draw-done').click();
    await pa.getByTestId('comment-box-send').click();
    const drawn = pa.getByTestId('comment-thread').filter({ hasText: 'E2E drawing' });
    await expect(drawn.getByTestId('comment-has-drawing')).toBeVisible();
    await expect(layer).toHaveAttribute('data-shapes', '0');
    await drawn.getByTestId('comment-jump').click();
    await expect(layer).toHaveAttribute('data-shapes', '1');
    await expect(pb.getByTestId('comment-thread').filter({ hasText: 'E2E drawing' }).getByTestId('comment-has-drawing')).toBeVisible({ timeout: 10_000 });

    // ---- download: off by default, on from the owner's dialog
    await expect(pa.getByTestId('review-download')).toHaveCount(0);
    const token = live.url.slice(live.url.lastIndexOf('/') + 1);
    const apiBase = process.env.E2E_API_URL ?? 'https://localhost:8000';
    const off = await a.request.get(`${apiBase}/api/review/${token}/download`, { maxRedirects: 0 });
    expect(off.status()).toBe(403);
    expect((await raw(page, 'PATCH', `/api/shares/${live.id}`, { allowDownload: true })).status).toBe(200);
    await pa.reload();
    await expect(pa.getByTestId('review-download')).toBeVisible();
    // As the page does it: fetch with the reviewer key in X-Reviewer-Key (never the URL), then go to the signed link.
    const asked = pa.waitForResponse((r) => r.url().includes(`/api/review/${token}/download?json=1`));
    const nav = pa.waitForRequest((r) => r.url().includes('response-content-disposition') || r.url().includes('attachment'), { timeout: 15_000 }).catch(() => null);
    await pa.getByTestId('review-download').click();
    const answer = await asked;
    expect(answer.status()).toBe(200);
    expect(answer.request().headers()['x-reviewer-key']).toBeTruthy();
    expect(answer.url()).not.toContain('reviewer');
    expect(decodeURIComponent(String(((await answer.json()) as { url?: string }).url))).toContain('attachment');
    await nav;

    // ---- password
    const locked = await makeLink(page, takeId, { password: 'e2e secret words' });
    const pc = await b.newPage();
    await pc.goto(locked.url);
    await expect(pc.getByTestId('review-password')).toBeVisible();
    await expect(pc.getByTestId('review-title')).toHaveCount(0);
    await pc.getByTestId('review-password-input').fill('not it');
    await pc.getByTestId('review-password-open').click();
    await expect(pc.getByText('That password is not right.')).toBeVisible();
    await pc.getByTestId('review-password-input').fill('e2e secret words');
    await pc.getByTestId('review-password-open').click();
    await expect(pc.getByTestId('review-title')).toBeVisible();
    await expect(pc.getByTestId('comment-thread').filter({ hasText: 'E2E live' })).toBeVisible();

    // ---- the owner's side: the link's activity, the internal comment marked
    const activity = (await raw(page, 'GET', `/api/shares/${live.id}/activity`)).body as { activity?: Array<{ kind: string; name: string }> };
    expect((activity.activity ?? []).some((l) => l.kind === 'commented' && l.name === 'Ana Live')).toBe(true);
    expect((activity.activity ?? []).some((l) => l.kind === 'downloaded' && l.name === 'Ana Live')).toBe(true);
    const owned = (await raw(page, 'GET', `/api/comments?take=${takeId}`)).body as { comments?: Array<{ body: string; internal?: boolean }> };
    expect(owned.comments?.find((c) => c.body.startsWith('E2E internal'))?.internal).toBe(true);
  } finally {
    await clearTake(page, takeId);
    await a.close();
    await b.close();
  }
});
