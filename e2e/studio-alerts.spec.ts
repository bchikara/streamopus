import { test, expect, type Page } from './support/test';
import { E2E, hostEntersStudio, mongo, resetSession, SIGNED_OUT, signIn, LIVEKIT_WS } from './support/helpers';
import { dropSetups, makeSetup, rendererToken } from './support/scenes';
import { API } from './support/editor';

/**
 * Stream alerts (tracker show-events-alerts): the host fires test alerts from
 * the Show panel's Alerts card; each plays in the scene's Alerts layer on the
 * studio program and on the stream renderer, one at a time; Pause holds the
 * line, Resume plays the next, Skip drops the one on screen.
 */

const L = (id: string, type: string, name: string, p: Record<string, unknown> = {}, at: Record<string, number> = {}) => ({ id, type, name, x: 10, y: 10, w: 30, h: 20, ...at, props: p });

async function streamView(page: Page): Promise<void> {
  await page.getByRole('radiogroup', { name: 'Stage shows' }).getByRole('radio', { name: 'Stream view' }).click({ timeout: 60_000 });
}

const alertIn = (page: Page) => page.locator('[data-layer="alerts1"] [data-alert-text]').filter({ visible: true }).first();

test.beforeEach(() => resetSession());
test.afterAll(() => resetSession());

test('test alerts play one at a time on the program and the stream; pause and skip work', async ({ page: host, browser }) => {
  test.setTimeout(300_000);
  const since = Date.now();
  try {
    await signIn(host);
    const setupId = await makeSetup(host, 'E2E alerts', [{ id: 'al1', name: 'Live', layers: [
      L('bg', 'color', 'Back', { color: '#0A0A0A' }, { x: 0, y: 0, w: 100, h: 100 }),
      L('grid', 'grid', 'Everyone', { nameTags: true, layout: 'auto', fit: 'fill' }, { x: 5, y: 25, w: 90, h: 70 }),
      L('alerts1', 'alerts', 'Alerts', { followText: '{name} just followed', followMs: 4000, raidText: '{name} raids with {amount}', raidMs: 4000 }, { x: 25, y: 4, w: 50, h: 18 }),
    ] }]);
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{live:{setupId:ObjectId("${setupId}"),sceneId:"al1"}}})`);
    await hostEntersStudio(host);
    await streamView(host);

    const rctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 720 }, storageState: SIGNED_OUT });
    const egress = await rctx.newPage();
    await egress.goto(`/egress?url=${encodeURIComponent(LIVEKIT_WS)}&token=${await rendererToken(E2E.sessionId)}`);
    await expect(egress.locator('[data-layer="bg"]')).toHaveCount(1, { timeout: 60_000 });

    await host.getByRole('tab', { name: 'Show' }).click();
    const panel = host.getByRole('complementary').filter({ has: host.getByRole('heading', { name: 'Show' }) }).filter({ visible: true }).last();
    const card = panel.getByRole('region', { name: 'Alerts' });

    // One follow: on the program and the stream, then gone by itself.
    await card.getByRole('radio', { name: 'Follow' }).click();
    await card.getByRole('button', { name: 'Send test follow' }).click();
    await expect(alertIn(host)).toContainText('Test viewer just followed', { timeout: 10_000 });
    await expect(alertIn(egress)).toContainText('Test viewer just followed', { timeout: 10_000 });
    await expect(card.locator('[data-alert-now]')).toContainText('Follow: Test viewer');
    await expect(egress.locator('[data-layer="alerts1"] [data-alert-text]')).toHaveCount(0, { timeout: 10_000 });

    // Pause, queue two: nothing plays and the card counts them.
    await card.getByRole('button', { name: 'Pause' }).click();
    await expect(card.getByRole('status')).toHaveText('Paused');
    await card.getByRole('radio', { name: 'Raid' }).click();
    await card.getByRole('button', { name: 'Send test raid' }).click();
    await card.getByRole('button', { name: 'Send test raid' }).click();
    await expect(card).toContainText('2 waiting until you resume');
    await expect(egress.locator('[data-layer="alerts1"] [data-alert-text]')).toHaveCount(0);

    // Resume: the first raid plays alone (never two at once); Skip drops it and the second follows.
    await card.getByRole('button', { name: 'Resume' }).click();
    await expect(alertIn(egress)).toContainText('Test channel raids with 12', { timeout: 10_000 });
    await expect(egress.locator('[data-layer="alerts1"] [data-alert-text]')).toHaveCount(1);
    await expect(card).toContainText('1 waiting');
    await card.getByRole('button', { name: 'Skip' }).click();
    await expect(card).not.toContainText('waiting', { timeout: 10_000 });
    await expect(alertIn(egress)).toContainText('Test channel raids with 12', { timeout: 10_000 });

    // Without a sign-in the server refuses (guests get 403 from canRunShow, like the Show panel).
    const refused = await egress.request.post(`${API}/api/sessions/${E2E.sessionId}/alerts/test`, { data: { kind: 'follow' } });
    expect(refused.status()).toBe(401);

    await rctx.close();
  } finally {
    dropSetups(since);
  }
});
