import fs from 'node:fs';
import path from 'node:path';
import { test, expect, type Page } from './support/test';
import { E2E, SIGNED_OUT, bringOn, guestJoins, hostEntersStudio, mongo, newPerson, producerJoins, resetSession, signIn } from './support/helpers';
import { api, editorUp } from './support/editor';
import { expectAccessible } from './support/axe';

/**
 * axe-core (WCAG 2.2 A and AA) on the most-used surfaces (docs/ACCESSIBILITY.md):
 * sign in and sign up, Today, Library, Trash, Publish, Settings, Setups and the
 * Look tab, the studio for host, producer, guest and a 390 px phone guest, the
 * Show panel, the recap, the editor, and the webinar registration and watch
 * pages. Serious and critical findings fail; the allow-list with reasons is in
 * support/axe.ts. Findings are soft, so one run reports every surface.
 *
 * Needs the backend in EMAIL_MODE=outbox (the watch link is read from the outbox).
 */


const OUTBOX = process.env.E2E_OUTBOX_DIR ?? path.resolve(__dirname, '../backend/.outbox');

test('signed out: sign in and sign up, with their errors', async ({ browser }) => {
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, storageState: SIGNED_OUT });
  const page = await ctx.newPage();
  try {
    await page.goto('/signin');
    await expect(page.getByPlaceholder('you@example.com')).toBeVisible({ timeout: 120_000 });
    await expectAccessible(page, 'sign in');
    await page.getByPlaceholder('you@example.com').fill('not-an-email');
    await page.getByPlaceholder('Enter your password').press('Enter');
    await expectAccessible(page, 'sign in (errors)');

    await page.goto('/signup');
    await expect(page.getByRole('button', { name: /create|sign up/i }).first()).toBeVisible({ timeout: 120_000 });
    await expectAccessible(page, 'sign up');
    await page.getByRole('button', { name: /create|sign up/i }).first().click();
    await expectAccessible(page, 'sign up (errors)');
  } finally {
    await ctx.close();
  }
});

async function visit(page: Page, url: string, ready: () => Promise<void>, surface: string): Promise<void> {
  await page.goto(url);
  await ready();
  await expectAccessible(page, surface);
}

test('app pages: Today, Library, Trash, Publish, Settings, Setups, Look', async ({ page }) => {
  test.setTimeout(480_000);
  await signIn(page);
  const main = () => expect(page.locator('main').first()).toBeVisible({ timeout: 120_000 });
  await visit(page, '/dashboard', () => expect(page.getByRole('button', { name: 'Account menu' })).toBeVisible({ timeout: 120_000 }), 'Today');
  await visit(page, '/dashboard/library', main, 'Library');
  await visit(page, '/dashboard/library?tab=trash', main, 'Trash');
  await visit(page, '/dashboard/publish', main, 'Publish');
  await visit(page, '/dashboard/settings', main, 'Settings');
  await visit(page, '/dashboard/setups', main, 'Setups');
  const setupId = mongo(`const u=db.users.findOne({email:"${E2E.email}"}); const s=db.setups.findOne({userId:u._id}); print(s ? String(s._id) : "")`);
  expect(setupId).not.toBe('');
  await visit(page, `/dashboard/setups?setup=${setupId}&mode=look`, main, 'Setups: Look tab');
});

test('studio: host, Show panel, guest, phone guest, producer, then the recap', async ({ page: host, browser }) => {
  test.setTimeout(600_000);
  resetSession();
  mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{status:"scheduled"},$unset:{endedAt:1,startedAt:1}})`);
  await hostEntersStudio(host);
  await expectAccessible(host, 'studio: host');
  // Keyboard: the top bar's More menu takes focus, moves with arrows, and Escape gives focus back.
  const more = host.getByRole('banner').getByRole('button', { name: 'More', exact: true });
  await more.focus();
  await host.keyboard.press('Enter');
  const menu = host.getByRole('menu', { name: 'More' });
  await expect.poll(() => menu.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  await host.keyboard.press('ArrowDown');
  await expect.poll(() => menu.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  await host.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(more).toBeFocused();
  const said = host.getByTestId('studio-announcer');

  const guest = await newPerson(browser);
  const phone = await browser.newContext({ ignoreHTTPSErrors: true, storageState: SIGNED_OUT, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const producer = await newPerson(browser);
  try {
    await guestJoins(guest.page, 'E2E Guest');
    // Screen readers hear who joined, once (lib/a11y/studioAnnouncements.ts).
    await expect(said).toHaveText(/E2E Guest joined/, { timeout: 30_000 });
    await bringOn(host, 'E2E Guest');
    await expectAccessible(guest.page, 'studio: guest');

    const phonePage = await phone.newPage();
    await guestJoins(phonePage, 'E2E Phone');
    await expectAccessible(phonePage, 'studio: phone guest 390 px');

    let token = mongo(`print(db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}).producerToken || "")`);
    if (!token) {
      token = `e2eprod${Date.now().toString(36)}`;
      mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{producerToken:"${token}"}})`);
    }
    await producerJoins(producer.page, `/join/${token}`);
    await expectAccessible(producer.page, 'studio: producer');

    await host.getByRole('tab', { name: 'Show' }).click();
    await expect(host.getByRole('heading', { name: 'Show' }).first()).toBeVisible();
    await expectAccessible(host, 'studio: Show panel');

    await host.getByRole('button', { name: /^Record$/ }).click();
    await expect(host.getByText(/Recording (· )?\d+:\d\d/)).toBeVisible({ timeout: 30_000 });
    await expect(said).toHaveText(/Recording started/, { timeout: 30_000 });
    // The ticking clock is a timer (silent), not a live region that reads every second.
    await expect(host.getByRole('timer').filter({ hasText: /Recording/ }).first()).toBeVisible();
    await expectAccessible(host, 'studio: host recording');
    await host.waitForTimeout(5_000);
    await host.getByRole('button', { name: /^Stop/ }).first().click();

    await host.getByTitle('Leave or end the session').click();
    await host.getByRole('menuitem', { name: /End for everyone/ }).click();
    await host.getByRole('button', { name: /^End session$/ }).click();
    await host.waitForURL((u) => u.pathname === `/dashboard/recap/${E2E.sessionId}`, { timeout: 60_000 });
    await expect(host.getByText("That's a wrap")).toBeVisible({ timeout: 60_000 });
    await expectAccessible(host, 'recap');
    await expect(guest.page.getByRole('heading', { name: 'Thanks for joining' })).toBeVisible({ timeout: 60_000 });
    await expectAccessible(guest.page, 'guest thank-you');
  } finally {
    await guest.ctx.close();
    await phone.close();
    await producer.ctx.close();
    resetSession();
  }
});

