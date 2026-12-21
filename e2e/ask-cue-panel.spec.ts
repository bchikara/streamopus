import type { Page, Route } from '@playwright/test';
import { test, expect } from './support/test';
import { signIn } from './support/helpers';
import { API } from './support/editor';

/**
 * The Ask Cue panel (frontend components/tape/agent/, lib/agent/), two ways.
 * No test ever reaches Anthropic.
 *
 * Mocked (every /api/agent and /api/social/accounts call answered by the
 * test, any stack): the app bar button opens the panel with tasks left and
 * the estimate; clear states for not set up, read-only and out of tasks;
 * ⌘K offers "Ask Cue: <text>" for a request it has no command for and starts
 * it; the run shows plain-text steps (a model line with markup stays text)
 * and an approval card with what, where (account), when and YouTube privacy;
 * Edit then Approve sends the token and only the changed words; Decline;
 * Review all approves the ticked ones; past tasks list status and cost; a
 * recording's "Turn into posts with Ask Cue" fills the task.
 *
 * Real backend (only when the API runs with AGENT_FAKE_MODEL=1, the
 * scripted model of backend services/agent/e2eModel.ts; skipped otherwise):
 * a task runs through the real loop and tools and ends Done with its steps;
 * `[slow]` is stopped with Stop; `[fail]` ends "Did not finish"; `[tool-fail]`
 * (a tool refused twice, nothing prepared) ends "Couldn't finish", the step
 * folded "×2", the answer shown once.
 */

const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const NOW = new Date().toISOString();
const LATER = new Date(Date.now() + 86_400_000).toISOString();

const usage = (o: Record<string, unknown> = {}) => ({ tasksAllowed: 25, tasksUsed: 3, tasksLeft: 22, dailyCap: 20, usedToday: 1, aiPoolUsd: 8, aiPoolLeftUsd: 7, estimateUsd: 0.15, enforced: true, readOnly: false, plan: 'pro', ...o });
const approval = (id: string, title: string) => ({
  id, tool: 'posts_schedule', summary: 's', status: 'pending', expiresAt: LATER, token: `tok-${id}`,
  preview: { platform: 'youtube', account_id: 'acc-yt', clip_id: 'clip-1', when: 'at', scheduled_at: LATER, fields: { title, description: 'From the show', privacy: 'private', tags: [] } },
});
const runOf = (o: Record<string, unknown> = {}) => ({
  id: 'run-1', status: 'done', task: 'Turn Episode 12 into posts', turns: 3, toolCalls: 4, costUsd: 0.1, estimateUsd: 0.15, counted: true, startedAt: NOW, endedAt: NOW,
  finalText: 'I drafted two posts. <b>Nothing</b> goes out until you approve.',
  steps: [
    { at: NOW, kind: 'text', text: 'Looking at <script>x</script> your recordings.' },
    { at: NOW, kind: 'tool', tool: 'clips_find', tier: 2, ok: true, ms: 900 },
    { at: NOW, kind: 'approval', tool: 'posts_schedule', tier: 3, ok: true, confirmationId: 'c1' },
  ],
  drafts: [{ id: 'd1', clipId: 'clip-1', accountId: 'acc-yt', platform: 'youtube', fields: { title: 'Best moment', description: 'From the show', privacy: 'private' } }],
  approvals: [approval('c1', 'Best moment'), approval('c2', 'Second moment')],
  ...o,
});

interface Mock { usage: Record<string, unknown>; available: boolean; startStatus?: number; startCode?: string; run: ReturnType<typeof runOf>; sent: Array<{ url: string; body: unknown }> }

