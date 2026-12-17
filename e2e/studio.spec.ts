import { test, expect } from './support/test';
import { E2E, hostEntersStudio, mongo, resetSession, signIn } from './support/helpers';
import { openMorePanel } from './support/studioPanels';

test.beforeEach(() => resetSession());

test('studio panels open beside the stage', async ({ page }) => {
  await hostEntersStudio(page);
  for (const [tab, marker] of [['People', /People/], ['Chat', /Can you hear me\?/]] as const) {
    // The rail's tab: the chat panel's own "Stream chat" tab also matches "Chat".
    const railTab = page.getByRole('tablist', { name: 'Studio panels' }).getByRole('tab', { name: tab, exact: true });
    await railTab.click();
    await expect(page.getByText(marker).first()).toBeVisible();
    await railTab.click();
  }
  // Sounds sits behind the rail's More tab.
  await openMorePanel(page, 'Sounds');
  await expect(page.getByText(/Add your own sound/).first()).toBeVisible();
  await openMorePanel(page, 'Sounds');
  // No stream planned: Scenes waits in More (lib/studio/sceneVisibility.ts), then joins the tabs.
  await page.getByRole('button', { name: 'More', exact: true }).first().click();
  await page.getByRole('menuitem', { name: 'Plan the stream' }).click();
  await expect(page.getByText(/What viewers see|Setup/).first()).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Scenes' })).toBeVisible();
});

// The rail's More menu fits whatever the window (components/studio/SidebarIconRail.tsx useMenuPlacement):
// level with More running down, or up from More in a short window but never above the rail; capped to
// the room on its side and scrolling inside, so nothing sits under the top bar and the last item is reachable.
test('the More panels menu fits at 1440x900, 1280x720 and on a phone', async ({ page }) => {
  await hostEntersStudio(page);
  for (const size of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }, { width: 390, height: 844 }, { width: 844, height: 390 }]) {
    await page.setViewportSize(size);
    await page.getByRole('tab', { name: 'More panels' }).first().click();
    const menu = page.getByRole('menu', { name: 'More panels' });
    await expect(menu).toBeVisible();
    const box = await menu.boundingBox();
    expect(box, `${size.width}x${size.height}`).not.toBeNull();
    expect(box!.y + box!.height, `${size.width}x${size.height} bottom`).toBeLessThanOrEqual(size.height);
    // Never above the rail, so never under the top bar (where Go live sits).
    const rail = await page.getByRole('tablist', { name: 'Studio panels' }).boundingBox();
    if (size.width >= 640) expect(Math.round(box!.y), `${size.width}x${size.height} not under the top bar`).toBeGreaterThanOrEqual(Math.round(rail!.y) - 1);
    expect(box!.y, `${size.width}x${size.height} top`).toBeGreaterThanOrEqual(0);
    // Every item clickable: the first and the last (scrolled into view inside the menu when it is capped).
    await menu.getByRole('menuitem', { name: 'Sounds', exact: true }).click();
    await expect(page.getByText(/Add your own sound/).first()).toBeVisible();
    await page.getByRole('tab', { name: 'More panels' }).first().click();
    await menu.getByRole('menuitem', { name: 'Stream health', exact: true }).click();
    await expect(page.getByRole('menu', { name: 'More panels' })).toHaveCount(0);
  }
});

test('settings show the real camera size', async ({ page }) => {
  await hostEntersStudio(page);
  await page.getByRole('button', { name: 'More', exact: true }).first().click();
  await page.getByRole('menuitem', { name: /Settings/ }).click();
  await expect(page.getByText(/Your camera is giving \d+×\d+/)).toBeVisible();
});

