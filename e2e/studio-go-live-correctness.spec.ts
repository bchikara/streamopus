import { test, expect, type Locator, type Page } from './support/test';
import { E2E, hostEntersStudio, mongo, newPerson, producerJoins, resetSession, signIn, SIGNED_OUT, LIVEKIT_WS } from './support/helpers';
import { dropSetups, rendererToken } from './support/scenes';

/**
 * Go live and on-air correctness (studio roles audit 2026-12-04, #1 #3 #4 #10 #11):
 * - #1 picking a pack setup in the studio's Go live dialog makes it the
 *   session's setup: the Scenes tab appears, the pre-flight names the opening
 *   scene, and the stream page (/egress) draws the pack
 * - #10 the pack's "Your handle" starts empty with the stand-in as a hint, the
 *   stand-in never reaches the stream, and the Go live checks say so
 * - #3 a chosen scene reads "Ready" for host and producer until something
 *   really goes out, then "On air"
 * - #11 the producer's Go live is off, with the reason, for a setup with no destinations
 * - #4 ending while live says it ends the stream, and the stream page goes to
 *   a clean empty frame; the session's live setup and show are cleared
 *
 * No egress runs locally: "live" is the host's own live status answered as
 * one YouTube stream (GET /api/livekit/egress/list in the host's browser), the
 * way the studio reads it. The server-side stop is covered by
 * backend services/__checks__/show-end-db.check.ts.
 */

const SHOT = (name: string) => test.info().outputPath(`${name}.jpg`);
const shot = (p: Page | Locator, name: string) => p.screenshot({ path: SHOT(name), type: 'jpeg', quality: 80 });

function producerLink(): string {
  let token = mongo(`print(db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}).producerToken || "")`);
  if (!token) {
    token = `e2eprod${Date.now().toString(36)}`;
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{producerToken:"${token}"}})`);
  }
  return `/join/${token}`;
}

const liveSetupId = () => mongo(`const s=db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}); print(s.live&&s.live.setupId?String(s.live.setupId):"none")`);
const egressPack = (page: Page) => page.evaluate(() => document.querySelector('[data-look]')?.getAttribute('data-look') ?? null);
const sceneChip = (page: Page) => page.getByTestId('scene-chip');

/** Opens the Scenes panel and returns the row of a scene. */
async function sceneRow(page: Page, name: string): Promise<Locator> {
  // The tab toggles its panel: only open it when it is closed.
  if (!(await page.getByRole('region', { name: 'Scenes' }).isVisible())) await page.getByRole('tab', { name: 'Scenes' }).click();
  return page.getByRole('region', { name: 'Scenes' }).getByRole('button', { name: new RegExp(`^${name}`) }).first();
}

function restoreSession(): void {
  resetSession();
  mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{status:"scheduled"},$unset:{endedAt:1,recordProgram:1}})`);
}

test.beforeEach(() => restoreSession());
test.afterAll(() => restoreSession());

