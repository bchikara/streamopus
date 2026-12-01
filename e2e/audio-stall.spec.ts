import { test, expect } from './support/test';
import { E2E, hostEntersStudio, signIn } from './support/helpers';

/**
 * The computer's sound is paused (a Mac with the lid closed and its own
 * speakers as the output): Chrome's AudioContext says 'running' but its clock
 * stays at 0.005 s (playwright.config.ts, --disable-audio-output). The clock
 * is frozen here on purpose so the green room has to say so, and the help
 * sheet's Check again keeps saying so.
 */

const FREEZE_AUDIO_CLOCK = (): void => {
  const proto = (window as unknown as { BaseAudioContext?: { prototype: object } }).BaseAudioContext?.prototype ?? AudioContext.prototype;
  Object.defineProperty(proto, 'currentTime', { configurable: true, get: () => 0.005 });
};

test('a frozen audio clock is explained in the green room, with Check again', async ({ page }) => {
  await page.addInitScript(FREEZE_AUDIO_CLOCK);
  await signIn(page);
  await page.goto(`/studio/${E2E.sessionId}`);
  await expect(page.getByRole('button', { name: /Enter studio/i })).toBeVisible({ timeout: 120_000 });

  const line = page.getByText(/Your computer’s sound is paused, so Cue can’t hear your mic level/);
  await expect(line).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('Sound is paused', { exact: true })).toBeVisible();

  const setup = page.getByRole('list', { name: 'Your setup' });
  await setup.getByRole('button', { name: 'Check again' }).click();
  await expect(line).toBeVisible({ timeout: 10_000 });

  // Need help? opens the in-page sheet, which knows the sound is paused and still links to Contact us.
  await page.getByRole('button', { name: 'Need help?' }).click();
  const help = page.getByRole('dialog', { name: 'How to connect' });
  await expect(help).toBeVisible();
  await expect(help.getByText('Your sound is paused right now.')).toBeVisible({ timeout: 10_000 });
  await expect(help.getByRole('link', { name: 'Contact us' })).toHaveAttribute('href', '/contact');
  await page.keyboard.press('Escape');
  await expect(help).toBeHidden();
});

test('a working audio clock shows no sound warning', async ({ page }) => {
  await signIn(page);
  await page.goto(`/studio/${E2E.sessionId}`);
  await expect(page.getByRole('button', { name: /Enter studio/i })).toBeVisible({ timeout: 120_000 });
  // Long enough for the 1.5 s check to finish.
  await page.waitForTimeout(4000);
  await expect(page.getByText('Sound is paused', { exact: true })).toHaveCount(0);
});

test('in the studio the sound notice sits over the stage, never over the open Chat panel', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(FREEZE_AUDIO_CLOCK);
  await hostEntersStudio(page);
  const notice = page.getByRole('status').filter({ hasText: /sound is paused/ });
  await expect(notice).toBeVisible({ timeout: 20_000 });

  await page.getByRole('tab', { name: 'Chat' }).first().click();
  const streamChat = page.getByRole('tab', { name: 'Stream chat' });
  await streamChat.click();
  const chat = page.getByRole('complementary').filter({ has: streamChat });
  await expect(chat).toBeVisible();

  const n = await notice.boundingBox();
  const c = await chat.boundingBox();
  expect(n && c).toBeTruthy();
  if (n && c) expect(n.x + n.width).toBeLessThanOrEqual(c.x);
});
