import { test, expect } from './support/test';
import type { Locator, Page } from '@playwright/test';
import { signIn } from './support/helpers';
import { api, editorUp, findVideoTake, removeEditsNamed } from './support/editor';

/**
 * Keyboard-only walk through the non-studio screens (docs/ACCESSIBILITY.md):
 * the skip link is the first Tab stop, every Tab stop shows a visible ring,
 * dialogs and menus take focus, keep Tab inside (dialogs), close on Escape and
 * give focus back to what opened them. The studio has its own pass.
 */

const NAME = 'E2E a11y keyboard';

/** The focused element's outline, so a stop without a ring fails. */
async function ringOf(page: Page): Promise<{ tag: string; style: string; width: number }> {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el) return { tag: 'none', style: 'none', width: 0 };
    const cs = getComputedStyle(el);
    const ring = cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0;
    const shadow = cs.boxShadow !== 'none';
    return { tag: el.tagName, style: ring ? cs.outlineStyle : shadow ? 'shadow' : 'none', width: ring ? parseFloat(cs.outlineWidth) : shadow ? 2 : 0 };
  });
}

/** Tab `n` times; every stop must be visible and show a focus ring. */
async function tabThrough(page: Page, n: number): Promise<void> {
  for (let i = 0; i < n; i++) {
    await page.keyboard.press('Tab');
    const r = await ringOf(page);
    // NEXTJS-PORTAL is the dev server's own issues badge, not part of the app (absent in production).
    if (r.tag === 'BODY' || r.tag === 'none' || r.tag === 'NEXTJS-PORTAL') continue;
    expect(r.style, `Tab stop ${i + 1} (${r.tag}) has no visible focus ring`).not.toBe('none');
    expect(r.width).toBeGreaterThanOrEqual(2);
  }
}

async function skipLinkFirst(page: Page): Promise<void> {
  await page.keyboard.press('Tab');
  const skip = page.getByRole('link', { name: 'Skip to content' });
  await expect(skip).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('main')).toBeFocused();
}

/** Opens with the keyboard, focus moves in, Escape closes, focus goes back to the opener. */
async function opensAndRestores(page: Page, opener: Locator, popup: Locator): Promise<void> {
  await opener.focus();
  await page.keyboard.press('Enter');
  await expect(popup).toBeVisible();
  await expect.poll(() => popup.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(popup).toBeHidden();
  await expect(opener).toBeFocused();
}

/** Tab and Shift+Tab never leave an open modal dialog. */
async function trapsFocus(page: Page, dialog: Locator, presses = 25): Promise<void> {
  // A dialog moves focus in after it paints (an effect): wait for that before the first Tab.
  await expect.poll(() => dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  for (let i = 0; i < presses; i++) {
    await page.keyboard.press(i % 5 === 4 ? 'Shift+Tab' : 'Tab');
    expect(await dialog.evaluate((el) => el.contains(document.activeElement)), `focus left the dialog after ${i + 1} presses`).toBe(true);
  }
}

test.describe('keyboard: home, library, settings', () => {
  test.beforeEach(async ({ page }) => { await signIn(page); });

  test('home: skip link, rings, account menu and Cmd+K', async ({ page }) => {
    await page.goto('/dashboard');
    await expect(page.getByRole('button', { name: 'Account menu' })).toBeVisible({ timeout: 120_000 });
    await skipLinkFirst(page);
    await tabThrough(page, 15);

    const account = page.getByRole('button', { name: 'Account menu' });
    await opensAndRestores(page, account, page.getByRole('menu', { name: 'Account' }));
    // Arrow keys move between menu items.
    await account.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menuitem', { name: 'Settings' })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('menuitem', { name: 'Help & guides' })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('menuitem', { name: 'Chat with support' })).toBeFocused();
    await page.keyboard.press('End');
    await expect(page.getByRole('menuitem', { name: 'Sign out' })).toBeFocused();
    await page.keyboard.press('Escape');

    await page.keyboard.press('ControlOrMeta+k');
    const palette = page.getByRole('dialog', { name: 'Go anywhere in your studio' });
    await expect(palette).toBeVisible();
    await expect(palette.getByRole('combobox')).toBeFocused();
    await trapsFocus(page, palette, 6);
    await page.keyboard.press('Escape');
    await expect(palette).toBeHidden();
  });

  test('notifications popover closes on Escape and returns focus', async ({ page }) => {
    await page.goto('/dashboard');
    const bell = page.getByTestId('notifications-bell');
    await expect(bell).toBeVisible({ timeout: 120_000 });
    await opensAndRestores(page, bell, page.getByRole('dialog', { name: 'Notifications' }));
  });

  test('library: rings, tabs move with arrow keys', async ({ page }) => {
    await page.goto('/dashboard/library');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 120_000 });
    await skipLinkFirst(page);
    await tabThrough(page, 20);
    const session = page.locator('a[href^="/dashboard/library/"]').first();
    if (await session.count()) {
      await session.click();
      const tabs = page.getByRole('tablist', { name: 'Session' });
      await expect(tabs).toBeVisible({ timeout: 120_000 });
      const selected = tabs.getByRole('tab', { selected: true });
      await selected.focus();
      const before = await selected.textContent();
      await page.keyboard.press('ArrowRight');
      await expect(tabs.getByRole('tab', { selected: true })).not.toHaveText(before ?? '');
      await expect(tabs.getByRole('tab', { selected: true })).toBeFocused();
      await expect(page.getByRole('tabpanel')).toBeVisible();
    }
  });

  test('settings: rings, switches report state, delete confirm returns focus', async ({ page }) => {
    await page.goto('/dashboard/settings');
    await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible({ timeout: 120_000 });
    await skipLinkFirst(page);
    await tabThrough(page, 20);
    for (const s of await page.getByRole('switch').all()) await expect(s).toHaveAttribute('aria-checked', /true|false/);

    await page.getByRole('link', { name: 'Account' }).first().click();
    const del = page.getByRole('button', { name: 'Delete my account' });
    if (await del.count()) {
      await del.focus();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('group', { name: 'This deletes everything, for good.' })).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('button', { name: 'Delete my account' })).toBeFocused();
    }
  });

  test('booking sheet traps focus and Escape returns to the page', async ({ page }) => {
    await page.goto('/dashboard/schedule?book=1');
    const sheet = page.getByRole('dialog', { name: 'Book a session' });
    await expect(sheet).toBeVisible({ timeout: 120_000 });
    await expect(page.getByLabel('What is it?')).toBeFocused();
    await trapsFocus(page, sheet);
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
  });
});

