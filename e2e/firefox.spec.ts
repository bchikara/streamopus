import { test, expect, type Page } from './support/test';
// The runner gives every browser the config's Chrome channel and flags; Firefox is launched without them.
import { firefox, type Browser } from 'playwright-core';
import { SIGNED_OUT, bringOn, guestJoins, hostEntersStudio, resetSession, savedTracks, type SavedTrack } from './support/helpers';
import { startLiveKitTunnel, useLiveKitTunnel } from './support/livekit-tls';

/**
 * Firefox (Playwright's build, fake camera and mic through Firefox's own
 * prefs) as a guest next to a Chrome host. Covers WebM recording in Firefox,
 * the crash journal across a refresh, and the lossless WAV recorder
 * (AudioWorklet) in Firefox. LiveKit goes over wss like production.
 */
let ff: Browser;
let stopTunnel: () => void;

test.beforeAll(async () => {
  stopTunnel = await startLiveKitTunnel();
  ff = await firefox.launch({
    channel: undefined,
    args: [],
    firefoxUserPrefs: {
      'media.navigator.streams.fake': true,
      'media.navigator.permission.disabled': true,
      'media.autoplay.default': 0,
      'media.autoplay.blocking_policy': 0,
    },
  });
});
test.afterAll(async () => { await ff?.close(); stopTunnel?.(); });
test.beforeEach(() => resetSession());

async function firefoxGuest(name: string) {
  const ctx = await ff.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 900 }, storageState: SIGNED_OUT });
  const page = await ctx.newPage();
  await useLiveKitTunnel(page);
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error' || /appendChunk failed|PcmRecorder|TakeRun/.test(m.text())) errors.push(`${new Date().toISOString().slice(11, 23)} ${m.text().slice(0, 220)}`); });
  await guestJoins(page, name);
  return { ctx, page, errors };
}

const find = (tracks: SavedTrack[], name: string, pred: (t: SavedTrack) => boolean) => tracks.find((t) => t.name === name && pred(t));

async function chooseLossless(host: Page) {
  await host.getByRole('button', { name: 'More', exact: true }).first().click();
  await host.getByRole('menuitem', { name: /Settings/ }).click();
  await host.getByText('Adds a WAV copy, ~350 MB an hour').click();
  await expect(host.getByText(/plus an uncompressed 48 kHz WAV/)).toBeVisible();
  await host.keyboard.press('Escape');
}

test('Firefox guest records, survives a refresh, and lines up with the host', async ({ page: host }) => {
  await hostEntersStudio(host);
  const guest = await firefoxGuest('Firefox E2E');
  await bringOn(host, 'Firefox E2E');
  const started = Date.now();
  await host.getByRole('button', { name: /^Record$/ }).click();
  await expect(host.getByText(/Recording (· )?\d+:\d\d/)).toBeVisible({ timeout: 30_000 });
  await host.waitForTimeout(8000);
  await guest.page.reload();
  await expect(guest.page.getByRole('tab', { name: 'People' })).toBeVisible({ timeout: 60_000 });
  await host.waitForTimeout(10_000);
  await host.getByRole('button', { name: /^Stop/ }).first().click();

  const { status, tracks } = await savedTracks(started);
  if (status !== 'ready') console.log(`FIREFOX GUEST LOG:\n${guest.errors.join('\n')}`);
  expect(status).toBe('ready');
  const h = find(tracks, 'E2E Test Host', (t) => t.type === 'video');
  const g = find(tracks, 'Firefox E2E', (t) => t.type === 'video');
  if (!(h && g)) console.log(`FIREFOX GUEST LOG:\n${guest.errors.join('\n')}`);
  expect(h && g, JSON.stringify(tracks)).toBeTruthy();
  expect(Math.abs(h!.duration - g!.duration), `host ${h!.duration}s, Firefox ${g!.duration}s`).toBeLessThan(2);
  expect(guest.errors.filter((e) => e.includes('appendChunk failed'))).toEqual([]);
  await guest.ctx.close();
});

test('Firefox guest: Lossless adds a WAV as long as their video', async ({ page: host }) => {
  await hostEntersStudio(host);
  await chooseLossless(host);
  const guest = await firefoxGuest('Firefox WAV');
  await bringOn(host, 'Firefox WAV');
  const started = Date.now();
  await host.getByRole('button', { name: /^Record$/ }).click();
  await expect(host.getByText(/Recording (· )?\d+:\d\d/)).toBeVisible({ timeout: 30_000 });
  await host.waitForTimeout(12_000);
  await host.getByRole('button', { name: /^Stop/ }).first().click();

  const { status, tracks } = await savedTracks(started);
  if (status !== 'ready') console.log(`FIREFOX GUEST LOG:\n${guest.errors.join('\n')}`);
  expect(status).toBe('ready');
  const v = find(tracks, 'Firefox WAV', (t) => t.type === 'video');
  const wav = find(tracks, 'Firefox WAV', (t) => t.format === 'audio/wav');
  if (!(v && wav)) console.log(`FIREFOX GUEST LOG:\n${guest.errors.join('\n')}`);
  expect(v && wav, JSON.stringify(tracks)).toBeTruthy();
  expect(Math.abs(wav!.duration - v!.duration), `WAV ${wav!.duration}s vs video ${v!.duration}s`).toBeLessThan(1);
  await guest.ctx.close();
});