test('teleprompter: notes, start, it scrolls, text is readable', async ({ page }) => {
  await hostEntersStudio(page);
  await page.getByTitle('More', { exact: true }).click();
  await page.getByRole('menuitem', { name: /^Notes/ }).click();
  const notes = page.getByRole('textbox', { name: 'Notes' });
  await notes.click();
  await page.keyboard.press('Meta+A');
  await page.keyboard.press('Backspace');
  await page.keyboard.type('Welcome to the show. '.repeat(30));
  await page.getByRole('button', { name: /Read as a teleprompter/ }).click();
  const prompter = page.getByRole('region', { name: 'Teleprompter' }).or(page.locator('section[aria-label="Teleprompter"]'));
  await expect(prompter.first()).toBeVisible();
  // The script is readable: black on the light prompter (it once rendered black on black).
  const colour = await page.locator('section[aria-label="Teleprompter"] [style*="font-size"]').first().evaluate((el) => getComputedStyle(el).color);
  expect(colour).toBe('rgb(0, 0, 0)');
  await page.getByRole('button', { name: /^Start$/ }).click();
  await page.waitForTimeout(7000);
  const scrolled = await page.locator('section[aria-label="Teleprompter"] .overflow-y-auto').first().evaluate((el) => el.scrollTop);
  expect(scrolled).toBeGreaterThan(20);
});

test('toasts: the same message pressed ten times shows once', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await signIn(page);
  await page.goto('/dashboard');
  const copy = page.getByRole('button', { name: /Copy guest link/ });
  await copy.waitFor({ timeout: 120_000 });
  for (let i = 0; i < 10; i++) { await copy.click(); await page.waitForTimeout(150); }
  await page.waitForTimeout(800);
  await expect(page.locator('[aria-label="Notifications"] > div')).toHaveCount(1);
});

test('Go live: pick a setup on home, land in the studio on its scenes with the Go live dialog', async ({ page }) => {
  await signIn(page);
  await page.goto('/dashboard');
  const since = Date.now();
  await page.getByRole('button', { name: /Go live/ }).first().click({ timeout: 120_000 });
  const sheet = page.getByRole('dialog', { name: 'Go live' });
  // A setup that is not the default, to prove the choice is carried through.
  await sheet.getByRole('radio', { name: /^podcast\b/i }).click();
  // Each setup can be fixed in the editor before the show.
  await expect(sheet.getByRole('link', { name: /Edit scenes of podcast/i })).toHaveAttribute('href', /\/dashboard\/setups\/[a-f0-9]+\/scenes$/);
  await page.screenshot({ path: 'e2e/.results/golive-chooser.png' });
  await sheet.getByRole('button', { name: /^Go live$/ }).click();
  await page.waitForURL(/\/studio\//, { timeout: 60_000 });
  try {
    await page.getByRole('button', { name: /Enter studio/i }).click({ timeout: 120_000 });
    await expect(page.getByRole('dialog', { name: /Go live/i })).toBeVisible({ timeout: 60_000 });
    // The last look before going live: the mic really hears sound (Chrome's fake mic beeps), the opening scene is named.
    const checks = page.getByRole('region', { name: 'Before you go live' });
    await expect(checks).toBeVisible();
    await expect(checks.getByText(/^Opens on: /)).toBeVisible();
    await expect(checks.getByText('Mic is picking you up')).toBeVisible({ timeout: 20_000 });
    await page.screenshot({ path: 'e2e/.results/golive-checks.png' });
    expect(new URL(page.url()).search).toBe('');
    // The session now runs the podcast setup.
    await expect.poll(() => mongo(`const u=db.users.findOne({email:"${E2E.email}"}); const s=db.sessions.find({userId:u._id,createdAt:{$gt:new Date(${since})}}).toArray()[0]; const st=s&&s.live&&db.setups.findOne({_id:s.live.setupId}); print(st?st.name:"none")`), { timeout: 30_000 }).toBe('podcast');
  } finally {
    // The session this test made (the test account's only one created since it started).
    mongo(`const u=db.users.findOne({email:"${E2E.email}"}); db.sessions.find({userId:u._id,createdAt:{$gt:new Date(${since})}}).forEach(s=>{db.projects.deleteOne({_id:s.projectId}); db.sessions.deleteOne({_id:s._id})})`);
  }
});
