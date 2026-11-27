import { test, expect } from './support/test';
import { bringOn, guestJoins, hostEntersStudio, newPerson, resetSession } from './support/helpers';

/**
 * After a take, every recorded person sees their own upload in one place
 * (the top status line): progress, then "Safe to close" once every part is
 * on the server (components/studio/upload/MyUploadLine.tsx). The host's People
 * panel shows each person's state from their own browser (socket
 * `upload-status`): the guest reads "Saved" once their upload finishes.
 *
 * Pure rules: frontend/lib/recording/__checks__/upload-progress.check.mjs.
 */

test.beforeEach(() => resetSession());
test.afterEach(() => resetSession());

test('upload state: both see progress then Safe to close; host sees the guest Saved', async ({ page: host, browser }) => {
  await hostEntersStudio(host);
  const { ctx, page: guest } = await newPerson(browser);
  await guestJoins(guest, 'E2E Guest');
  await bringOn(host, 'E2E Guest');

  await host.getByRole('button', { name: /^Record$/ }).click();
  await expect(host.getByText(/Recording (· )?\d+:\d\d/)).toBeVisible({ timeout: 30_000 });
  await expect(guest.getByText('You’re being recorded', { exact: true })).toBeVisible();
  await host.waitForTimeout(8_000);
  await host.getByRole('button', { name: /^Stop/ }).first().click();

  // Each person's own line: uploading (or finishing) first, then safe to close.
  for (const page of [host, guest]) {
    const mine = page.getByTestId('my-upload').first();
    await expect(mine).toBeVisible({ timeout: 30_000 });
    await expect(mine).toHaveAttribute('data-phase', /uploading|finishing|saved/);
    await expect(page.getByText('Safe to close · your recording is saved').first()).toBeVisible({ timeout: 150_000 });
    await expect(page.getByRole('alert').filter({ hasText: 'did not upload' })).toHaveCount(0);
  }
  await guest.screenshot({ path: test.info().outputPath('guest-safe-to-close.png') });

  // The host's People panel: the guest's upload came from the guest's browser.
  await host.getByRole('tab', { name: 'People' }).click();
  const people = host.getByRole('list', { name: 'In the room' });
  await expect(people.getByLabel('E2E Guest: Saved')).toBeVisible({ timeout: 30_000 });
  await expect(people.getByLabel('You: Saved')).toBeVisible();
  await expect(host.getByTestId('people-waiting-upload')).toHaveCount(0);
  await host.screenshot({ path: test.info().outputPath('host-people-saved.png') });

  // Nothing left uploading: ending for everyone asks the plain question, with no upload warning.
  await host.getByTitle('Leave or end the session').click();
  await host.getByRole('menuitem', { name: /End for everyone/ }).click();
  await expect(host.getByText(/is still uploading/)).toHaveCount(0);
  await host.keyboard.press('Escape');
  await ctx.close();
});
