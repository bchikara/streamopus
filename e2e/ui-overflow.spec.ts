import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { SIGNED_OUT, hostEntersStudio, resetSession } from './support/helpers';
import { api } from './support/editor';
import { findClippedFocus, findClippedShadows, findHoverIssues, findOverflow, type OverflowIssue, type RoundedIssue } from './support/overflow';

/**
 * No clipped, trapped, off-screen or overflowing UI (docs/UI_OVERFLOW_AUDIT.md): walks the main pages at 390 and
 * 1440 px, opens the app bar's menus and each page's own menus, and fails on any issue e2e/support/overflow.ts finds:
 * a fixed overlay trapped by a blurred or transformed ancestor (the Ask Cue panel that was 64 px tall), a menu or
 * control cut by an overflow:hidden card, a menu off the screen, a label wider than its button, a pill row that runs
 * past its card, or a page that scrolls sideways. Each issue is printed with the element and where it was found.
 */

const TAKE = '6af40471c845a38a4dc6ee31'; // e2e/support/seed-content-engine.cjs; the take page is skipped without it

const PAGES = ['/dashboard', '/dashboard/library', '/dashboard/publish', '/dashboard/publish?tab=comments', '/dashboard/tools', '/dashboard/setups', '/dashboard/settings', '/dashboard/schedule'];
const PUBLIC = ['/', '/pricing', '/signin', '/signup'];

/** A menu item clicked just before can still be navigating; a goto that lands on that is aborted, so try once more. */
async function go(page: Page, path: string): Promise<void> {
  await page.goto(path).catch(async () => { await page.waitForTimeout(1000); await page.goto(path); });
  await settle(page);
}

async function settle(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => undefined);
  await page.waitForTimeout(400);
}

/** Every menu, dialog and popover a click on a page's own buttons opens (aria-haspopup, or collapsed aria-expanded). */
async function openEach(page: Page, where: string, found: Array<OverflowIssue & { at: string }>): Promise<void> {
  const triggers = page.locator('button[aria-haspopup]:visible, button[aria-expanded="false"]:visible');
  const n = Math.min(await triggers.count(), 20);
  for (let i = 0; i < n; i += 1) {
    const t = triggers.nth(i);
    const label = ((await t.getAttribute('aria-label').catch(() => null)) ?? (await t.innerText().catch(() => ''))).trim().slice(0, 40);
    if (/delete|remove|sign out|dev tools/i.test(label)) continue;
    if (!(await t.click({ timeout: 3000 }).then(() => true).catch(() => false))) continue;
    await page.waitForTimeout(400);
    for (const i2 of await findOverflow(page)) found.push({ ...i2, at: `${where} > ${label || 'menu'}` });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
    if (new URL(page.url()).pathname !== where.split('?')[0]) await go(page, where);
  }
}

/** The take page's tabs (Session tablist), each opened in turn: a tab's panel can widen the one-column grid on a phone. */
async function eachTab(page: Page, where: string, found: Array<OverflowIssue & { at: string }>): Promise<void> {
  const tabs = page.getByRole('tablist', { name: 'Session' }).getByRole('tab');
  const n = await tabs.count();
  for (let i = 0; i < n; i += 1) {
    const t = tabs.nth(i);
    const label = (await t.innerText().catch(() => '')).trim();
    await t.click();
    await settle(page);
    for (const x of await findOverflow(page)) found.push({ ...x, at: `${where} > tab ${label}` });
  }
}

/** Rounded UI (docs/ROUNDED_UI_AUDIT.md): hover fills past rounded corners, hovers that move layout, cut shadows and focus rings. */
async function roundedOn(page: Page, at: string, found: Array<(OverflowIssue | RoundedIssue) & { at: string }>): Promise<void> {
  for (const i of await findClippedShadows(page)) found.push({ ...i, at });
  for (const i of await findHoverIssues(page, 60)) found.push({ ...i, at });
  for (const i of await findClippedFocus(page, 30)) found.push({ ...i, at });
}

function report(found: Array<(OverflowIssue | RoundedIssue) & { at: string }>): string {
  const seen = new Set<string>();
  return found.filter((f) => { const k = `${f.kind}|${f.el}`; if (seen.has(k)) return false; seen.add(k); return true; })
    .map((f) => `${f.at}: ${f.kind} ${f.el} - ${f.detail}`).join('\n');
}

