import { test, expect, type Page, type Route } from '@playwright/test';
import { mongo, signIn, E2E } from './support/helpers';
import { api, findVideoTake, removeEditsNamed } from './support/editor';

/**
 * Loading, empty, failed, offline and recovery states on the main screens
 * (components/tape/states, lib/net). Each screen is forced into every state
 * by intercepting its API call, and recovery (Try again, or Cue coming back)
 * must refill the screen without a page reload.
 */

const API = process.env.E2E_API_URL ?? 'https://localhost:8000';

interface Screen {
  name: string;
  url: () => string;
  /** The data request this screen depends on. */
  endpoint: (path: string) => boolean;
  /** Accessible name of its loading placeholder. */
  loading: string;
  /** Read after "Couldn't load". */
  what: string;
  /** Reply that means "nothing here". */
  empty?: { body: unknown; shows: RegExp };
}

function latestEditId(): string {
  return mongo(`const u=db.users.findOne({email:"${E2E.email}"})._id; const e=db.edits.find({userId:u}).sort({updatedAt:-1}).limit(1).toArray()[0]; print(e?e._id.toString():"")`);
}

const SCREENS: Screen[] = [
  { name: 'Home', url: () => '/dashboard', endpoint: (p) => p === '/api/projects', loading: 'Loading your studio', what: 'your takes and shows', empty: { body: { success: true, shows: [] }, shows: /Welcome, |Getting started|Nothing recorded yet/ } },
  { name: 'Library', url: () => '/dashboard/library', endpoint: (p) => p === '/api/library', loading: 'Loading your library', what: 'your library', empty: { body: { success: true, items: [], shows: [] }, shows: /Nothing recorded yet/ } },
  { name: 'Setups', url: () => '/dashboard/setups', endpoint: (p) => p === '/api/setups', loading: 'Loading your setups', what: 'your setups', empty: { body: { success: true, setups: [] }, shows: /Everything a show needs/ } },
  { name: 'Bookings', url: () => '/dashboard/schedule', endpoint: (p) => p === '/api/sessions', loading: 'Loading your bookings', what: 'your bookings', empty: { body: { success: true, sessions: [] }, shows: /Plan your next recording/ } },
  { name: 'Settings', url: () => '/dashboard/settings?s=plan', endpoint: (p) => p === '/api/billing', loading: 'Loading your plan', what: 'your plan' },
  { name: 'Editor', url: () => `/dashboard/edit/${latestEditId()}`, endpoint: (p) => /^\/api\/edits\/[a-f0-9]{24}$/.test(p), loading: 'Opening the editor', what: 'this edit' },
];

const pathOf = (route: Route) => new URL(route.request().url()).pathname;
const failed = (page: Page, what: string) => page.getByText(`Couldn’t load ${what}.`);

/** Marks the window; a reload would wipe the mark. */
async function markWindow(page: Page): Promise<void> {
  await page.evaluate(() => { (window as unknown as { __kept?: boolean }).__kept = true; });
}
async function expectNoReload(page: Page): Promise<void> {
  expect(await page.evaluate(() => (window as unknown as { __kept?: boolean }).__kept === true)).toBe(true);
}

/** The screen's data is on show: no placeholder, no failure. */
async function expectLoaded(page: Page, s: Screen): Promise<void> {
  await expect(page.getByRole('status', { name: s.loading })).toBeHidden({ timeout: 60_000 });
  await expect(failed(page, s.what)).toBeHidden();
}

const EDIT_NAME = 'E2E app states edit';

