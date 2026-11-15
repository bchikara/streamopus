import { test, expect, type Page } from '@playwright/test';
import { bringOn, guestJoins, hostEntersStudio, newPerson, resetSession, savedTracks, type SavedTrack } from './support/helpers';

test.beforeEach(() => resetSession());

const video = (tracks: SavedTrack[], name: string) => tracks.find((t) => t.name === name && t.type === 'video');

async function record(host: Page, seconds: number, during?: () => Promise<void>): Promise<number> {
  const started = Date.now();
  await host.getByRole('button', { name: /^Record$/ }).click();
  await expect(host.getByText(/Recording \d+:\d\d/)).toBeVisible({ timeout: 30_000 });
  if (during) await during();
  await host.waitForTimeout(seconds * 1000);
  await host.getByRole('button', { name: /^Stop/ }).first().click();
  return started;
}

test('host and guest: hands, mute everyone, a take saved for both in line', async ({ page: host, browser }) => {
  await hostEntersStudio(host);
  const { ctx, page: guest } = await newPerson(browser);
  await guestJoins(guest, 'E2E Guest');
  await bringOn(host, 'E2E Guest');

  // Raised hands queue in order, Mute everyone reaches the guest.
  await guest.getByRole('button', { name: /Raise hand/ }).click();
  await host.getByRole('tab', { name: 'People' }).click();
  await expect(host.getByText('Hands raised')).toBeVisible();
  await host.getByRole('button', { name: /Mute everyone/ }).click();
  await expect(guest.getByTitle('Unmute your mic')).toBeVisible();
  await host.getByRole('tab', { name: 'People' }).click();

  const started = await record(host, 15);
  const { status, tracks } = await savedTracks(started);
  expect(status).toBe('ready');
  const h = video(tracks, 'E2E Test Host'); const g = video(tracks, 'E2E Guest');
  expect(h && g, JSON.stringify(tracks)).toBeTruthy();
  expect(Math.abs(h!.duration - g!.duration)).toBeLessThan(1.5);
  expect(tracks.every((t) => t.status === 'ready'), JSON.stringify(tracks)).toBe(true);
  await ctx.close();
});

test('a guest who refreshes mid-take keeps the footage from before the refresh', async ({ page: host, browser }) => {
  await hostEntersStudio(host);
  const { ctx, page: guest } = await newPerson(browser);
  await guestJoins(guest, 'Refresh Guest');
  await bringOn(host, 'Refresh Guest');
  const started = await record(host, 10, async () => {
    await host.waitForTimeout(8000);
    await guest.reload();
    await expect(guest.getByRole('tab', { name: 'People' })).toBeVisible({ timeout: 60_000 });
  });
  const { status, tracks } = await savedTracks(started);
  expect(status).toBe('ready');
  const h = video(tracks, 'E2E Test Host'); const g = video(tracks, 'Refresh Guest');
  expect(h && g, JSON.stringify(tracks)).toBeTruthy();
  expect(Math.abs(h!.duration - g!.duration)).toBeLessThan(2);
  await ctx.close();
});