async function mockAgent(page: Page, m: Mock): Promise<void> {
  await page.route(`${API}/api/social/accounts`, (route) => json(route, { success: true, accounts: [{ id: 'acc-yt', platform: 'youtube', name: 'Cue Test Channel', handle: '@cuetest', status: 'connected', connectedBy: 'You', mine: true, canDisconnect: true, connectedAt: NOW }] }));
  await page.route(`${API}/api/agent/**`, async (route) => {
    const url = new URL(route.request().url());
    const p = url.pathname;
    const method = route.request().method();
    if (method === 'POST') m.sent.push({ url: p, body: route.request().postDataJSON() });
    if (p.endsWith('/usage')) return json(route, { success: true, usage: m.usage, available: m.available });
    if (p.endsWith('/runs') && method === 'POST') {
      if (m.startStatus) return json(route, { success: false, code: m.startCode, message: 'refused' }, m.startStatus);
      return json(route, { success: true, run: { ...m.run, status: 'running', approvals: [], finalText: '' } }, 202);
    }
    if (p.endsWith('/runs')) return json(route, { success: true, runs: [{ id: 'run-0', status: 'stopped', task: 'An older task', toolCalls: 2, costUsd: 0.01, counted: false, startedAt: NOW, endedAt: NOW }] });
    if (p.endsWith('/events')) return route.fulfill({ status: 200, contentType: 'text/event-stream', body: 'event: end\ndata: {}\n\n' });
    if (p.endsWith('/stop')) return json(route, { success: true, run: { ...m.run, status: 'stopped' } });
    const conf = /\/confirmations\/([^/]+)\/(confirm|decline)$/.exec(p);
    if (conf) {
      const status = conf[2] === 'confirm' ? 'done' : 'declined';
      m.run = { ...m.run, approvals: m.run.approvals.map((a) => (a.id === conf[1] ? { ...a, status, token: undefined } : a)) } as typeof m.run;
      return json(route, { success: true, confirmation: m.run.approvals.find((a) => a.id === conf[1]) });
    }
    if (/\/runs\/[^/]+$/.test(p)) return json(route, { success: true, run: m.run });
    return json(route, { success: false }, 404);
  });
}

const panel = (page: Page) => page.getByTestId('ask-cue-panel');

