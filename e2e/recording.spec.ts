import { test, expect, type Page } from './support/test';
import { bringOn, guestJoins, hostEntersStudio, newPerson, resetSession, savedTracks, type SavedTrack } from './support/helpers';

test.beforeEach(() => resetSession());

const video = (tracks: SavedTrack[], name: string) => tracks.find((t) => t.name === name && t.type === 'video');

async function record(host: Page, seconds: number, during?: () => Promise<void>): Promise<number> {
  const started = Date.now();
  await host.getByRole('button', { name: /^Record$/ }).click();
  await expect(host.getByText(/Recording (· )?\d+:\d\d/)).toBeVisible({ timeout: 30_000 });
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
  // bringOn only clicks: the guest's move to the stage (and the studio settling after it) is still on its way.
  // Raise the hand once the guest shows On stage, and see it stay up on the guest's side before looking at the host.
  await expect(guest.getByText('On stage', { exact: true })).toBeVisible({ timeout: 30_000 });
  await guest.getByRole('button', { name: /Raise hand/ }).click();
  await expect(guest.getByRole('button', { name: 'Lower hand' })).toHaveAttribute('aria-pressed', 'true');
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

test('lossless: with Lossless chosen, everyone in the take also gets a WAV track as long as their video', async ({ page: host, browser }) => {
  await hostEntersStudio(host);
  await host.getByRole('button', { name: 'More', exact: true }).first().click();
  await host.getByRole('menuitem', { name: /Settings/ }).click();
  await host.getByText('Adds a WAV copy, ~350 MB an hour').click();
  await expect(host.getByText(/plus an uncompressed 48 kHz WAV/)).toBeVisible();
  await host.keyboard.press('Escape');
  const { ctx, page: guest } = await newPerson(browser);
  await guestJoins(guest, 'E2E Guest');
  await bringOn(host, 'E2E Guest');

  const started = await record(host, 10);
  const { status, tracks } = await savedTracks(started);
  expect(status).toBe('ready');
  for (const who of ['E2E Test Host', 'E2E Guest']) {
    const v = video(tracks, who);
    const wav = tracks.find((t) => t.name === who && t.format === 'audio/wav');
    expect(v && wav, `${who}: ${JSON.stringify(tracks)}`).toBeTruthy();
    expect(Math.abs(wav!.duration - v!.duration), `${who} WAV ${wav!.duration}s vs video ${v!.duration}s`).toBeLessThan(1);
  }
  await ctx.close();
});
