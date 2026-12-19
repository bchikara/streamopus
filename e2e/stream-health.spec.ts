import { test, expect, type Page } from './support/test';
import { E2E, hostEntersStudio, mongo, resetSession } from './support/helpers';
import { API } from './support/editor';
import { openMorePanel } from './support/studioPanels';

/**
 * Stream health (tracker stream-health): a real stream through the local
 * egress to the local MediaMTX receiver (docs/local-dev.md "Testing live
 * output locally": colima, `docker start cue-rtmp cue-egress`, LiveKit with
 * `--node-ip $(ipconfig getifaddr en0) --redis-host 127.0.0.1:6379`).
 * Never a real platform.
 *
 * - The Health panel shows the destination live, the stream page's readings
 *   (frame rate, data, sound) and one calm status line.
 * - A destination nobody can reach goes reconnecting or failed with its reason
 *   in plain words and offers "Retry this destination"; the good one stays live.
 * - The stream page's endpoint refuses a reading without a valid egress token.
 * - After Stop the report is saved with the session and shown in the Library.
 */

const RTMP = process.env.E2E_RTMP_URL ?? 'rtmp://cue-rtmp:1935/live';
const UNREACHABLE = 'rtmp://cue-nowhere.invalid:1935/live';

const bearer = async (page: Page): Promise<Record<string, string>> => {
  const t = await page.evaluate(() => localStorage.getItem('token'));
  return t ? { Authorization: `Bearer ${t}` } : {};
};

async function stopAll(page: Page): Promise<void> {
  const list = await page.request.get(`${API}/api/livekit/egress/list?roomName=${E2E.sessionId}`, { headers: await bearer(page) });
  const streams = ((await list.json()) as { streams?: Array<{ egressId: string }> }).streams ?? [];
  for (const s of streams) await page.request.post(`${API}/api/livekit/egress/stop`, { headers: await bearer(page), data: { egressId: s.egressId } });
}

test.beforeEach(() => resetSession());
test.afterAll(() => {
  resetSession();
  mongo(`db.streamreports.deleteMany({sessionId:"${E2E.sessionId}", startedAt:{$gte:new Date(Date.now()-3600e3)}})`);
});

test('the Health panel follows a real stream and the report lands in the Library', async ({ page: host }) => {
  test.setTimeout(360_000);
  await hostEntersStudio(host);

  const bad = await host.request.post(`${API}/api/livekit/egress/health`, { data: { token: 'not-a-token', fps: 30, kbps: 1, levelDb: -10, dropped: 0 } });
  expect(bad.status()).toBe(401);

  // Destinations are named by handle: the key stays on the server (backend services/liveTargets.ts).
  const key = `health-${Date.now()}`;
  const handleFor = async (url: string): Promise<string> => {
    const r = await host.request.post(`${API}/api/livekit/destinations`, { headers: await bearer(host), data: { roomName: E2E.sessionId, platform: 'custom', url, streamKey: key } });
    expect(r.status()).toBe(201);
    const text = await r.text();
    expect(text).not.toContain(key);
    return (JSON.parse(text) as { destination: { handle: string } }).destination.handle;
  };
  const good = await handleFor(RTMP);
  const unreachable = await handleFor(UNREACHABLE);
  const start = await host.request.post(`${API}/api/livekit/egress/start`, {
    headers: await bearer(host),
    data: { roomName: E2E.sessionId, targets: [{ handle: good }] },
  });
  expect(start.ok()).toBeTruthy();
  expect(await start.text()).not.toContain(key);
  const { egressId } = (await start.json()) as { egressId: string };

  try {
    await openMorePanel(host, 'Stream health');
    const dests = host.getByRole('region', { name: 'Destinations' });
    await expect(dests).toContainText('cue-rtmp', { timeout: 90_000 });
    await expect(dests).toContainText('Live', { timeout: 90_000 });
    await expect(host.getByRole('status').filter({ hasText: 'All good. Live on cue-rtmp.' })).toBeVisible({ timeout: 60_000 });

    // The stream page reports every 3 s: the output card fills with readings.
    const output = host.getByRole('region', { name: 'Stream output 16:9' });
    await expect(output).toContainText(/\d+ fps/, { timeout: 60_000 });
    await expect(output).toContainText(/kbps/);
    await expect(output.getByRole('img', { name: 'Frame rate, last 5 minutes' })).toBeVisible();

    // A second destination nobody can reach: reconnecting or failed, in plain words, with Retry once it failed.
    const add = await host.request.post(`${API}/api/livekit/egress/update`, { headers: await bearer(host), data: { egressId, add: [{ handle: unreachable }] } });
    expect(add.ok()).toBeTruthy();
    await expect(dests).toContainText('cue-nowhere.invalid', { timeout: 30_000 });
    await expect(dests).toContainText(/Reconnecting|Failed/, { timeout: 120_000 });
    await expect(dests).toContainText(/Could not reach the platform|Trying again|stream to this destination stopped/, { timeout: 120_000 });
    await expect(dests.getByRole('button', { name: 'Retry this destination' })).toBeVisible({ timeout: 180_000 });
    // The good destination stays live, and only the failure is red in the status line.
    await expect(dests.locator('li', { hasText: 'cue-rtmp' })).toContainText('Live');

    await host.request.post(`${API}/api/livekit/egress/update`, { headers: await bearer(host), data: { egressId, remove: [{ handle: unreachable }] } });
  } finally {
    await stopAll(host);
  }

  // The report is saved once the monitor sees the egress end.
  await expect.poll(async () => {
    const r = await host.request.get(`${API}/api/livekit/stream-reports?sessionId=${E2E.sessionId}`, { headers: await bearer(host) });
    const reports = ((await r.json()) as { reports?: Array<{ destinations: Array<{ host: string; liveSec: number }> }> }).reports ?? [];
    return reports[0]?.destinations.find((d) => d.host === 'cue-rtmp')?.liveSec ?? 0;
  }, { timeout: 60_000 }).toBeGreaterThan(5);

  await host.goto(`/dashboard/library/${E2E.sessionId}`);
  const section = host.getByRole('region', { name: 'Live streams' });
  if (await host.getByText('This session isn’t in your library').isVisible().catch(() => false)) {
    test.info().annotations.push({ type: 'note', description: 'The e2e session has no takes, so the Library has no page for it; report checked over REST.' });
    return;
  }
  await expect(section).toContainText('cue-rtmp', { timeout: 30_000 });
  await expect(section).toContainText(/live \d+/);
});
