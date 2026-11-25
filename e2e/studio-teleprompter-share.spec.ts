import { execFileSync } from 'node:child_process';
import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { E2E, guestJoins, hostEntersStudio, mongo, newPerson, producerJoins, resetSession } from './support/helpers';

/**
 * Shared teleprompter (frontend components/studio/prompter, backend
 * socket/handlers/prompterHandlers.ts). The host shares the script with one
 * guest as View only: that guest's prompter follows the host's place, the
 * other guest sees nothing. The producer runs the host's prompter (play,
 * jump to a section); the host sees "Producer is running your prompter" and
 * takes it back. Unsharing closes the guest's copy.
 */

const SCRIPT = [
  '<h2>Intro</h2>', ...Array.from({ length: 12 }, (_, i) => `<p>Welcome line ${i + 1} for the show.</p>`),
  '<h2>Questions</h2>', ...Array.from({ length: 12 }, (_, i) => `<p>Question ${i + 1} for our guest.</p>`),
  '<h2>Wrap up</h2>', '<p>Thanks for watching.</p>',
].join('');

function producerLink(): string {
  let token = mongo(`print(db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}).producerToken || "")`);
  if (!token) {
    token = `e2eprod${Date.now().toString(36)}`;
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{producerToken:"${token}"}})`);
  }
  return `/join/${token}`;
}

/** The test host's script for the test session, and a fresh shared state (Redis; ignored if redis-cli is missing). */
function seedScript(): void {
  mongo(`const s=db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}); db.usersessionscripts.updateOne({userId:s.userId,sessionId:s._id},{$set:{script:${JSON.stringify(SCRIPT)}}},{upsert:true})`);
  try { execFileSync('redis-cli', ['DEL', `studio:prompter:${E2E.sessionId}`]); } catch { /* the state expires on its own */ }
}

async function openPrompter(page: Page, item: RegExp): Promise<void> {
  await page.getByRole('button', { name: 'More' }).click();
  await page.getByRole('menuitem', { name: item }).click();
  await expect(page.getByRole('region', { name: 'Teleprompter' })).toBeVisible({ timeout: 15_000 });
}

const scrollOf = (page: Page) => page.getByTestId('prompter-scroll')
  .evaluate((el) => el.scrollTop);

test.beforeEach(() => { resetSession(); seedScript(); });
test.afterAll(() => resetSession());

test('host shares the script view only with one guest, the producer runs it, the host takes it back', async ({ page: host, browser }) => {
  test.setTimeout(360_000);
  await hostEntersStudio(host);
  const grace = await newPerson(browser);
  await guestJoins(grace.page, 'Grace');
  const omar = await newPerson(browser);
  await guestJoins(omar.page, 'Omar');
  const p = await newPerson(browser);
  await producerJoins(p.page, producerLink());

  await openPrompter(host, /Read notes as a teleprompter/);
  await host.getByRole('button', { name: 'Share script' }).click();
  const share = host.getByTestId('prompter-share');
  await share.getByRole('group', { name: 'Script access for Grace' }).getByRole('button', { name: 'View only' }).click();

  // Grace's copy opens by itself; Omar never gets one.
  const graceBox = grace.page.getByRole('region', { name: 'Teleprompter' });
  await expect(graceBox).toContainText('Welcome line 1', { timeout: 15_000 });
  await expect(graceBox.getByRole('button', { name: /Start/ })).toHaveCount(0);
  await omar.page.waitForTimeout(1_500);
  await expect(omar.page.getByRole('region', { name: 'Teleprompter' })).toHaveCount(0);

  // The host plays; Grace's view moves with it.
  await host.getByRole('region', { name: 'Teleprompter' }).getByRole('button', { name: /Start/ }).click();
  await expect.poll(() => scrollOf(grace.page), { timeout: 15_000 }).toBeGreaterThan(20);
  await host.getByRole('region', { name: 'Teleprompter' }).getByRole('button', { name: /Pause/ }).click();

  // The producer takes the host's prompter and jumps to Questions.
  await openPrompter(p.page, /Host.s prompter/);
  await p.page.getByRole('button', { name: /Run the host.s prompter/ }).click();
  await expect(host.getByTestId('prompter-driven')).toContainText('Producer is running your prompter', { timeout: 15_000 });
  await expect(host.getByRole('region', { name: 'Teleprompter' }).getByRole('button', { name: /Start/ })).toHaveCount(0);
  const before = await scrollOf(host);
  await p.page.getByRole('combobox', { name: 'Jump to section' }).selectOption({ label: 'Questions' });
  await expect.poll(() => scrollOf(host), { timeout: 15_000 }).toBeGreaterThan(before + 100);
  await expect.poll(async () => Math.abs((await scrollOf(grace.page)) - (await scrollOf(host))), { timeout: 15_000 }).toBeLessThan(80);

  // A late joiner lands on the same spot: Grace reloads.
  await grace.page.reload();
  await expect(grace.page.getByRole('tab', { name: 'People' })).toBeVisible({ timeout: 120_000 });
  await expect(graceBox).toContainText('Question 1', { timeout: 30_000 });
  await expect.poll(() => scrollOf(grace.page), { timeout: 15_000 }).toBeGreaterThan(before + 100);

  // The host takes it back; the producer's bar offers to run it again.
  await host.getByRole('button', { name: 'Take back control' }).click();
  await expect(host.getByTestId('prompter-driven')).toHaveCount(0);
  await expect(p.page.getByRole('button', { name: /Run the host.s prompter/ })).toBeVisible({ timeout: 15_000 });

  // Unshare: Grace's copy closes.
  await share.getByRole('group', { name: 'Script access for Grace' }).getByRole('button', { name: 'Off' }).click();
  await expect(graceBox).toHaveCount(0, { timeout: 15_000 });
  await expect(grace.page.getByTestId('guest-script-pill')).toHaveCount(0);

  await grace.ctx.close();
  await omar.ctx.close();
  await p.ctx.close();
});
