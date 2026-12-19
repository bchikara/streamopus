import { test, expect } from './support/test';
// The runner gives every browser the config's Chrome channel and flags; Safari is launched without them.
import { webkit, type Browser } from 'playwright-core';
import { SIGNED_OUT, bringOn, guestJoins, hostEntersStudio, resetSession, savedTracks } from './support/helpers';
import { startLiveKitTunnel, useLiveKitTunnel } from './support/livekit-tls';

/**
 * Safari (WebKit, with Playwright's mock camera and mic) as a guest next to a
 * Chrome host. Covers MP4 recording, the crash journal (Safari's IndexedDB
 * rejects Blobs) and the green room's one-click Allow.
 */
let safari: Browser;
let stopTunnel: () => void;

test.beforeAll(async () => {
  stopTunnel = await startLiveKitTunnel();
  safari = await webkit.launch({ channel: undefined, args: [] });
});
test.afterAll(async () => { await safari?.close(); stopTunnel?.(); });
test.beforeEach(() => resetSession());

async function safariGuest(name: string) {
  const ctx = await safari.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 900 }, storageState: SIGNED_OUT });
  const page = await ctx.newPage();
  await useLiveKitTunnel(page);
  let journalFailures = 0;
  page.on('console', (m) => { if (m.text().includes('appendChunk failed')) journalFailures++; });
  const recent: string[] = [];
  page.on('console', (m) => { recent.push(`${new Date().toISOString().slice(11, 23)} ${m.type()} ${m.text().slice(0, 160)}`); if (recent.length > 40) recent.shift(); });
  const recLog: string[] = [];
  page.on('console', (m) => { if (/TakeRun|Recording|recover|segment|upload|take|Journal|GuestRecording|recording-state/i.test(m.text())) recLog.push(`${new Date().toISOString().slice(11, 23)} ${m.text().slice(0, 220)}`); });
  (page as unknown as { __recLog: string[] }).__recLog = recLog;
  page.on('crash', () => { console.log(`SAFARI PAGE CRASHED at ${new Date().toISOString().slice(11, 23)}; last console lines:\n${recent.join('\n')}`); });
  await guestJoins(page, name);
  return { ctx, page, journalFailures: () => journalFailures };
}

test('Safari guest records, survives a refresh, and lines up with the host @needs-webkit-camera', async ({ page: host }) => {
  await hostEntersStudio(host);
  const guest = await safariGuest('Safari E2E');
  await bringOn(host, 'Safari E2E');
  const started = Date.now();
  await host.getByRole('button', { name: /^Record$/ }).click();
  await host.waitForTimeout(8000);
  await guest.page.bringToFront();
  await guest.page.reload();
  await guest.page.bringToFront(); // WebKit starts the camera only for a focused page; a person who refreshed has it focused
  try {
    await expect(guest.page.getByRole('tab', { name: 'People' })).toBeVisible({ timeout: 60_000 });
  } catch (e) {
    await guest.page.screenshot({ path: test.info().outputPath('safari-guest-after-reload.png') });
    throw e;
  }
  await host.waitForTimeout(10_000);
  await host.getByRole('button', { name: /^Stop/ }).first().click();

  const { status, tracks } = await savedTracks(started);
  expect(status).toBe('ready');
  const h = tracks.find((t) => t.name === 'E2E Test Host' && t.type === 'video');
  const g = tracks.find((t) => t.name === 'Safari E2E' && t.type === 'video');
  if (!(h && g)) console.log(`SAFARI GUEST RECORDING LOG:\n${(guest.page as unknown as { __recLog: string[] }).__recLog.join('\n')}`);
  expect(h && g, JSON.stringify(tracks)).toBeTruthy();
  expect(Math.abs(h!.duration - g!.duration)).toBeLessThan(2);
  expect(guest.journalFailures()).toBe(0);
  await guest.ctx.close();
});

test('Safari guest: Lossless adds a WAV as long as their video @needs-webkit-camera', async ({ page: host }) => {
  await hostEntersStudio(host);
  await host.getByRole('button', { name: 'More', exact: true }).first().click();
  await host.getByRole('menuitem', { name: /Settings/ }).click();
  await host.getByText('Adds a WAV copy, ~350 MB an hour').click();
  await expect(host.getByText(/plus an uncompressed 48 kHz WAV/)).toBeVisible();
  await host.keyboard.press('Escape');
  const guest = await safariGuest('Safari WAV');
  await bringOn(host, 'Safari WAV');
  await guest.page.bringToFront();
  const started = Date.now();
  await host.getByRole('button', { name: /^Record$/ }).click();
  await expect(host.getByText(/Recording (· )?\d+:\d\d/)).toBeVisible({ timeout: 30_000 });
  await host.waitForTimeout(12_000);
  await host.getByRole('button', { name: /^Stop/ }).first().click();

  const { status, tracks } = await savedTracks(started);
  expect(status).toBe('ready');
  const v = tracks.find((t) => t.name === 'Safari WAV' && t.type === 'video');
  const wav = tracks.find((t) => t.name === 'Safari WAV' && t.format === 'audio/wav');
  if (!(v && wav)) console.log(`SAFARI GUEST RECORDING LOG:\n${(guest.page as unknown as { __recLog: string[] }).__recLog.join('\n')}`);
  expect(v && wav, JSON.stringify(tracks)).toBeTruthy();
  expect(Math.abs(wav!.duration - v!.duration), `WAV ${wav!.duration}s vs video ${v!.duration}s`).toBeLessThan(1);
  await guest.ctx.close();
});