test('a pack picked in Go live goes to the stage and the stream; Ready until live; producer Go live off without destinations; End clears the stream', async ({ page: host, browser }) => {
  test.setTimeout(480_000);
  const since = Date.now();
  const rctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 720 }, storageState: SIGNED_OUT });
  const { ctx: pctx, page: producer } = await newPerson(browser);
  try {
    // A Neon Vice setup through the real gallery; its handle starts empty with the stand-in as a hint (#10).
    await signIn(host);
    await host.goto('/dashboard/setups');
    await host.getByRole('button', { name: 'New setup' }).first().click();
    await host.getByRole('region', { name: 'Show packs' }).getByRole('button', { name: /Neon Vice/ }).click();
    const handle = host.getByRole('textbox', { name: 'Your handle' });
    await expect(handle).toHaveValue('');
    await expect(handle).toHaveAttribute('placeholder', '@yourchannel');
    await host.getByRole('button', { name: 'Use Neon Vice' }).click();
    await host.waitForURL(/\/dashboard\/setups\/[0-9a-f]{24}\/scenes/, { timeout: 120_000 });
    const setupId = /setups\/([0-9a-f]{24})/.exec(host.url())![1];
    const first = mongo(`print(db.setups.findOne({_id:ObjectId("${setupId}")}).scenes[0].name)`);
    expect(liveSetupId()).toBe('none');

    // The host in the studio, and the stream page joined like egress.
    await hostEntersStudio(host);
    const egress = await rctx.newPage();
    await egress.goto(`/egress?url=${encodeURIComponent(LIVEKIT_WS)}&token=${await rendererToken(E2E.sessionId)}`);

    // #1: one pick in the Go live dialog makes the setup the session's.
    await host.getByRole('button', { name: 'Go live' }).first().click();
    const dialog = host.getByRole('dialog', { name: 'Go live' });
    await dialog.getByRole('radiogroup', { name: 'Setup' }).getByRole('radio', { name: /^Neon Vice/ }).click();
    await expect.poll(liveSetupId, { timeout: 30_000 }).toBe(setupId);
    const checks = dialog.getByRole('region', { name: 'Before you go live' });
    await expect(checks.getByText(`Opens on: ${first}`)).toBeVisible({ timeout: 30_000 });
    await expect(checks.getByText('No setup is in use')).toHaveCount(0);
    // #10: the stand-in handle is flagged before air.
    await expect(checks.getByText('Your handle is still the placeholder')).toBeVisible();
    await shot(dialog, 'go-live-setup-picked');
    await host.keyboard.press('Escape');
    await expect(dialog).toBeHidden();

    // #1 on the stage: the Scenes tab, and the stream draws the pack without the stand-in handle.
    await expect(host.getByRole('tab', { name: 'Scenes' })).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => egressPack(egress), { timeout: 90_000 }).toBe('neon-vice');
    expect(await egress.locator('body').innerText()).not.toContain('@yourchannel');
    await shot(egress, 'egress-pack');

    // #3: chosen but nothing going out: Ready, for the host...
    await expect(sceneChip(host)).toHaveText(`Ready · ${first}`, { timeout: 30_000 });
    const hostRow = await sceneRow(host, first);
    await expect(hostRow).toContainText('Ready');
    await expect(hostRow).not.toContainText('On air');
    await shot(host, 'host-ready');

    // ...and the producer; whose Go live is off for a setup with no destinations (#11).
    await producerJoins(producer, producerLink());
    await expect(sceneChip(producer)).toHaveText(`Ready · ${first}`, { timeout: 60_000 });
    await producer.getByRole('button', { name: 'Go live' }).first().click();
    const pPanel = producer.getByTestId('producer-live-panel');
    await expect(pPanel.getByRole('radio', { name: /Neon Vice/ })).toHaveAttribute('aria-checked', 'true', { timeout: 60_000 });
    await expect(pPanel.getByText('This setup has no destinations.')).toBeVisible();
    await expect(pPanel.getByRole('button', { name: /Go live/ })).toBeDisabled();
    await shot(pPanel, 'producer-go-live-off');
    await producer.keyboard.press('Escape');

    // #3: once the stream is really going out, On air.
    await host.route('**/api/livekit/egress/list**', (route) => route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ streams: [{ egressId: 'EG_e2e_sim', active: true, destinations: 1, failing: 0, format: 'landscape', platforms: ['YouTube'], targets: [{ host: 'a.rtmp.youtube.com', failing: false }], startedAt: Date.now() }] }),
    }));
    await host.evaluate(() => window.dispatchEvent(new Event('cue:stream-started-by-host')));
    await expect(sceneChip(host)).toHaveText(`On air · ${first}`, { timeout: 30_000 });
    await expect(await sceneRow(host, first)).toContainText('On air');
    await shot(host, 'host-on-air');

    // #4: End while live names the stream, and the stream page goes empty.
    await host.getByTitle('Leave or end the session').click();
    await expect(host.getByRole('menuitem', { name: /End for everyone/ })).toContainText('Ends the stream and closes the room');
    await host.getByRole('menuitem', { name: /End for everyone/ }).click();
    const ask = host.getByRole('alertdialog', { name: 'End the live stream and the session?' });
    await expect(ask).toContainText('This ends the live stream on YouTube');
    await shot(ask, 'end-confirm-live');
    await ask.getByRole('button', { name: 'End stream and session' }).click();
    await expect.poll(() => mongo(`const s=db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}); print(JSON.stringify({status:s.status, live:Boolean(s.live), show:Boolean(s.show)}))`), { timeout: 30_000 })
      .toBe(JSON.stringify({ status: 'ended', live: false, show: false }));
    await expect(egress.locator('main[data-ended="true"]')).toBeVisible({ timeout: 30_000 });
    await expect(egress.locator('[data-look]')).toHaveCount(0);
    await shot(egress, 'egress-after-end');
  } finally {
    await rctx.close();
    await pctx.close();
    mongo(`const u=db.users.findOne({email:"${E2E.email}"}); db.brands.deleteMany({userId:u._id,createdAt:{$gt:new Date(${since})}})`);
    dropSetups(since);
  }
});
