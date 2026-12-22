import type { Page, Route } from '@playwright/test';
import { test, expect } from './support/test';
import { E2E, mongo, signIn } from './support/helpers';
import { API } from './support/editor';

/**
 * Ask Cue's phase 2 jobs (agent-job-comment-triage, agent-job-episode-cleanup).
 * No test ever reaches Anthropic.
 *
 * Mocked (/api/agent answered by the test, any stack): the panel's job chips
 * fill the box; a group of comment replies is ONE card (commenter words shown
 * as text, never markup): untick one, edit another, one "Send N replies"
 * press sends the token with exactly those edits; Approve all is for posts only.
 *
 * Real backend (API with AGENT_FAKE_MODEL=1 and SOCIAL_STUB=1, skipped
 * otherwise): Publish > Comments "Reply with Ask Cue" fills the triage task;
 * the scripted model (`[replies]`, backend services/agent/e2eReplies.ts)
 * lists the inbox, drafts, and prepares one group; nothing is sent until
 * Send; then the kept replies are sent once and the left-out one waits.
 * A take's "Clean up with Ask Cue" fills the clean-up task with its ids.
 */

const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const NOW = new Date().toISOString();
const LATER = new Date(Date.now() + 86_400_000).toISOString();
const usage = { tasksAllowed: 25, tasksUsed: 3, tasksLeft: 22, dailyCap: 20, usedToday: 1, aiPoolUsd: 8, aiPoolLeftUsd: 7, estimateUsd: 0.15, enforced: true, readOnly: false, plan: 'pro' };

const group = {
  id: 'g1', tool: 'comments_send_replies', summary: 's', status: 'pending', expiresAt: LATER, token: 'tok-g1',
  preview: { count: 3, replies: [
    { comment_id: 'c1', platform: 'youtube', account: 'Chan', author: '@sam', comment: 'Which mic is that? <b>bold</b>', reply: 'An SM7B.', category: 'question' },
    { comment_id: 'c2', platform: 'youtube', account: 'Chan', author: '@ana', comment: 'Loved this one', reply: 'Thank you!', category: 'praise' },
    { comment_id: 'c3', platform: 'instagram', account: 'Ig', author: '@lee', comment: 'Great tips', reply: 'Glad it helped!', category: 'praise' },
  ] },
};

async function mockAgent(page: Page, sent: Array<{ url: string; body: unknown }>): Promise<void> {
  let run = { id: 'run-1', status: 'done', task: 'Reply to my comments', turns: 3, toolCalls: 4, costUsd: 0.1, estimateUsd: 0.15, counted: true, startedAt: NOW, endedAt: NOW, finalText: 'Your replies wait for you.', steps: [{ at: NOW, kind: 'approval', tool: 'comments_send_replies', tier: 3, ok: true }], drafts: [], approvals: [group] as Array<Record<string, unknown>> };
  await page.route(`${API}/api/social/accounts`, (route) => json(route, { success: true, accounts: [] }));
  await page.route(`${API}/api/agent/**`, async (route) => {
    const p = new URL(route.request().url()).pathname;
    const method = route.request().method();
    if (method === 'POST') sent.push({ url: p, body: route.request().postDataJSON() });
    if (p.endsWith('/usage')) return json(route, { success: true, usage, available: true });
    if (p.endsWith('/runs') && method === 'POST') return json(route, { success: true, run }, 202);
    if (p.endsWith('/runs')) return json(route, { success: true, runs: [] });
    if (p.endsWith('/events')) return route.fulfill({ status: 200, contentType: 'text/event-stream', body: 'event: end\ndata: {}\n\n' });
    if (/\/confirmations\/g1\/confirm$/.test(p)) {
      run = { ...run, approvals: [{ ...group, status: 'done', token: undefined, result: { status: 200, message: 'Sent 2 replies.' } }] };
      return json(route, { success: true, confirmation: run.approvals[0] });
    }
    if (/\/runs\/[^/]+$/.test(p)) return json(route, { success: true, run });
    return json(route, { success: false }, 404);
  });
}

const panel = (page: Page) => page.getByTestId('ask-cue-panel');

test.describe('Ask Cue jobs (mocked API)', () => {
  test('job chips fill the box; a reply group is one card: untick, edit, one Send with the edits', async ({ page }) => {
    const sent: Array<{ url: string; body: unknown }> = [];
    await mockAgent(page, sent);
    await signIn(page);
    await page.goto('/dashboard/library');
    await page.getByTestId('appbar-ask-cue').click();
    await expect(panel(page)).toBeVisible();
    await page.getByTestId('ask-cue-jobs').getByRole('button', { name: 'Reply to my comments' }).click();
    await expect(page.getByLabel('What should Cue do?')).toHaveValue(/one list of replies to approve/);
    await page.getByTestId('ask-cue-start').click();

    const card = page.getByTestId('ask-cue-reply-group');
    await expect(card).toContainText('Replies to 3 comments');
    await expect(card).toContainText('Which mic is that? <b>bold</b>');
    await expect(page.getByTestId('ask-cue-review-all')).toHaveCount(0);
    await card.getByRole('checkbox', { name: 'Send the reply to @lee' }).uncheck();
    await card.getByRole('button', { name: 'Edit the reply to @sam' }).click();
    await card.getByRole('textbox', { name: 'Reply to @sam' }).fill('A Shure SM7B, on a boom arm.');
    await expect(page.getByTestId('ask-cue-send-replies')).toHaveText(/Send 2 replies/);
    await page.getByTestId('ask-cue-send-replies').click();
    await expect(card).toHaveAttribute('data-status', 'done');
    await expect(page.getByTestId('ask-cue-reply-result')).toHaveText('Sent 2 replies.');
    expect(sent.find((s) => s.url.endsWith('/g1/confirm'))?.body).toEqual({ token: 'tok-g1', edits: { replies: { c1: 'A Shure SM7B, on a boom arm.', c3: '' } } });
  });
});