for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
  test.describe(`${viewport.width} px`, () => {
    test.use({ viewport });

    test('app pages and their menus', async ({ page }) => {
      test.setTimeout(600_000);
      const found: Array<OverflowIssue & { at: string }> = [];
      await go(page, '/dashboard');
      // An edit can be made only when the seeded take exists: that also says the take page can open.
      const made = await api(page, 'POST', '/api/edits', { recordingId: TAKE, name: 'E2E ui overflow' }).catch(() => null);
      const edit = (made?.body as unknown as { edit?: { id: string } } | undefined)?.edit?.id;
      const take = Boolean(edit);
      const pages = [...PAGES, ...(take ? [`/dashboard/library/${TAKE}`] : []), ...(edit ? [`/dashboard/edit/${edit}`] : [])];
      try {
        for (const path of pages) {
          await go(page, path);
          for (const i of await findOverflow(page)) found.push({ ...i, at: path });
          if (path === `/dashboard/library/${TAKE}`) await eachTab(page, path, found);
          await openEach(page, path, found);
        }
        // The app bar's own panels: Ask Cue (portalled), notifications, account.
        await go(page, '/dashboard');
        for (const name of [/Ask Cue/, /Notifications/, /Account menu/]) {
          const b = page.locator('header').getByRole('button', { name }).first();
          if (!(await b.isVisible().catch(() => false))) continue;
          await b.click();
          await page.waitForTimeout(400);
          for (const i of await findOverflow(page)) found.push({ ...i, at: `app bar > ${name.source}` });
          await page.keyboard.press('Escape');
          await page.mouse.click(5, 400);
        }
      } finally {
        if (edit) await api(page, 'DELETE', `/api/edits/${edit}`).catch(() => undefined);
      }
      expect(report(found), 'overflowing or clipped UI').toBe('');
    });

    test('studio host view and its menus', async ({ page }) => {
      test.setTimeout(600_000);
      resetSession();
      await hostEntersStudio(page);
      await page.waitForTimeout(1500);
      const found: Array<OverflowIssue & { at: string }> = [];
      for (const i of await findOverflow(page)) found.push({ ...i, at: 'studio' });
      // Record, camera, mic, More, Go live, invite and the side panels open from these.
      const triggers = page.locator('button[aria-haspopup]:visible, button[aria-expanded="false"]:visible, [role=tab]:visible');
      const n = Math.min(await triggers.count(), 30);
      for (let i = 0; i < n; i += 1) {
        const t = triggers.nth(i);
        const label = ((await t.getAttribute('aria-label').catch(() => null)) ?? (await t.innerText().catch(() => ''))).trim().slice(0, 40);
        if (/leave|end|stop|record$|go live now|dev tools/i.test(label)) continue;
        if (!(await t.click({ timeout: 3000 }).then(() => true).catch(() => false))) continue;
        await page.waitForTimeout(400);
        for (const i2 of await findOverflow(page)) found.push({ ...i2, at: `studio > ${label || 'menu'}` });
        await page.keyboard.press('Escape');
        await page.waitForTimeout(150);
      }
      expect(report(found), 'overflowing or clipped UI').toBe('');
    });

    test('rounded pills, chips and cards: hover, focus and shadows', async ({ page }) => {
      test.setTimeout(900_000);
      const found: Array<(OverflowIssue | RoundedIssue) & { at: string }> = [];
      for (const path of PAGES) {
        await go(page, path);
        await roundedOn(page, path, found);
      }
      expect(report(found), 'rounded UI hover, focus or shadow bugs').toBe('');
    });

    test('studio host view: rounded hover, focus and shadows', async ({ page }) => {
      test.setTimeout(600_000);
      resetSession();
      await hostEntersStudio(page);
      await page.waitForTimeout(1500);
      const found: Array<(OverflowIssue | RoundedIssue) & { at: string }> = [];
      await roundedOn(page, 'studio', found);
      expect(report(found), 'rounded UI hover, focus or shadow bugs').toBe('');
    });

    test.describe('signed out', () => {
      test.use({ storageState: SIGNED_OUT });
      test('public pages', async ({ page }) => {
        test.setTimeout(240_000);
        const found: Array<OverflowIssue & { at: string }> = [];
        for (const path of PUBLIC) {
          await go(page, path);
          for (const i of await findOverflow(page)) found.push({ ...i, at: path });
        }
        expect(report(found), 'overflowing or clipped UI').toBe('');
      });

      test('public pages: rounded hover, focus and shadows', async ({ page }) => {
        test.setTimeout(300_000);
        const found: Array<(OverflowIssue | RoundedIssue) & { at: string }> = [];
        for (const path of PUBLIC) {
          await go(page, path);
          await roundedOn(page, path, found);
        }
        expect(report(found), 'rounded UI hover, focus or shadow bugs').toBe('');
      });
    });
  });
}
