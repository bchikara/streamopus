import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { test, expect } from './support/test';
import { signIn } from './support/helpers';
import { api, editorUp, seek } from './support/editor';

/**
 * Custom editor shortcuts (tracker edit-custom-shortcuts): Settings >
 * Keyboard shortcuts rebinds "split" from S to X; a browser key (Cmd+W) is
 * refused in words and a key another action uses offers "Use it here
 * instead"; the binding is saved on the account (another browser context
 * gets it from the server, not from this one's storage); in the editor the
 * Split button's tooltip and key chip show X, pressing X splits the clip and
 * S no longer does; Reset puts S back.
 *
 * Needs e2e/support/seed-captions-keys.cjs (a take with a camera track in the
 * stack's storage), run here.
 */

const NAME = 'E2E shortcuts';

function seed(): { recordingId: string } {
  const out = execFileSync('node', [path.join(__dirname, 'support/seed-captions-keys.cjs')], { encoding: 'utf8', env: { ...process.env, MONGODB_URI: process.env.E2E_MONGO_URI ?? '' } });
  return JSON.parse(out.trim().split('\n').pop() ?? '{}') as { recordingId: string };
}

const splitRow = (page: import('@playwright/test').Page) => page.locator('[data-testid="shortcut-row"][data-action="edit.split"]');

test('rebind split in Settings: saved on the account, works in the editor and shows in the tooltip', async ({ page, browser }) => {
  test.setTimeout(300_000);
  const { recordingId } = seed();
  await signIn(page);
  await api(page, 'PUT', '/api/prefs/shortcuts/editor', { prefs: null });

  await page.goto('/dashboard/settings?s=shortcuts');
  await expect(page.getByTestId('settings-shortcuts')).toBeVisible();
  const row = splitRow(page);
  await expect(row.getByTestId('shortcut-key').first()).toHaveText(/^S/);

  // A browser key is refused; a taken key (M = marker) is named with a way to move it.
  await row.getByTestId('shortcut-record').click();
  await page.keyboard.press('ControlOrMeta+w');
  await expect(row.getByRole('alert')).toContainText('belongs to the browser');
  await row.getByTestId('shortcut-record').click();
  await row.getByTestId('shortcut-record').click();
  await page.keyboard.press('m');
  await expect(row.getByRole('alert')).toContainText('Add a marker');
  await expect(row.getByTestId('shortcut-steal')).toBeVisible();

  // Take S away and give it X.
  await page.keyboard.press('Escape');
  await row.getByTestId('shortcut-key').filter({ hasText: /^S$/ }).getByRole('button').click();
  await row.getByTestId('shortcut-record').click();
  await page.keyboard.press('x');
  await expect(row.getByTestId('shortcut-key').filter({ hasText: /^X/ })).toBeVisible();
  await expect(row.getByTestId('shortcut-key').filter({ hasText: /^S$/ })).toHaveCount(0);

  // Stored on the account: the server has it, and a fresh browser with no local copy reads it.
  await expect.poll(async () => JSON.stringify((await api(page, 'GET', '/api/prefs/shortcuts')).body), { timeout: 10_000 }).toContain('"edit.split":["');
  const stored = (await api(page, 'GET', '/api/prefs/shortcuts')).body as unknown as { shortcuts: { editor: { changed: Record<string, string[]> } } };
  expect(stored.shortcuts.editor.changed['edit.split']).toContain('x');
  expect(stored.shortcuts.editor.changed['edit.split']).not.toContain('s');
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, storageState: await page.context().storageState() });
  const other = await ctx.newPage();
  await other.addInitScript(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('cue-keys:') || k.startsWith('cue-edit-keys:')) localStorage.removeItem(k); });
  await other.goto('/dashboard/settings?s=shortcuts');
  await expect(splitRow(other).getByTestId('shortcut-key').filter({ hasText: /^X/ })).toBeVisible();
  await ctx.close();

  // The editor: tooltip and key chip say X; X splits, S does nothing.
  const made = await api(page, 'POST', '/api/edits', { recordingId, name: NAME });
  expect(made.status).toBe(201);
  const editId = made.body!.edit!.id;
  try {
    await page.goto(`/dashboard/edit/${editId}`);
    await editorUp(page);
    const split = page.getByTestId('edit-split');
    await expect(split).toHaveAttribute('title', 'Split at the playhead (X)');
    await expect(page.getByTestId('edit-split-key')).toHaveText('X');
    const clips = page.getByTestId('edit-clip');
    const before = await clips.count();
    await seek(page, 1.5);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('s');
    await page.waitForTimeout(500);
    expect(await clips.count()).toBe(before);
    await page.keyboard.press('x');
    await expect(clips).toHaveCount(before + 1);
  } finally {
    await api(page, 'DELETE', `/api/edits/${editId}`);
  }

  // Reset from Settings: S is back.
  await page.goto('/dashboard/settings?s=shortcuts');
  await splitRow(page).getByTestId('shortcut-reset').click();
  await expect(splitRow(page).getByTestId('shortcut-key').first()).toHaveText(/^S/);
  await expect.poll(async () => ((await api(page, 'GET', '/api/prefs/shortcuts')).body as unknown as { shortcuts: { editor: unknown } }).shortcuts.editor, { timeout: 10_000 }).toBeNull();
});
