import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { E2E, SIGNED_OUT, mongo, signIn } from './support/helpers';
import { API, api, editorUp, findVideoTake, removeEditsNamed, saved, seek } from './support/editor';

/**
 * Review comments and review links (backend services/review/, frontend
 * components/tape/review, lib/review) on the test account's two-person take:
 * - Library > Review: the owner comments at the player's time; the thread is listed with its time chip;
 * - Share for review: a "Can comment" link for 7 days is made and copied from the dialog;
 * - a reviewer with no account (a fresh browser context) opens the link, types only a name, comments
 *   with "@<owner>" and replies to the owner's thread; the owner gets comment_mention and comment_reply
 *   in the inbox and a mention email in the backend outbox (EMAIL_MODE=outbox);
 * - the owner resolves the thread; the reviewer sees it resolved after a reload and cannot resolve it;
 * - "Make view only" hides the comment box for the reviewer; Turn off shows the closed page;
 * - in the editor, a comment at SOURCE 12 s shows as a pin and at 0:12 in the Comments panel, moves to
 *   0:08 after 4 s before it are cut, and a comment inside the cut reads "On a removed part".
 * Everything it makes is removed at the end (edit "E2E review", the comments, the links).
 * The backend MUST run with EMAIL_MODE=outbox.
 */

const NAME = 'E2E review';
const REVIEWER = 'Riley Reviewer';
const OUTBOX = process.env.E2E_OUTBOX_DIR ?? path.resolve(__dirname, '../backend/.outbox');

interface Mail { to: string; subject: string; text?: string }
type Comments = { comments?: Array<{ id: string; parentId: string | null; body: string; resolved: boolean }>; people?: Array<{ id: string; name: string; owner?: boolean }> };
type Raw = { status: number; body: unknown };

const raw = (page: Page, method: string, p: string, body?: unknown) => api(page, method, p, body) as unknown as Promise<Raw>;
const commentsOf = async (page: Page, q: string) => ((await raw(page, 'GET', `/api/comments?${q}`)).body as Comments);
const mails = (to: string, subject: RegExp): Mail[] => (fs.existsSync(OUTBOX)
  ? fs.readdirSync(OUTBOX).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(fs.readFileSync(path.join(OUTBOX, f), 'utf8')) as Mail).filter((m) => m.to.toLowerCase() === to.toLowerCase() && subject.test(m.subject))
  : []);

async function clearTakeReview(page: Page, takeId: string): Promise<void> {
  for (const c of (await commentsOf(page, `take=${takeId}`)).comments ?? []) if (!c.parentId) await raw(page, 'DELETE', `/api/comments/${c.id}`);
  const links = ((await raw(page, 'GET', `/api/shares?take=${takeId}`)).body as { shares?: Array<{ id: string; state: string }> }).shares ?? [];
  for (const s of links) if (s.state === 'open') await raw(page, 'DELETE', `/api/shares/${s.id}`);
}

async function notificationsOf(page: Page): Promise<Array<{ kind: string; title: string }>> {
  return ((await raw(page, 'GET', '/api/notifications?limit=50')).body as { notifications?: Array<{ kind: string; title: string }> }).notifications ?? [];
}