test('reduced motion: CSS animation stops on Today', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await signIn(page);
  await page.goto('/dashboard');
  await expect(page.getByRole('button', { name: 'Account menu' })).toBeVisible({ timeout: 120_000 });
  const moving = await page.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>('body *'))
    .map((el) => getComputedStyle(el))
    .filter((cs) => cs.animationName !== 'none' && cs.animationDuration.split(',').some((d) => parseFloat(d) > 0.001)).length);
  expect(moving, 'elements still animating with prefers-reduced-motion: reduce').toBe(0);
});

test('editor: main controls', async ({ page }) => {
  test.setTimeout(420_000);
  await signIn(page);
  // The newest ready take of the test session (the studio test above makes one).
  let take = '';
  await expect.poll(() => {
    take = mongo(`const r=db.recordings.find({sessionId:ObjectId("${E2E.sessionId}"),status:"ready",deletedAt:null}).sort({createdAt:-1}).limit(1).toArray()[0]; print(r ? String(r._id) : "")`);
    return take;
  }, { timeout: 240_000, intervals: [5_000] }).not.toBe('');
  const made = await api(page, 'POST', '/api/edits', { recordingId: take, name: 'E2E a11y axe' });
  expect(made.status).toBe(201);
  await page.goto(`/dashboard/edit/${made.body!.edit!.id}`);
  await editorUp(page);
  await expectAccessible(page, 'editor');
});

function watchLink(email: string): string {
  if (!fs.existsSync(OUTBOX)) return '';
  for (const f of fs.readdirSync(OUTBOX).filter((x) => x.endsWith('.json'))) {
    const m = JSON.parse(fs.readFileSync(path.join(OUTBOX, f), 'utf8')) as { to: string; text?: string };
    if (m.to.toLowerCase() !== email) continue;
    const hit = m.text?.match(/https?:\/\/\S+\/watch\/[A-Za-z0-9_-]{43}/);
    if (hit) return new URL(hit[0]).pathname;
  }
  return '';
}

test('webinar: registration page with its errors, then the watch page', async ({ page, browser }) => {
  test.setTimeout(300_000);
  const stamp = Date.now();
  const email = `a11y-${stamp}@example.test`;
  const day = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
  await signIn(page);
  await page.goto('/dashboard');
  const made = await api(page, 'POST', '/api/sessions', { name: `E2E a11y webinar ${stamp}`, date: `${day}T00:00:00.000Z`, startTime: '15:00', endTime: '16:00', timezone: 'UTC' });
  expect(made.status).toBe(201);
  const s = (made.body as unknown as { session: { id?: string; _id?: string } }).session;
  const sessionId = String(s.id ?? s._id);
  await page.goto(`/dashboard/schedule/${sessionId}/registration`);
  await page.getByRole('button', { name: 'Turn on registration' }).click();
  const saved = await api(page, 'PUT', `/api/webinars/session/${sessionId}`, { fields: [{ id: 'company', label: 'Company', type: 'text', required: true }] });
  expect(saved.status).toBe(200);
  const publicId = String((saved.body as unknown as { webinar: { publicId: string } }).webinar.publicId);

  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, storageState: SIGNED_OUT });
  const v = await ctx.newPage();
  try {
    await v.goto(`/register/${publicId}`);
    await expect(v.getByRole('button', { name: 'Register' })).toBeVisible({ timeout: 120_000 });
    await expectAccessible(v, 'webinar registration');
    await v.getByLabel('Your name').fill('Sam Viewer');
    await v.getByLabel('Email', { exact: true }).fill(email);
    const consent = v.getByLabel(/I agree to receive emails/);
    if (await consent.count()) await consent.check();
    await v.getByRole('button', { name: 'Register' }).click();
    await expect(v.getByText('"Company" is required.').first()).toBeVisible();
    await expectAccessible(v, 'webinar registration (errors)');
    await v.getByLabel('Company').fill('Acme');
    await v.getByRole('button', { name: 'Register' }).click();
    await expect(v.getByText('You are registered')).toBeVisible();
    await expectAccessible(v, 'webinar registered');

    let watch = '';
    await expect.poll(() => { watch = watchLink(email); return watch; }, { timeout: 30_000 }).not.toBe('');
    await v.goto(watch);
    await expect(v.getByText(/Starts in/)).toBeVisible({ timeout: 60_000 });
    await expectAccessible(v, 'webinar watch (before)');
  } finally {
    await ctx.close();
    await api(page, 'DELETE', `/api/sessions/${sessionId}`);
  }
});