test.describe('Ask Cue panel (mocked API)', () => {
  test('app bar opens it; tasks left and estimate; ⌘K starts a typed request; steps are text; approvals preview, edit, approve, decline, approve all; history', async ({ page }) => {
    const m: Mock = { usage: usage(), available: true, run: runOf(), sent: [] };
    await mockAgent(page, m);
    await signIn(page);
    await page.goto('/dashboard/library');
    await page.getByTestId('appbar-ask-cue').click();
    await expect(panel(page)).toBeVisible();
    await expect(page.getByTestId('ask-cue-left')).toHaveText('22 left');
    await expect(page.getByTestId('ask-cue-usage')).toHaveText('Uses 1 of your 22 tasks left this month.');
    await expect(page.getByLabel('What should Cue do?')).toBeFocused();

    await page.getByTestId('ask-cue-history-open').click();
    await expect(page.getByTestId('ask-cue-history')).toContainText('An older task');
    await expect(page.getByTestId('ask-cue-history')).toContainText('Not counted');
    await page.keyboard.press('Escape');
    await expect(panel(page)).toBeHidden();

    await page.keyboard.press('Control+k');
    await page.getByRole('combobox', { name: 'Go anywhere in your studio' }).fill('turn episode twelve into a week of posts');
    await expect(page.getByRole('option', { name: /Ask Cue: turn episode twelve/ })).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(panel(page)).toBeVisible();
    expect(m.sent.find((s) => s.url.endsWith('/runs'))?.body).toEqual({ task: 'turn episode twelve into a week of posts' });

    await expect(page.getByTestId('ask-cue-status')).toHaveText('Done');
    await expect(page.getByTestId('ask-cue-steps')).toContainText('Looking at <script>x</script> your recordings.');
    await expect(page.getByTestId('ask-cue-steps')).toContainText('Looked for the best clips');
    await expect(page.getByTestId('ask-cue-final')).toHaveText('I drafted two posts. <b>Nothing</b> goes out until you approve.');

    const first = page.getByTestId('ask-cue-approval').first();
    await expect(first).toContainText('Schedule a post on YouTube');
    await expect(first).toContainText('Cue Test Channel (@cuetest)');
    await expect(first).toContainText('private');
    await first.getByRole('button', { name: 'Edit' }).click();
    await first.getByLabel('Title').fill('A better title');
    await first.getByLabel('Privacy on YouTube').selectOption('unlisted');
    await first.getByTestId('ask-cue-approve').click();
    await expect(first).toHaveAttribute('data-status', 'done');
    expect(m.sent.find((s) => s.url.endsWith('/c1/confirm'))?.body).toEqual({ token: 'tok-c1', edits: { title: 'A better title', privacy: 'unlisted' } });

    const second = page.getByTestId('ask-cue-approval').nth(1);
    await second.getByTestId('ask-cue-decline').click();
    await expect(second).toHaveAttribute('data-status', 'declined');
  });

  // Owner report 2026-12-20: every tool failed, yet it said "Done", promised approvals, showed the answer twice and each retry.
  test('a run whose tools failed: honest heading, answer once, retried step folded, no approval promise', async ({ page }) => {
    const finalText = 'I could not read the Publisher drafts because of an error on Cue’s side.';
    const failed = runOf({
      finalText, approvals: [], drafts: [],
      steps: [
        { at: NOW, kind: 'text', text: 'Let me look at the Publisher drafts.' },
        { at: NOW, kind: 'tool', tool: 'publisher_drafts_list', tier: 1, ok: false, ms: 20 },
        { at: NOW, kind: 'tool', tool: 'publisher_drafts_list', tier: 1, ok: false, ms: 20 },
        { at: NOW, kind: 'text', text: finalText },
      ],
    });
    const m: Mock = { usage: usage(), available: true, run: failed, sent: [] };
    await mockAgent(page, m);
    await signIn(page);
    await page.goto('/dashboard/library');
    await page.getByTestId('appbar-ask-cue').click();
    await page.getByLabel('What should Cue do?').fill('Approve the Publisher drafts for tomorrow');
    await page.getByTestId('ask-cue-start').click();
    await expect(page.getByTestId('ask-cue-status')).toHaveText('Couldn’t finish');
    await expect(page.getByTestId('ask-cue-end')).not.toContainText('Nothing leaves Cue');
    await expect(page.getByTestId('ask-cue-final')).toHaveText(finalText);
    await expect(page.getByTestId('ask-cue-steps')).not.toContainText(finalText);
    await expect(page.getByTestId('ask-cue-steps').locator('li[data-failed="true"]')).toHaveCount(1);
    await expect(page.getByTestId('ask-cue-step-times')).toHaveText('×2');
  });

  test('Review all approves the ticked ones with their own tokens', async ({ page }) => {
    const m: Mock = { usage: usage(), available: true, run: runOf({ approvals: [approval('c1', 'One'), approval('c2', 'Two'), approval('c3', 'Three')] }), sent: [] };
    await mockAgent(page, m);
    await signIn(page);
    await page.goto('/dashboard/library');
    await page.getByTestId('appbar-ask-cue').click();
    await page.getByLabel('What should Cue do?').fill('Schedule my clips');
    await page.getByTestId('ask-cue-start').click();
    await page.getByTestId('ask-cue-review-all').click();
    await page.getByRole('region', { name: 'Approve several' }).getByRole('checkbox').nth(1).uncheck();
    await page.getByTestId('ask-cue-approve-all').click();
    await expect(page.locator('[data-testid="ask-cue-approval"][data-status="done"]')).toHaveCount(2);
    const confirms = m.sent.filter((s) => s.url.endsWith('/confirm'));
    expect(confirms.map((s) => s.url.split('/').slice(-2)[0])).toEqual(['c1', 'c3']);
    expect(confirms.map((s) => s.body)).toEqual([{ token: 'tok-c1' }, { token: 'tok-c3' }]);
  });

  for (const [name, mock, testState] of [
    ['not set up', { available: false }, 'unavailable'],
    ['read-only', { usage: usage({ readOnly: true }) }, 'read-only'],
    ['out of tasks', { usage: usage({ tasksUsed: 25, tasksLeft: 0 }) }, 'out'],
  ] as const) {
    test(`clear state: ${name}`, async ({ page }) => {
      const m: Mock = Object.assign({ usage: usage(), available: true, run: runOf(), sent: [] }, mock);
      await mockAgent(page, m);
      await signIn(page);
      await page.goto('/dashboard/library');
      await page.getByTestId('appbar-ask-cue').click();
      await expect(page.getByTestId('ask-cue-state')).toHaveAttribute('data-state', testState);
      await expect(page.getByTestId('ask-cue-start')).toBeDisabled();
    });
  }

  // The app bar's backdrop-blur made it the containing block for fixed children, so the panel opened 64 px tall.
  // It is portalled to body now: full viewport height on desktop and phone, its body scrolls, the box and Start show.
  for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    test(`opens full height at ${size.width}x${size.height}, outside the app bar`, async ({ page }) => {
      await page.setViewportSize(size);
      await mockAgent(page, { usage: usage(), available: true, run: runOf(), sent: [] });
      await signIn(page);
      await page.goto('/dashboard/library');
      if (size.width < 768) {
        // Phones: Ask Cue lives in the account menu (AppBar.tsx keeps four targets below md).
        await expect(page.getByTestId('appbar-ask-cue')).toBeHidden();
        await page.getByRole('button', { name: 'Account menu' }).click();
        await page.getByTestId('account-ask-cue').click();
      } else {
        await page.getByTestId('appbar-ask-cue').click();
      }
      await expect(panel(page)).toBeVisible();
      const sheet = page.locator('aside').filter({ has: panel(page) });
      await expect.poll(async () => (await sheet.boundingBox())?.height ?? 0).toBeGreaterThan(size.height - 2);
      const box = await sheet.boundingBox();
      expect(box?.y ?? -1).toBeLessThan(1);
      expect(await sheet.evaluate((el) => !!el.closest('header'))).toBe(false);
      expect(await panel(page).evaluate((el) => getComputedStyle(el.parentElement as HTMLElement).overflowY)).toBe('auto');
      await expect(page.getByLabel('What should Cue do?')).toBeInViewport({ ratio: 1 });
      await expect(page.getByTestId('ask-cue-start')).toBeInViewport({ ratio: 1 });
    });
  }

  test('a refused start says why (busy)', async ({ page }) => {
    const m: Mock = { usage: usage(), available: true, startStatus: 409, startCode: 'busy', run: runOf(), sent: [] };
    await mockAgent(page, m);
    await signIn(page);
    await page.goto('/dashboard/library');
    await page.getByTestId('appbar-ask-cue').click();
    await page.getByLabel('What should Cue do?').fill('Draft posts');
    await page.getByTestId('ask-cue-start').click();
    await expect(page.getByTestId('ask-cue-error')).toContainText('already working on a task');
  });

  test('Library row menu fills the recording-to-posts task', async ({ page }) => {
    const m: Mock = { usage: usage(), available: true, run: runOf(), sent: [] };
    await mockAgent(page, m);
    await signIn(page);
    await page.goto('/dashboard/library');
    const tools = page.getByTestId('quick-actions').first();
    // Wait for the Library to load before deciding it has no recordings (isVisible does not wait).
    await tools.waitFor({ state: 'visible', timeout: 30_000 }).catch(() => undefined);
    test.skip(!(await tools.isVisible().catch(() => false)), 'The test account has no recordings in its Library.');
    await tools.click();
    await page.getByTestId('quick-ask-cue').click();
    await expect(page.getByLabel('What should Cue do?')).toHaveValue(/^Find the best 5 clips in ".+", draft posts for my connected accounts, and schedule one a day starting tomorrow\.$/);
    expect(m.sent.filter((s) => s.url.endsWith('/runs'))).toHaveLength(0);
  });
});