const TAG = 'E2E askcue triage';

async function call(page: Page, method: string, url: string, body?: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
  return page.evaluate(async ({ api, method, url, body }) => {
    const r = await fetch(`${api}${url}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => ({})) as Record<string, unknown> };
  }, { api: API, method, url, body });
}

function seedInbox(accountId: string): void {
  mongo(`
const u = db.users.findOne({email:"${E2E.email}"});
const ws = (u.currentWorkspaceId && db.workspaces.findOne({_id:u.currentWorkspaceId,"members.userId":u._id})) || db.workspaces.findOne({personalOf:u._id});
const acc = ObjectId("${accountId}");
db.engagecomments.deleteMany({accountId:acc});
[["askfan0", "Which microphone do you use?", "question"], ["askfan1", "Loved this episode, thank you", "praise"]].forEach(([handle, text, category], i) => db.engagecomments.insertOne({workspaceId:ws._id, accountId:acc, platform:"youtube",
  externalId:"e2eask-c" + i, threadId:"e2eask-c" + i, remoteVideoId:"e2eask1", author:{handle, platformId:"x"}, text, writtenAt:new Date(Date.now() - i * 60000), category, reason:"${TAG}", status:"new",
  purgeAt:new Date(Date.now() + 30 * 86400000), createdAt:new Date(), updatedAt:new Date()}));
print("ok")`);
}

const statusOf = (handle: string) => mongo(`print(db.engagecomments.findOne({"author.handle":"${handle}"}).status)`);

test.describe('Ask Cue jobs (real API, scripted model)', () => {
  test.afterAll(() => { mongo(`db.engagecomments.deleteMany({reason:"${TAG}"}); db.engagelogs.deleteMany({commentExternalId:/^e2eask-/})`); });

  test('Reply with Ask Cue: one group waits, Send sends the kept replies once', async ({ page }) => {
    await signIn(page);
    const u = (await call(page, 'GET', '/api/agent/usage')).body as { available?: boolean };
    test.skip(u.available !== true, 'The API is not running with AGENT_FAKE_MODEL=1.');
    test.skip((await call(page, 'GET', '/api/social/stub/broadcasts')).status !== 200, 'needs SOCIAL_STUB on the API');
    const c = await call(page, 'POST', '/api/social/accounts/youtube/connect', { purposes: ['publish', 'engage'] });
    await page.goto(String(c.body.url));
    await page.waitForURL(/\/dashboard\/settings/);
    const accs = (await call(page, 'GET', '/api/social/accounts')).body.accounts as Array<{ id: string; platform: string }>;
    seedInbox(accs.find((a) => a.platform === 'youtube')?.id ?? '');

    await page.goto('/dashboard/publish?tab=comments');
    await page.getByTestId('comments-ask-cue').click();
    const box = page.getByLabel('What should Cue do?');
    await expect(box).toHaveValue(/Go through my new comments/);
    await box.fill(`${await box.inputValue()} [replies]`);
    await page.getByTestId('ask-cue-start').click();
    const card = page.getByTestId('ask-cue-reply-group');
    await expect(card).toBeVisible({ timeout: 30_000 });
    expect(statusOf('askfan0')).toBe('new');
    await card.getByRole('checkbox', { name: 'Send the reply to askfan1' }).uncheck();
    await page.getByTestId('ask-cue-send-replies').click();
    await expect(card).toHaveAttribute('data-status', 'done', { timeout: 15_000 });
    expect(statusOf('askfan0')).toBe('sent');
    expect(statusOf('askfan1')).toBe('new');
  });

  test('a take\'s "Clean up with Ask Cue" fills the clean-up task', async ({ page }) => {
    await signIn(page);
    await page.goto('/dashboard/library');
    const row = page.locator('a[href^="/dashboard/library/"]').first();
    await row.waitFor({ state: 'visible', timeout: 30_000 }).catch(() => undefined);
    test.skip(!(await row.isVisible().catch(() => false)), 'The test account has no recordings in its Library.');
    await row.click();
    const btn = page.getByTestId('take-ask-cue-cleanup');
    await btn.waitFor({ state: 'visible', timeout: 30_000 }).catch(() => undefined);
    test.skip(!(await btn.isVisible().catch(() => false)), 'The first recording cannot be edited yet.');
    await btn.click();
    await expect(page.getByLabel('What should Cue do?')).toHaveValue(/^Clean up (edit [a-f0-9]{24} of )?recording [a-f0-9]{24}: remove the filler words and long silences, add chapters, then export it as an MP4\.$/);
  });
});
