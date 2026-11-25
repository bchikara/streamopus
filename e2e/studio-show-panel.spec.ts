import { test, expect, type Page } from './support/test';
import { E2E, guestJoins, guestLeavesGreenRoom, hostEntersStudio, mongo, resetSession, SIGNED_OUT, signIn } from './support/helpers';
import { API } from './support/editor';
import { dropSetups, layersOf, makeSetup, rendererToken } from './support/scenes';

/**
 * The Show panel (docs/research/STREAM_CONTROL_PANEL.md step 1): the host and
 * a producer on a phone run the show live. Each value must reach the studio
 * program and the stream renderer (the page LiveKit egress records) at once,
 * without "Send to air", and must never change the saved scene. A guest has
 * no panel and the server refuses a guest's request.
 */

const L = (id: string, type: string, name: string, p: Record<string, unknown> = {}, at: Record<string, number> = {}) => ({ id, type, name, x: 10, y: 10, w: 30, h: 20, ...at, props: p });
const showOf = (path: string) => mongo(`const s=db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}); print(JSON.stringify(s.show ? s.show.${path} : null))`);

function producerLink(): string {
  let token = mongo(`print(db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}).producerToken || "")`);
  if (!token) {
    token = `e2eprod${Date.now().toString(36)}`;
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{producerToken:"${token}"}})`);
  }
  return `/join/${token}`;
}

async function joinAs(page: Page, link: string, name: string): Promise<void> {
  await page.goto(link);
  await page.getByLabel('Your name').fill(name, { timeout: 120_000 });
  await page.getByRole('button', { name: /Join now/i }).click();
  await guestLeavesGreenRoom(page);
}

const bearer = async (page: Page): Promise<Record<string, string>> => {
  const t = await page.evaluate(() => localStorage.getItem('token'));
  return t ? { Authorization: `Bearer ${t}` } : {};
};

/** The studio opens on People; the stream's design is one click away. */
async function streamView(page: Page): Promise<void> {
  await page.getByRole('radiogroup', { name: 'Stage shows' }).getByRole('radio', { name: 'Stream view' }).click({ timeout: 60_000 });
}

test.beforeEach(() => resetSession());
test.afterAll(() => resetSession());

test('host and a phone producer run the show live; the stream follows; guests cannot', async ({ page: host, browser }) => {
  test.setTimeout(420_000);
  const since = Date.now();
  try {
    await signIn(host);
    const setupId = await makeSetup(host, 'E2E show panel', [{ id: 'show1', name: 'Live', layers: [
      L('bg', 'color', 'Back', { color: '#0A0A0A' }, { x: 0, y: 0, w: 100, h: 100 }),
      L('grid', 'grid', 'Everyone', { nameTags: true, layout: 'auto', fit: 'fill' }, { x: 5, y: 5, w: 90, h: 80 }),
      L('logo', 'text', 'Logo', { text: 'CUE LIVE', size: 3, color: '#FFFFFF' }, { x: 80, y: 2, w: 18, h: 8 }),
    ] }]);
    const savedBefore = JSON.stringify(layersOf(setupId, 'show1'));
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{live:{setupId:ObjectId("${setupId}"),sceneId:"show1"}}})`);
    await hostEntersStudio(host);
    await streamView(host);
    const program = host.locator('[data-layer="logo"]').filter({ visible: true }).first().locator('xpath=ancestor::div[contains(@class,"aspect-video")][1]');
    await expect(program.locator('[data-layer="logo"]')).toContainText('CUE LIVE', { timeout: 60_000 });

    // The stream renderer, joined like egress.
    const rctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 720 }, storageState: SIGNED_OUT });
    const egress = await rctx.newPage();
    await egress.goto(`/egress?url=${encodeURIComponent('ws://localhost:7880')}&token=${await rendererToken(E2E.sessionId)}`);
    await expect(egress.locator('[data-layer="logo"]')).toContainText('CUE LIVE', { timeout: 60_000 });

    // Host: lower third for 5 s, on the program and the stream at once, then gone by itself.
    await host.getByRole('tab', { name: 'Show' }).click();
    const panel = host.getByRole('complementary').filter({ has: host.getByRole('heading', { name: 'Show' }) }).filter({ visible: true }).last();
    await panel.getByLabel('Name').fill('Ada Lovelace');
    await panel.getByLabel('Second line').fill('Guest');
    await panel.getByRole('radio', { name: '5s', exact: true }).click();
    await panel.getByRole('button', { name: 'Show', exact: true }).click();
    await expect(program.locator('[data-layer^="show-lt-"]')).toContainText('Ada Lovelace', { timeout: 10_000 });
    await expect(egress.locator('[data-layer^="show-lt-"]')).toContainText('Ada Lovelace', { timeout: 10_000 });
    expect(showOf('lowerThird.title')).toBe('"Ada Lovelace"');
    await expect(egress.locator('[data-layer^="show-lt-"]')).toHaveCount(0, { timeout: 12_000 });
    await expect(program.locator('[data-layer^="show-lt-"]')).toHaveCount(0);
    // No "Send to air" prompt, and the saved scene is untouched.
    await expect(host.getByRole('button', { name: 'Send to air' })).toHaveCount(0);
    expect(JSON.stringify(layersOf(setupId, 'show1'))).toBe(savedBefore);

    // Producer on a phone: the Show tab is there and big enough to tap.
    const pctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, storageState: SIGNED_OUT });
    const producer = await pctx.newPage();
    await joinAs(producer, producerLink(), 'Show Producer');
    await streamView(producer);
    await producer.getByRole('tab', { name: 'Show' }).click();
    const ppanel = producer.getByRole('complementary').filter({ has: producer.getByRole('heading', { name: 'Show' }) });
    const fire = ppanel.getByRole('button', { name: 'Fire' });
    await ppanel.getByLabel('Moment text').fill('BOSS DOWN');
    const box = await fire.boundingBox();
    expect(box && box.height >= 52).toBe(true);
    await fire.tap();
    await expect(egress.locator('[data-layer^="show-moment-"]')).toContainText(/BOSS DOWN/i, { timeout: 10_000 });
    await expect(program.locator('[data-layer^="show-moment-"]')).toContainText(/BOSS DOWN/i);
    await expect(egress.locator('[data-layer^="show-moment-"]')).toHaveCount(0, { timeout: 10_000 });

    // Countdown: 2 minutes, start, pause, reset.
    await ppanel.getByLabel('Minutes').fill('2');
    await ppanel.getByRole('button', { name: 'Start' }).tap();
    await expect(egress.locator('[data-layer="show-countdown"]')).toContainText(/0[12]:\d\d/, { timeout: 10_000 });
    expect(showOf('countdown.phase')).toBe('"running"');
    await ppanel.getByRole('button', { name: 'Pause' }).tap();
    await expect.poll(() => showOf('countdown.phase')).toBe('"paused"');
    const frozen = await egress.locator('[data-layer="show-countdown"]').innerText();
    await egress.waitForTimeout(2_000);
    expect(await egress.locator('[data-layer="show-countdown"]').innerText()).toBe(frozen);
    await ppanel.getByRole('button', { name: 'Reset' }).tap();
    await expect(egress.locator('[data-layer="show-countdown"]')).toHaveCount(0, { timeout: 10_000 });

    // Goal and ticker from the phone.
    await ppanel.getByRole('switch', { name: 'Goal on air' }).tap();
    await ppanel.getByRole('button', { name: 'Goal plus one' }).tap();
    await expect(egress.locator('[data-layer="show-goal"]')).toContainText('1 / 100', { timeout: 10_000 });
    await ppanel.getByLabel('Ticker text').fill('Next up: Q&A');
    await ppanel.getByRole('switch', { name: 'Ticker on air' }).tap();
    await expect(egress.locator('[data-layer="show-ticker"]')).toContainText('Next up: Q&A', { timeout: 10_000 });

    // Clean feed with the host's G key: overlays leave the stream, people stay.
    await host.locator('body').click({ position: { x: 5, y: 5 } });
    await host.keyboard.press('g');
    await expect.poll(() => showOf('clean')).toBe('true');
    await expect(egress.locator('[data-layer="logo"]')).not.toBeVisible({ timeout: 10_000 });
    await expect(egress.locator('[data-layer="show-goal"]')).toHaveCount(0);
    await expect(egress.locator('[data-layer="grid"]')).toBeVisible();
    await expect(ppanel.getByRole('switch', { name: 'Clean feed' })).toHaveAttribute('aria-checked', 'true');
    await host.keyboard.press('g');
    await expect(egress.locator('[data-layer="logo"]')).toBeVisible({ timeout: 10_000 });
    expect(JSON.stringify(layersOf(setupId, 'show1'))).toBe(savedBefore);
    await egress.screenshot({ path: test.info().outputPath('egress-show.png') });
    await producer.screenshot({ path: test.info().outputPath('producer-phone-show.png') });

    // A guest has no Show tab, and the server refuses a guest's action.
    const gctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 900 }, storageState: SIGNED_OUT });
    const guest = await gctx.newPage();
    await guestJoins(guest, 'Show Guest');
    await expect(guest.getByRole('tab', { name: 'Show' })).toHaveCount(0);
    const r = await guest.request.post(`${API}/api/sessions/${E2E.sessionId}/show`, { headers: await bearer(guest), data: { type: 'clean', on: true } });
    expect(r.status()).toBe(403);
    expect(showOf('clean')).toBe('false');

    await gctx.close();
    await pctx.close();
    await rctx.close();
  } finally {
    resetSession();
    dropSetups(since);
  }
});