test.describe('Ask Cue panel (real API, scripted model)', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
    const u = await page.evaluate(async (api) => (await fetch(`${api}/api/agent/usage`, { credentials: 'include', headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } })).json(), API) as { available?: boolean; usage?: { tasksLeft: number; enforced: boolean } };
    test.skip(u.available !== true, 'The API is not running with AGENT_FAKE_MODEL=1.');
    test.skip(Boolean(u.usage?.enforced) && (u.usage?.tasksLeft ?? 0) < 3, 'The test account has no Ask Cue tasks left.');
  });

  test('a task runs to Done; [slow] stops with Stop; [fail] says it did not finish; [tool-fail] says it could not finish', async ({ page }) => {
    await page.goto('/dashboard/library');
    const ask = async (task: string) => {
      await page.getByTestId('appbar-ask-cue').click();
      if (await page.getByRole('button', { name: 'New task' }).isVisible()) await page.getByRole('button', { name: 'New task' }).click();
      await page.getByLabel('What should Cue do?').fill(task);
      await page.getByTestId('ask-cue-start').click();
    };
    await ask('Look at my recordings and accounts');
    await expect(page.getByTestId('ask-cue-status')).toHaveText('Done', { timeout: 30_000 });
    await expect(page.getByTestId('ask-cue-steps')).toContainText('Looked at your recordings');
    await expect(page.getByTestId('ask-cue-final')).toContainText('Nothing was posted or scheduled.');

    await ask('Look slowly [slow]');
    await expect(page.getByTestId('ask-cue-stop')).toBeVisible();
    await page.getByTestId('ask-cue-stop').click();
    await expect(page.getByTestId('ask-cue-status')).toHaveText('Stopped', { timeout: 15_000 });
    await expect(page.getByTestId('ask-cue-end')).toContainText('not counted');

    await ask('Break please [fail]');
    await expect(page.getByTestId('ask-cue-status')).toHaveText('Did not finish', { timeout: 30_000 });

    await ask('Read the clips [tool-fail]');
    await expect(page.getByTestId('ask-cue-status')).toHaveText('Couldn’t finish', { timeout: 30_000 });
    await expect(page.getByTestId('ask-cue-step-times')).toHaveText('×2');
    await expect(page.getByTestId('ask-cue-final')).toHaveText('The clips could not be read, so nothing was prepared.');
    await expect(page.getByTestId('ask-cue-steps')).not.toContainText('nothing was prepared');
    await expect(page.getByTestId('ask-cue-end')).not.toContainText('Nothing leaves Cue');
  });
});