test.describe('app states', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
    // A fresh database (CI) has no edit yet: the Editor rows open one made here.
    if (test.info().title.startsWith('Editor:') && !latestEditId()) {
      await page.goto('/dashboard');
      await api(page, 'POST', '/api/edits', { recordingId: findVideoTake(), name: EDIT_NAME });
    }
  });
  test.afterEach(async ({ page }) => {
    if (!test.info().title.startsWith('Editor:')) return;
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await page.goto('/dashboard');
    await removeEditsNamed(page, findVideoTake(), EDIT_NAME);
  });

  for (const s of SCREENS) {
    test(`${s.name}: slow load shows a shaped placeholder, then the content`, async ({ page }) => {
      await page.route(`${API}/api/**`, async (route) => {
        if (s.endpoint(pathOf(route))) await new Promise((r) => setTimeout(r, 4000));
        await route.continue().catch(() => undefined);
      });
      await page.goto(s.url());
      await expect(page.getByRole('status', { name: s.loading })).toBeVisible();
      await expectLoaded(page, s);
    });

    if (s.empty) {
      const empty = s.empty;
      test(`${s.name}: no data shows the empty state`, async ({ page }) => {
        await page.route(`${API}/api/**`, (route) => (s.endpoint(pathOf(route)) && route.request().method() === 'GET'
          ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(empty.body) })
          : route.continue()));
        await page.goto(s.url());
        await expect(page.getByText(empty.shows).first()).toBeVisible({ timeout: 60_000 });
        await expect(failed(page, s.what)).toBeHidden();
      });
    }

    test(`${s.name}: a server error says so plainly, and Try again recovers without a reload`, async ({ page }) => {
      let broken = true;
      await page.route(`${API}/api/**`, (route) => (broken && s.endpoint(pathOf(route))
        ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"success":false,"message":"Internal error"}' })
        : route.continue()));
      await page.goto(s.url());
      await expect(failed(page, s.what)).toBeVisible({ timeout: 60_000 });
      await expect(page.getByText(/reload the page/i)).toHaveCount(0);
      await markWindow(page);
      broken = false;
      await page.getByRole('button', { name: 'Try again' }).first().click();
      await expectLoaded(page, s);
      await expectNoReload(page);
    });

    test(`${s.name}: Cue unreachable shows one quiet banner, and the screen fills in when it is back`, async ({ page }) => {
      await page.goto(s.url());
      await expectLoaded(page, s);
      await markWindow(page);
      // The whole API goes away, then the screen asks again (as Try again would after an outage starts).
      await page.route(`${API}/**`, (route) => route.abort('failed'));
      await page.evaluate(() => window.dispatchEvent(new Event('offline')));
      const banner = page.getByTestId('connection-banner');
      await expect(banner).toHaveAttribute('data-state', 'down', { timeout: 20_000 });
      await expect(banner).toContainText('Can’t reach Cue');
      await expect(page.locator('[role="alert"]').filter({ hasText: 'Couldn’t load' })).toHaveCount(0);
      // Back: the banner says so, then leaves, with no reload.
      await page.unroute(`${API}/**`);
      await banner.getByRole('button', { name: 'Retry now' }).click();
      await expect(banner).toHaveAttribute('data-state', 'back', { timeout: 30_000 });
      await expect(banner).toBeHidden({ timeout: 10_000 });
      await expectLoaded(page, s);
      await expectNoReload(page);
    });
  }

  test('Library: a first load that fails while Cue is down fills in by itself when it is back', async ({ page }) => {
    await page.route(`${API}/**`, (route) => route.abort('failed'));
    await page.goto('/dashboard/library');
    await expect(page.getByTestId('connection-banner')).toBeVisible({ timeout: 20_000 });
    await expect(failed(page, 'your library')).toBeVisible();
    await markWindow(page);
    await page.unroute(`${API}/**`);
    // No click: the health probe notices Cue is back and the list loads.
    await expect(page.getByRole('list').filter({ has: page.locator('a[href^="/dashboard/library/"]') }).first()).toBeVisible({ timeout: 45_000 });
    await expectNoReload(page);
  });

  test('a hung request ends in Try again instead of spinning forever', async ({ page }) => {
    test.setTimeout(120_000);
    await page.route(`${API}/api/**`, (route) => (pathOf(route) === '/api/setups' ? undefined : route.continue()));
    await page.goto('/dashboard/setups');
    await expect(page.getByRole('status', { name: 'Loading your setups' })).toBeVisible();
    await expect(page.getByText('It’s taking longer than it should.')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  });
});
