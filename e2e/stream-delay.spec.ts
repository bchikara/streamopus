import { spawnSync } from 'node:child_process';
import type { Page } from '@playwright/test';
import { test, expect } from './support/test';
import { E2E, hostEntersStudio, resetSession } from './support/helpers';
import { API } from './support/editor';
import { openMorePanel } from './support/studioPanels';

/**
 * Stream delay and backup ingest (tracker stream-abr-delay-failover).
 *
 * - Setups: a destination gets a stream delay and, on YouTube only, a backup
 *   server choice; both are saved.
 * - Studio: a delayed destination goes live through the delay relay. Stream
 *   health shows "Delayed by 10 s" on that row, "Holding the stream back"
 *   while the delay fills, then Live; the receiving server gets the stream.
 *
 * The second test needs the API with EGRESS_STUB=1 (the egress stand-in: real
 * ffmpeg pushes, no LiveKit egress worker), STREAM_DELAY_INGEST_URL on a local
 * MediaMTX, and E2E_DELAY_RTMP (that MediaMTX's rtmp://host:port, readable by
 * this machine's ffmpeg). Never a real platform. Skipped without them.
 */

type Json = Record<string, unknown>;
const RTMP = process.env.E2E_DELAY_RTMP ?? '';

async function call(page: Page, method: string, url: string, body?: unknown): Promise<{ status: number; body: Json }> {
  return page.evaluate(async ({ api, method, url, body }) => {
    const r = await fetch(`${api}${url}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => ({})) as Record<string, unknown> };
  }, { api: API, method, url, body });
}

/** Does something publish on this RTMP path? (one frame read with ffmpeg) */
const receiving = (url: string): boolean => spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-rw_timeout', '5000000', '-i', url, '-frames:v', '1', '-f', 'null', '-'], { timeout: 12_000 }).status === 0;

test('a destination gets a stream delay and a backup server choice', async ({ page }) => {
  await page.goto('/dashboard/setups');
  const made = await call(page, 'POST', '/api/setups', {
    name: `Delay ${Date.now()}`, quality: '720p',
    destinations: [
      { platform: 'youtube', rtmpUrl: 'rtmp://a.rtmp.youtube.com/live2', streamKey: 'e2e-yt-key-1234' },
      { platform: 'twitch', rtmpUrl: 'rtmp://live.twitch.tv/app', streamKey: 'live_e2e_5678' },
    ],
  });
  expect(made.status).toBe(201);
  const id = String((made.body.setup as Json).id);
  await page.goto(`/dashboard/setups?setup=${id}&mode=destinations`);
  const [yt, tw] = [page.getByTestId('stream-settings').nth(0), page.getByTestId('stream-settings').nth(1)];
  await expect(yt.getByLabel('Stream delay')).toHaveValue('0');
  await yt.getByLabel('Stream delay').selectOption('30');
  await expect(yt.getByTestId('delay-line')).toHaveText('Viewers on this destination see the show 30 s later. Their comments reach you that much later too.');
  await yt.getByLabel('Backup server').selectOption('both');
  await expect(yt.getByTestId('delay-backup-line')).toHaveText('With a delay, the backup server takes over only if the main one drops.');
  // Only YouTube offers a backup server.
  await expect(tw.getByLabel('Backup server')).toHaveCount(0);
  await tw.getByLabel('Stream delay').selectOption('120');
  await expect(tw.getByTestId('delay-line')).toContainText('2 min later');
  await page.getByRole('button', { name: 'Save setup' }).click();
  await expect.poll(async () => {
    const s = ((await call(page, 'GET', '/api/setups')).body.setups as Json[]).find((x) => x.id === id);
    return JSON.stringify((s?.destinations as Json[] | undefined)?.map((d) => [d.delaySec, d.backupMode]));
  }).toBe(JSON.stringify([[30, 'both'], [120, 'failover']]));
  // The key never comes back.
  expect(JSON.stringify((await call(page, 'GET', '/api/setups')).body)).not.toContain('e2e-yt-key-1234');
  await call(page, 'DELETE', `/api/setups/${id}`);
});

test.describe('live', () => {
  test.beforeEach(() => resetSession());
  test.afterAll(() => resetSession());

  test('a delayed destination goes live through the relay and says "Delayed by 10 s"', async ({ page: host }) => {
    test.skip(!RTMP, 'needs E2E_DELAY_RTMP and the API with EGRESS_STUB=1 and STREAM_DELAY_INGEST_URL');
    test.setTimeout(240_000);
    await hostEntersStudio(host);
    const key = `delay-${Date.now()}`;
    const made = await call(host, 'POST', '/api/setups', { name: `Delayed ${Date.now()}`, destinations: [{ platform: 'custom', rtmpUrl: `${RTMP}/live`, streamKey: key, delaySec: 10 }] });
    expect(made.status).toBe(201);
    const setup = made.body.setup as Json;
    const destinationId = String(((setup.destinations as Json[])[0]).id);
    const start = await call(host, 'POST', '/api/livekit/egress/start', { roomName: E2E.sessionId, format: 'landscape', targets: [{ setupId: setup.id, destinationId }] });
    expect(start.status, JSON.stringify(start.body)).toBe(200);
    expect(JSON.stringify(start.body)).not.toContain(key);
    const egressId = String(start.body.egressId);
    try {
      await openMorePanel(host, 'Stream health');
      const dests = host.getByRole('region', { name: 'Destinations' });
      await expect(dests.getByTestId('delay-chip')).toHaveText('Delayed by 10 s', { timeout: 30_000 });
      await expect(dests).toContainText('Holding the stream back', { timeout: 30_000 });
      // The delay fills (10 s), then the push settles a few seconds before it reads Live.
      await expect(dests).not.toContainText('Holding the stream back', { timeout: 60_000 });
      await expect(dests.getByRole('listitem')).toContainText(/Live\s*Delayed by 10 s/, { timeout: 30_000 });
      // The platform (here the local media server) gets the stream; the relay's own path is never what it is told.
      expect(receiving(`${RTMP}/live/${key}`)).toBe(true);
      const health = await call(host, 'GET', `/api/livekit/egress/health?roomName=${E2E.sessionId}`);
      expect(JSON.stringify(health.body)).not.toContain(key);
      expect(JSON.stringify(health.body)).not.toMatch(/delay\/d-/);
    } finally {
      await call(host, 'POST', '/api/livekit/egress/stop', { egressId });
      await call(host, 'DELETE', `/api/setups/${String(setup.id)}`);
    }
    // Stopped: the relay plays out the last 10 s, then the row ends (never "failed": it was stopped on purpose).
    const dests = host.getByRole('region', { name: 'Destinations' });
    await expect(dests).toContainText('Playing out the last 10 s', { timeout: 15_000 });
    await expect(dests).toHaveCount(0, { timeout: 60_000 });
  });
});
