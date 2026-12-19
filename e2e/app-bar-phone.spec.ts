import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { E2E, mongo } from './support/helpers';
import { api, findVideoTake } from './support/editor';

/**
 * The app bar at phone and tablet width (components/tape/app/AppBar.tsx). At 390 px the five places (Today, Library,
 * Publish, Tools, Setups) sit in a tab bar along the bottom: all five on screen, each a fifth of the bar, 44 px or more to tap, the current one marked, reached
 * by keyboard, and the page ends above the bar. At 768 px they are back in the top bar, all visible, and there is no
 * bottom bar. Every app page with the bar is checked at both widths, with no sideways scrolling. Screenshots go to the
 * test's output folder (E2E_SHOTS=<dir> copies them there too).
 */

const PLACES = ['Today', 'Library', 'Publish', 'Tools', 'Setups'];

const PAGES: Array<{ path: string; current?: string; name: string }> = [
  { path: '/dashboard', current: 'Today', name: 'today' },
  { path: '/dashboard/library', current: 'Library', name: 'library' },
  { path: '/dashboard/publish', current: 'Publish', name: 'publish' },
  { path: '/dashboard/publish?tab=comments', current: 'Publish', name: 'publish-comments' },
  { path: '/dashboard/setups', current: 'Setups', name: 'setups' },
  { path: '/dashboard/schedule', current: 'Today', name: 'schedule' },
  { path: '/dashboard/settings', name: 'settings' }, // from the account menu, none of the four places
];