test.describe('keyboard: editor', () => {
  let takeId = '';
  let editId = '';
  test.beforeEach(async ({ page }) => {
    await signIn(page);
    takeId = findVideoTake();
    await page.goto('/dashboard');
    const made = await api(page, 'POST', '/api/edits', { recordingId: takeId, name: `${NAME} edit` });
    editId = (made.body!.edit as { id: string }).id;
  });
  test.afterEach(async ({ page }) => { await removeEditsNamed(page, takeId, NAME); });

  test('editor: panel tabs, shortcut sheet, export sheet', async ({ page }) => {
    await page.goto(`/dashboard/edit/${editId}`);
    await editorUp(page);
    await expect(page.getByRole('main', { name: 'Editor' })).toBeVisible();
    await skipLinkFirst(page);
    await tabThrough(page, 25);

    const tabs = page.getByRole('tablist', { name: 'Panels' });
    if (await tabs.count()) {
      await tabs.getByRole('tab', { selected: true }).focus();
      await page.keyboard.press('End');
      await expect(tabs.getByRole('tab').last()).toHaveAttribute('aria-selected', 'true');
      await expect(tabs.getByRole('tab').last()).toBeFocused();
      await page.keyboard.press('Home');
      await expect(tabs.getByRole('tab').first()).toBeFocused();
    }

    const help = page.getByRole('button', { name: 'Keyboard shortcuts' });
    const sheet = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
    await help.focus();
    await page.keyboard.press('Enter');
    await expect(sheet).toBeVisible();
    await trapsFocus(page, sheet, 10);
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await expect(help).toBeFocused();

    const exportBtn = page.getByRole('button', { name: /^Export/ }).first();
    await exportBtn.focus();
    await page.keyboard.press('Enter');
    const exportSheet = page.getByRole('dialog').filter({ hasText: 'Export' }).first();
    await expect(exportSheet).toBeVisible();
    await trapsFocus(page, exportSheet, 10);
    await page.keyboard.press('Escape');
    await expect(exportSheet).toBeHidden();
    await expect(exportBtn).toBeFocused();
  });

  test('editor sliders say their value with units', async ({ page }) => {
    await page.goto(`/dashboard/edit/${editId}`);
    await editorUp(page);
    for (const s of await page.getByRole('slider').all()) {
      if (!(await s.isVisible())) continue;
      await expect(s).toHaveAttribute('aria-valuetext', /\S/);
    }
  });
});
