import { test, expect, type Page } from './support/test';
import { E2E, hostEntersStudio, mongo, resetSession, SIGNED_OUT, signIn, LIVEKIT_WS } from './support/helpers';
import { dropSetups, makeSetup, rendererToken } from './support/scenes';

/**
 * The shared show clock (lib/stage/showClock.ts, tracker live-presentation-misc):
 * a count-up timer source, a clock and a countdown read the same time in the
 * studio and on the stream renderer (/egress, the page LiveKit egress records),
 * even when the studio's computer clock is 45 s off. The take timer shows 00:00
 * before the take, counts with it, and is back to 00:00 after Stop; the timer
 * since going live stays at 00:00 while nothing is streamed.
 */

const SKEW_MS = 45_000;
const L = (id: string, props: Record<string, unknown>, at: Record<string, number>) => ({ id, type: 'widget', name: id, ...at, props: { size: 3, color: '#FFFFFF', accent: '#C7F000', background: '#0A0A0Acc', ...props } });

async function streamView(page: Page): Promise<void> {
  await page.getByRole('radiogroup', { name: 'Stage shows' }).getByRole('radio', { name: 'Stream view' }).click({ timeout: 60_000 });
}

const face = (page: Page, id: string) => page.locator(`[data-layer="${id}"] [data-time-face]`).first();
const secondsOf = (text: string): number => text.split(':').map(Number).reduce((a, n) => a * 60 + n, 0);

/** Both pages' readings of one widget taken together, as seconds. */
async function both(studio: Page, egress: Page, id: string): Promise<[number, number]> {
  const [a, b] = await Promise.all([face(studio, id).textContent(), face(egress, id).textContent()]);
  return [secondsOf(a ?? ''), secondsOf(b ?? '')];
}

test.beforeEach(() => resetSession());
test.afterAll(() => resetSession());

test('timer, clock and countdown read the same show clock in the studio and on the stream', async ({ page: host, browser }) => {
  test.setTimeout(300_000);
  const since = Date.now();
  try {
    // The studio's computer runs 45 s fast; only the show clock can put it right.
    await host.addInitScript((skew) => { const real = Date.now.bind(Date); Date.now = () => real() + skew; }, SKEW_MS);
    await signIn(host);
    const setupId = await makeSetup(host, 'E2E show clock', [{ id: 'clock1', name: 'Live', layers: [
      { id: 'bg', type: 'color', name: 'Back', x: 0, y: 0, w: 100, h: 100, props: { color: '#0A0A0A' } },
      L('take', { kind: 'timer', from: 'take', title: 'Take' }, { x: 2, y: 2, w: 22, h: 16 }),
      L('live', { kind: 'timer', from: 'live', title: 'Live for' }, { x: 26, y: 2, w: 22, h: 16 }),
      L('cd', { kind: 'countdown', title: 'Break ends', until: Date.now() + 20 * 60_000, text: 'Back' }, { x: 50, y: 2, w: 22, h: 16 }),
      L('clock', { kind: 'clock', tz: 'UTC', hour12: false }, { x: 74, y: 2, w: 22, h: 10 }),
    ] }]);
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{live:{setupId:ObjectId("${setupId}"),sceneId:"clock1",at:Date.now()}}})`);

    await hostEntersStudio(host);
    await streamView(host);
    const rctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 720 }, storageState: SIGNED_OUT });
    const egress = await rctx.newPage();
    await egress.goto(`/egress?url=${encodeURIComponent(LIVEKIT_WS)}&token=${await rendererToken(E2E.sessionId)}`);
    await expect(face(egress, 'take')).toBeVisible({ timeout: 60_000 });
    await expect(face(host, 'take')).toBeVisible({ timeout: 60_000 });

    // Before the take: both timers at 00:00 on both pages.
    for (const p of [host, egress]) {
      await expect(face(p, 'take')).toHaveText('00:00');
      await expect(face(p, 'live')).toHaveText('00:00');
    }
    // The countdown and the clock already agree, though the studio's own clock is 45 s off.
    await expect.poll(async () => { const [a, b] = await both(host, egress, 'cd'); return Math.abs(a - b); }, { timeout: 20_000 }).toBeLessThanOrEqual(1);
    await expect.poll(async () => (await host.locator('[data-layer="clock"]').textContent()) === (await egress.locator('[data-layer="clock"]').textContent()), { timeout: 70_000 }).toBe(true);
    await host.screenshot({ path: test.info().outputPath('studio-before.png') });

    // The take: the timer counts with it, the same on both pages.
    await host.getByRole('button', { name: /^Record$/ }).click();
    await expect(host.getByText(/Recording (· )?\d+:\d\d/).first()).toBeVisible({ timeout: 30_000 });
    await expect.poll(async () => (await both(host, egress, 'take'))[1], { timeout: 30_000 }).toBeGreaterThanOrEqual(3);
    for (let i = 0; i < 3; i++) {
      const [a, b] = await both(host, egress, 'take');
      expect(Math.abs(a - b), `studio ${a} s, stream ${b} s`).toBeLessThanOrEqual(1);
      await host.waitForTimeout(900);
    }
    await expect(face(egress, 'live')).toHaveText('00:00');
    await host.screenshot({ path: test.info().outputPath('studio-recording.png') });
    await egress.screenshot({ path: test.info().outputPath('stream-recording.png') });

    // Stop: the take timer goes back to 00:00 everywhere.
    await host.getByRole('button', { name: /^Stop/ }).first().click();
    await expect(face(egress, 'take')).toHaveText('00:00', { timeout: 30_000 });
    await expect(face(host, 'take')).toHaveText('00:00', { timeout: 30_000 });
    await rctx.close();
  } finally {
    dropSetups(since);
  }
});