async function shot(page: Page, name: string): Promise<void> {
  const file = test.info().outputPath(`${name}.png`);
  await page.screenshot({ path: file });
  if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/${name}.png` });
}

async function open(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await expect(page.locator('header').getByRole('link', { name: 'Cue home' })).toBeVisible({ timeout: 120_000 });
  await page.waitForLoadState('networkidle').catch(() => undefined);
  await page.waitForTimeout(400);
}

const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

type AppPage = (typeof PAGES)[number];

const PODCAST = 'E2E app bar';
const id = (expr: string) => mongo(`const d=${expr}; print(d ? String(d._id) : "")`);
const user = `db.users.findOne({email:"${E2E.email}"})._id`;

/** A podcast to open when the account has none; removed after each test. */
async function tempPodcast(page: Page): Promise<string> {
  await open(page, '/dashboard');
  const made = await api(page, 'POST', '/api/podcasts', { title: PODCAST });
  expect(made.status).toBe(201);
  return (made.body as unknown as { podcast: { id: string } }).podcast.id;
}
const dropPodcasts = () => mongo(`db.podcasts.deleteMany({title:"${PODCAST}",userId:${user}})`);
test.afterEach(() => { dropPodcasts(); });

/**
 * The app pages that need something of the account to open: a library item, a podcast (made for the test when there is
 * none), a meeting, a take's thumbnail designer, a webinar's registration page; and the support inbox. A page whose
 * thing the test account lacks is listed.
 */
async function morePages(page: Page): Promise<AppPage[]> {
  const mine = id(`db.podcasts.findOne({userId:${user}})`);
  const podcast = mine || await tempPodcast(page);
  await open(page, '/dashboard/library');
  const hrefs = await page.locator('main a[href^="/dashboard/library/"]').evaluateAll((els) => els.map((a) => a.getAttribute('href') ?? ''));
  const item = hrefs.find((h) => /^\/dashboard\/library\/[^/?#]+$/.test(h) && !h.includes('podcasts') && !h.includes('meeting'));
  const meeting = id(`db.meetings.findOne({hostId:${user}}) || db.meetings.findOne({userId:${user}})`);
  const webinar = mongo(`const w=db.webinars.findOne({userId:${user}}); print(w ? String(w.sessionId) : "")`);
  const take = findVideoTake();
  const found: Array<AppPage | false> = [
    Boolean(item) && { path: item!, current: 'Library', name: 'library-item' },
    Boolean(podcast) && { path: `/dashboard/library/podcasts/${podcast}`, current: 'Library', name: 'podcast' },
    Boolean(meeting) && { path: `/dashboard/library/meeting/${meeting}`, current: 'Library', name: 'meeting' },
    Boolean(take) && { path: `/dashboard/thumbnail/take/${take}`, current: 'Library', name: 'thumbnail' },
    Boolean(webinar) && { path: `/dashboard/schedule/${webinar}/registration`, name: 'registration' },
    { path: '/support/inbox', name: 'support-inbox' },
  ];
  const missing = ['library item', 'podcast', 'meeting', 'video take', 'webinar'].filter((_, i) => !found[i]);
  if (missing.length) process.stdout.write(`[app-bar] the test account has no ${missing.join(', ')}; those pages are not checked\n`);
  return found.filter((p): p is AppPage => Boolean(p));
}

async function phoneChecks(page: Page, path: string, current: string | undefined, name: string): Promise<void> {
  await open(page, path);
  expect(await sideways(page), `${path} scrolls sideways at 390 px`).toBeLessThanOrEqual(1);
  const tabs = page.getByRole('navigation', { name: 'Studio' });
  await expect(tabs).toHaveCount(1);
  await expect(tabs).toHaveAttribute('data-app-tabs');
  for (const label of PLACES) {
    const link = tabs.getByRole('link', { name: label, exact: true });
    await expect(link).toBeInViewport({ ratio: 1 });
    const box = (await link.boundingBox())!;
    expect(box.width, `${label} tab width`).toBeGreaterThanOrEqual(44);
    expect(box.width, `${label} is a fifth of the bar`).toBeGreaterThanOrEqual(390 / 5 - 1);
    expect(box.height, `${label} tab height`).toBeGreaterThanOrEqual(44);
    expect(box.y + box.height).toBeLessThanOrEqual(844 + 0.5);
  }
  if (current) await expect(tabs.getByRole('link', { name: current, exact: true })).toHaveAttribute('aria-current', 'page');
  // The page ends above the bar: at the bottom of the page, nothing of the page is under it.
  const bar = (await tabs.boundingBox())!;
  const pad = await page.evaluate(() => parseFloat(getComputedStyle(document.body).paddingBottom));
  expect(pad).toBeGreaterThanOrEqual(bar.height - 0.5);
  await shot(page, `phone-${name}`);
}

test('app bar at 390 px: places in a bottom tab bar on every app page, keyboard reachable', async ({ page }) => {
  test.setTimeout(600_000);
  await page.setViewportSize({ width: 390, height: 844 });
  for (const p of [...PAGES, ...await morePages(page)]) await phoneChecks(page, p.path, p.current, p.name);

  // Keyboard: Tab reaches each place in order, and Enter follows it.
  await open(page, '/dashboard');
  const tabs = page.getByRole('navigation', { name: 'Studio' });
  const reached: string[] = [];
  for (let i = 0; i < 60 && reached.length < PLACES.length; i++) {
    await page.keyboard.press('Tab');
    const label = await page.evaluate(() => { const a = document.activeElement; return a?.closest('[data-app-tabs]') ? a.textContent?.trim() ?? '' : ''; });
    if (label && !reached.includes(label)) reached.push(label);
  }
  expect(reached).toEqual(PLACES);
  await shot(page, 'phone-keyboard-focus-setups');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/dashboard\/setups/);
  await expect(tabs.getByRole('link', { name: 'Setups', exact: true })).toHaveAttribute('aria-current', 'page');
});

test('app bar at 768 px: places in the top bar, no bottom bar, nothing cut off', async ({ page }) => {
  test.setTimeout(600_000);
  await page.setViewportSize({ width: 768, height: 1024 });
  for (const p of [...PAGES, ...await morePages(page)]) {
    await open(page, p.path);
    expect(await sideways(page), `${p.path} scrolls sideways at 768 px`).toBeLessThanOrEqual(1);
    const nav = page.getByRole('navigation', { name: 'Studio' });
    await expect(nav).toHaveCount(1);
    await expect(nav).not.toHaveAttribute('data-app-tabs');
    await expect(page.locator('[data-app-tabs]')).toBeHidden();
    const search = (await page.locator('header').getByRole('button', { name: 'Search' }).boundingBox())!;
    for (const label of PLACES) {
      const link = nav.getByRole('link', { name: label, exact: true });
      await expect(link).toBeInViewport({ ratio: 1 });
      const box = (await link.boundingBox())!;
      expect(box.x + box.width, `${label} runs under Search`).toBeLessThanOrEqual(search.x);
    }
    if (p.current) await expect(nav.getByRole('link', { name: p.current, exact: true })).toHaveAttribute('aria-current', 'page');
    expect(await page.evaluate(() => parseFloat(getComputedStyle(document.body).paddingBottom))).toBe(0);
    await shot(page, `tablet-${p.name}`);
  }
});