test('review: take comments, share link, reviewer without account, mentions, resolve, view only, revoke, edit anchors', async ({ page, browser }) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const health = await (await page.request.get(`${API}/health/live`, { ignoreHTTPSErrors: true }).catch(() => null))?.json().catch(() => null) as { emailOutbox?: boolean } | null;
  test.skip(!health?.emailOutbox, 'the backend must run with EMAIL_MODE=outbox');
  // The owner's comment emails are on by default; make sure an earlier run or a settings test did not leave them off.
  mongo(`db.users.updateOne({email:"${E2E.email}"},{$pull:{"notificationPrefs.emailOff":{$in:["comment_mention","comment_reply"]}}})`);
  await signIn(page);
  const takeId = findVideoTake();
  test.skip(!takeId, 'the test account has no two-person video take (run recording.spec.ts first)');
  await clearTakeReview(page, takeId);
  await removeEditsNamed(page, takeId, NAME);
  const made = await api(page, 'POST', '/api/edits', { recordingId: takeId, name: NAME });
  expect(made.status).toBe(201);
  const editId = made.body!.edit!.id;
  const opened = (await raw(page, 'GET', `/api/edits/${editId}`)).body as { source: { sessionKey: string } };
  const reviewer = await browser.newContext({ ignoreHTTPSErrors: true, storageState: SIGNED_OUT });
  try {
    // ---- the owner comments on the take in the Library's Review tab
    await page.goto(`/dashboard/library/${opened.source.sessionKey}?take=${takeId}&review=1`);
    await expect(page.getByTestId('take-review')).toBeVisible();
    await page.getByTestId('review-player').evaluate((el: HTMLMediaElement) => { el.currentTime = 3; });
    await page.getByTestId('comment-box').getByRole('textbox').fill('E2E owner: tighten this opening');
    await expect(page.getByTestId('comment-time')).toContainText('0:03');
    await page.getByTestId('comment-box-send').click();
    const ownerThread = page.getByTestId('comment-thread').filter({ hasText: 'E2E owner' });
    await expect(ownerThread).toBeVisible();
    await expect(ownerThread.getByTestId('comment-jump')).toHaveText('0:03');
    const owner = ((await commentsOf(page, `take=${takeId}`)).people ?? []).find((p) => p.owner);
    expect(owner?.name).toBeTruthy();

    // ---- a review link that allows comments, for 7 days
    await page.getByTestId('share-open').click();
    await page.getByTestId('share-expiry').selectOption('7');
    await page.getByTestId('share-make').click();
    const url = await page.getByTestId('share-url').first().inputValue();
    expect(url).toMatch(/\/review\/[A-Za-z0-9_-]{43}$/);
    await page.keyboard.press('Escape');

    // ---- a reviewer without an account: name only, a mention of the owner, a reply
    const rp = await reviewer.newPage();
    await rp.goto(url);
    await expect(rp.getByTestId('review-title')).toBeVisible();
    await expect(rp.getByTestId('comment-thread').filter({ hasText: 'E2E owner' })).toBeVisible();
    await rp.getByTestId('reviewer-name').fill(REVIEWER);
    await rp.getByTestId('review-player').evaluate((el: HTMLMediaElement) => { el.currentTime = 6; });
    await rp.getByTestId('comment-box').locator('textarea').fill(`E2E reviewer: @${owner!.name} the sound dips here`);
    await rp.getByTestId('comment-box-send').click();
    const mine = rp.getByTestId('comment-thread').filter({ hasText: 'E2E reviewer' });
    await expect(mine).toBeVisible();
    await expect(mine.getByTestId('comment-mention')).toHaveText(`@${owner!.name}`);
    const theirs = rp.getByTestId('comment-thread').filter({ hasText: 'E2E owner' });
    await theirs.getByTestId('comment-reply-open').click();
    await theirs.getByTestId('reply-box').getByRole('textbox').fill('E2E reply: agreed');
    await theirs.getByTestId('reply-box-send').click();
    await expect(theirs.getByTestId('comment-reply')).toContainText('E2E reply: agreed');
    await expect(theirs.getByTestId('comment-resolve')).toHaveCount(0);

    // ---- the owner hears about it: inbox and the outbox
    await expect.poll(async () => (await notificationsOf(page)).filter((n) => n.title.includes(REVIEWER)).map((n) => n.kind).sort().join(','), { timeout: 20_000 })
      .toContain('comment_mention');
    expect((await notificationsOf(page)).some((n) => n.kind === 'comment_reply' && n.title.includes(REVIEWER))).toBe(true);
    await expect.poll(() => mails(E2E.email, new RegExp(`${REVIEWER} mentioned you`)).length, { timeout: 20_000 }).toBeGreaterThan(0);

    // ---- the owner resolves; the reviewer sees it resolved
    await page.reload();
    await ownerThread.getByTestId('comment-resolve').click();
    await expect(page.getByTestId('comment-thread').filter({ hasText: 'E2E owner' })).toHaveCount(0);
    await page.getByRole('radio', { name: 'Resolved' }).click();
    await expect(ownerThread).toHaveAttribute('data-resolved', 'true');
    await rp.reload();
    await rp.getByRole('radio', { name: 'All' }).click();
    await expect(rp.getByTestId('comment-thread').filter({ hasText: 'E2E owner' })).toHaveAttribute('data-resolved', 'true');

    // ---- view only, then turned off
    await page.getByTestId('share-open').click();
    await page.getByRole('button', { name: 'Make view only' }).first().click();
    // The change is a request: reloading the reviewer before it lands showed the comment page again.
    // The row reads "Can view" (and offers "Allow comments") only after the server answered.
    await expect(page.getByTestId('share-link').filter({ has: page.getByRole('button', { name: 'Allow comments' }) }).first()).toBeVisible();
    await rp.reload();
    await expect(rp.getByText('This link is for watching')).toBeVisible();
    await expect(rp.getByTestId('comment-box')).toHaveCount(0);
    await page.getByTestId('share-revoke').first().click();
    await expect(page.getByTestId('share-link').filter({ has: page.getByText('Turned off') }).first()).toBeVisible();
    await page.keyboard.press('Escape');
    await rp.reload();
    await expect(rp.getByTestId('review-closed')).toBeVisible();

    // ---- edit comments follow cuts
    expect((await raw(page, 'POST', '/api/comments', { edit: editId, at: 12, body: 'E2E edit: after the cut' })).status).toBe(201);
    expect((await raw(page, 'POST', '/api/comments', { edit: editId, at: 5, body: 'E2E edit: inside the cut' })).status).toBe(201);
    await page.goto(`/dashboard/edit/${editId}`);
    await editorUp(page);
    await page.getByRole('tab', { name: 'Comments' }).click();
    const after = page.getByTestId('comment-thread').filter({ hasText: 'after the cut' });
    await expect(after.getByTestId('comment-jump')).toHaveText('0:12');
    await expect(page.getByTestId('comment-pin')).toHaveCount(2);
    await seek(page, 4);
    await page.keyboard.press('s');
    await seek(page, 8);
    await page.keyboard.press('s');
    await page.getByTestId('edit-clip').nth(1).click({ position: { x: 10, y: 40 } });
    await page.keyboard.press('Delete');
    await saved(page);
    await expect(after.getByTestId('comment-jump')).toHaveText('0:08');
    await expect(page.getByTestId('comment-thread').filter({ hasText: 'inside the cut' }).getByTestId('comment-removed')).toHaveText('On a removed part');
    await expect(page.getByTestId('comment-pin')).toHaveCount(1);
    await page.getByTestId('comment-pin').click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { __cuePlayer: { time: number } }).__cuePlayer.time)).toBeCloseTo(8, 1);
  } finally {
    await reviewer.close();
    await clearTakeReview(page, takeId);
    await raw(page, 'DELETE', `/api/edits/${editId}`);
  }
});
