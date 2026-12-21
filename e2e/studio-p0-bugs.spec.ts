import { test, expect, type Page } from './support/test';
import { E2E, bringOn, guestJoins, hostEntersStudio, mongo, newPerson, producerJoins, resetSession, SIGNED_OUT, savedTracks, LIVEKIT_WS } from './support/helpers';
import { rendererToken } from './support/scenes';

/**
 * The four studio P0 bugs (tracker studio-bug-*):
 *  1. a host's private talk never reaches the stream renderer (live or program recording);
 *  2. a producer's Record starts the host's own recorder too, and Stop stops it;
 *  3. after a socket-only drop the studio rejoins and stage changes still arrive;
 *  4. the Go live panel derives a running stream from the server after a reload.
 * Each person is in their own browser context (their own sign-in).
 */

function producerLink(): string {
  let token = mongo(`print(db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}).producerToken || "")`);
  if (!token) {
    token = `e2eprod${Date.now().toString(36)}`;
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{producerToken:"${token}"}})`);
  }
  return `/join/${token}`;
}

/** The audio elements the stream renderer plays for people (one per mic or screen sound). */
const rendererAudio = (egress: Page) => egress.locator('main > audio').count();

/** Lets the test drop only the socket (contexts/SocketContext.tsx exposeForTests). */
const withSocketHook = (page: Page) => page.addInitScript(() => { try { localStorage.setItem('cue:e2e-hooks', '1'); } catch { /* no storage */ } });

test.beforeEach(() => resetSession());
test.afterAll(() => resetSession());

test('bug 1: a host talking privately is not in the stream renderer, and is back after the talk', async ({ page: host, browser }) => {
  test.setTimeout(300_000);
  await hostEntersStudio(host);
  const { ctx, page: guest } = await newPerson(browser);
  await guestJoins(guest, 'Talk Guest');

  const rctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 720 }, storageState: SIGNED_OUT });
  const egress = await rctx.newPage();
  await egress.goto(`/egress?url=${encodeURIComponent(LIVEKIT_WS)}&token=${await rendererToken(E2E.sessionId)}`);
  // Only the host is on stage: the renderer plays the host's mic.
  await expect.poll(() => rendererAudio(egress), { timeout: 60_000 }).toBeGreaterThan(0);

  await host.getByRole('listitem', { name: 'Talk Guest, backstage' }).getByRole('button', { name: /^Talk$/ }).click({ timeout: 60_000 });
  await expect(host.getByText('Talking privately with Talk Guest')).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => rendererAudio(egress), { timeout: 15_000 }).toBe(0);

  await host.getByRole('button', { name: 'End talk' }).first().click();
  await expect.poll(() => rendererAudio(egress), { timeout: 15_000 }).toBeGreaterThan(0);
  await rctx.close();
  await ctx.close();
});

test('bug 2: a producer starts and stops the take; the host recorded their own track', async ({ page: host, browser }) => {
  test.setTimeout(420_000);
  await hostEntersStudio(host);
  const pctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 900 }, storageState: SIGNED_OUT });
  const producer = await pctx.newPage();
  await producerJoins(producer, producerLink());

  const started = Date.now();
  await producer.getByRole('button', { name: /^Record$/ }).click({ timeout: 60_000 });
  await expect(host.getByText(/Recording (· )?\d+:\d\d/)).toBeVisible({ timeout: 30_000 });
  await host.waitForTimeout(10_000);
  // The host's recorder really runs: it has captured bytes for this take.
  await expect.poll(() => host.evaluate(() => document.body.innerText.includes('your own recorder did not start')), { timeout: 5_000 }).toBe(false);
  await producer.getByRole('button', { name: /^Stop/ }).first().click();
  await expect(host.getByText(/Recording (· )?\d+:\d\d/)).toBeHidden({ timeout: 30_000 });

  const { status, tracks } = await savedTracks(started);
  expect(status).toBe('ready');
  const hostId = mongo(`print(String(db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}).userId))`);
  const hostName = mongo(`print((db.users.findOne({_id:ObjectId("${hostId}")})||{}).name||"")`);
  expect(tracks.some((t) => t.name === hostName && t.type === 'video'), JSON.stringify(tracks)).toBe(true);
  // The producer is never recorded.
  expect(tracks.some((t) => t.name === 'E2E Producer'), JSON.stringify(tracks)).toBe(false);
  await pctx.close();
});

test('bug 3: after a socket-only drop the guest rejoins and still hears that they are on stage', async ({ page: host, browser }) => {
  test.setTimeout(300_000);
  await hostEntersStudio(host);
  const { ctx, page: guest } = await newPerson(browser);
  await withSocketHook(guest);
  await guestJoins(guest, 'Blip Guest');
  await expect(guest.getByText('You’re backstage')).toBeVisible({ timeout: 60_000 });

  // Drop the transport only (LiveKit stays up); socket.io reconnects by itself and emits `connect`, not `reconnect`.
  await guest.evaluate(() => (window as unknown as { __cueSocket: { io: { engine: { close: () => void } } } }).__cueSocket.io.engine.close());
  await expect.poll(() => guest.evaluate(() => (window as unknown as { __cueSocket: { connected: boolean } }).__cueSocket.connected), { timeout: 30_000 }).toBe(true);
  // The server dropped the old socket's rooms; only a rejoin brings the next stage change.
  await guest.waitForTimeout(2_000);

  await bringOn(host, 'Blip Guest');
  // Being brought on is said in the guest's top status line for 6 s (GuestTopBar useJustOnStage, since
  // 0e6c81d44), not in a toast: matched by its test id, like mobile-guest.spec.ts expectOnStage.
  await expect(guest.getByTestId('guest-on-stage-line')).toBeVisible({ timeout: 30_000 });
  await ctx.close();
});

test('bug 4: after a reload the Go live panel shows the running stream with End stream, from the server', async ({ page: host }) => {
  test.setTimeout(240_000);
  // No real stream in the test stack: the server's answer is stood in for (the panel and the chip read only it).
  const streams = [{ egressId: 'EG_e2e', active: true, destinations: 1, failing: 0, format: 'landscape', targets: [{ host: 'a.rtmp.youtube.com', failing: false }] }];
  await host.route('**/api/livekit/egress/list**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ streams }) }));
  await host.route('**/api/livekit/egress/stop', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ egressId: 'EG_e2e', status: 3 }) }));
  await hostEntersStudio(host);
  await host.reload();
  await host.getByRole('button', { name: /Enter studio/i }).click({ timeout: 120_000 }).catch(() => undefined);

  await host.getByRole('button', { name: 'Manage stream' }).first().click({ timeout: 60_000 });
  const panel = host.getByRole('dialog', { name: 'You are live' });
  await expect(panel).toBeVisible({ timeout: 15_000 });
  await expect(panel.getByText('YouTube Live')).toBeVisible();
  const stop = host.waitForRequest((r) => r.url().includes('/api/livekit/egress/stop') && r.method() === 'POST');
  await panel.getByRole('button', { name: 'End stream' }).click();
  expect(JSON.parse((await stop).postData() ?? '{}')).toEqual({ egressId: 'EG_e2e' });
});
