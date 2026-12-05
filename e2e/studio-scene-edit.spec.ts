import path from 'node:path';
import { test, expect, devices, type Locator, type Page } from './support/test';
import type { Browser, BrowserContext } from 'playwright-core';
import { E2E, bringOn, guestLeavesGreenRoom, hostEntersStudio, LIVEKIT_WS, mongo, newPerson, producerJoins, resetSession, signIn, SIGNED_OUT } from './support/helpers';
import { dropSetups, rendererToken } from './support/scenes';

/**
 * Fixes from the studio roles audit (docs/audits/STUDIO_ROLES_AUDIT_2026-12-04.md):
 * - #7: a producer edits the on-air scene inside the studio (no new tab). The
 *   editor says "On air: changes wait for Send to air"; the stream keeps the
 *   earlier version until Send to air from the editor's own banner.
 * - #5: Neon Vice's Live scene with no screen shared draws the people in the
 *   game frame on /egress (what LiveKit egress records), and Go live warns.
 * - #13, #14 and the 390 px green room: a phone guest joins with Join on
 *   screen, the backstage card is not under the panel tabs, the producer line
 *   sits outside the stage, and Be right back on air shows "Viewers see: Be
 *   right back" to the guest on stage.
 * Screenshots: docs/audits/studio-roles/fixes/.
 */

const SHOTS = path.join(__dirname, '../docs/audits/studio-roles/fixes');
const shot = (page: Page | Locator, name: string) => page.screenshot({ path: path.join(SHOTS, `${name}.jpg`), type: 'jpeg', quality: 80 });
const PHONE = devices['Pixel 7'];

function producerLink(): string {
  let token = mongo(`print(db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}).producerToken || "")`);
  if (!token) {
    token = `e2eprod${Date.now().toString(36)}`;
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{producerToken:"${token}"}})`);
  }
  return `/join/${token}`;
}

/** A Neon Vice setup through the real gallery; returns its id and the id of a slot's scene. */
async function neonVice(host: Page): Promise<{ setupId: string; scene: (slot: string) => string }> {
  await signIn(host);
  await host.goto('/dashboard/setups');
  await host.getByRole('button', { name: 'New setup' }).first().click();
  await host.getByRole('region', { name: 'Show packs' }).getByRole('button', { name: /Neon Vice/ }).click();
  await host.getByRole('button', { name: 'Use Neon Vice' }).click();
  await host.waitForURL(/\/dashboard\/setups\/[0-9a-f]{24}\/scenes/, { timeout: 120_000 });
  const setupId = /setups\/([0-9a-f]{24})/.exec(host.url())![1];
  return { setupId, scene: (slot) => mongo(`print(db.setups.findOne({_id:ObjectId("${setupId}")}).scenes.find(s=>s.pack&&s.pack.slot==="${slot}").id)`) };
}

const layerId = (setupId: string, sceneId: string, type: string) => mongo(`print(db.setups.findOne({_id:ObjectId("${setupId}")}).scenes.find(s=>s.id==="${sceneId}").layers.find(l=>l.type==="${type}").id)`);
const pinnedHas = (mark: string) => mongo(`const s=db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}); print(Boolean(s.live&&s.live.pinned&&JSON.stringify(s.live.pinned.scene).includes("${mark}")))`);

async function openEgress(browser: Browser): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 720 }, storageState: SIGNED_OUT });
  const page = await ctx.newPage();
  await page.goto(`/egress?url=${encodeURIComponent(LIVEKIT_WS)}&token=${await rendererToken(E2E.sessionId)}`);
  return { ctx, page };
}

test.beforeEach(() => resetSession());
test.afterAll(() => resetSession());

test('Live with nothing shared shows the people; a producer edits the on-air scene in the studio and sends it to air', async ({ page: host, browser }) => {
  test.setTimeout(480_000);
  const since = Date.now();
  const MARK = `In-studio edit ${since}`;
  try {
    const { setupId, scene } = await neonVice(host);
    const live = scene('live');
    const game = layerId(setupId, live, 'display');
    const hostCam = layerId(setupId, live, 'person');
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{live:{setupId:ObjectId("${setupId}"),sceneId:"${live}",at:Date.now()}}})`);
    await hostEntersStudio(host);

    // #5: no screen shared, so the game frame holds the people and the small camera box steps aside.
    const egress = await openEgress(browser);
    const frame = egress.page.locator(`[data-layer="${game}"]`);
    await expect(frame.locator('video, [data-testid="stage-avatar"]').first()).toBeVisible({ timeout: 90_000 });
    await expect(egress.page.locator(`[data-layer="${hostCam}"]`)).toHaveCount(0);
    await shot(egress.page, 'e01-live-no-share-people');

    // Go live warns (never blocks) that Live expects a screen share.
    await host.getByRole('button', { name: 'Go live' }).first().click();
    const warn = host.getByText(/Live expects a screen share/);
    await expect(warn).toBeVisible({ timeout: 30_000 });
    await shot(host.getByRole('region', { name: 'Before you go live' }), 'h01-go-live-screen-warning');
    await host.keyboard.press('Escape');

    // #12: the Scenes tab says where a share goes.
    await host.getByRole('tab', { name: 'Scenes' }).click();
    await expect(host.getByRole('region', { name: 'Scenes' }).getByText(/Live shows a screen\. Share from here or the Share button below/)).toBeVisible({ timeout: 30_000 });
    await shot(host.getByRole('region', { name: 'Scenes' }), 'h02-scenes-share-note');

    // On air: the finished-show recording composing the scene (set once the host is in, as show-pack-look does).
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{recordingActive:true,recordProgram:true}})`);

    // #7: the producer opens Edit in the studio; the editor covers the studio and says the scene is on air.
    const p = await newPerson(browser);
    await producerJoins(p.page, producerLink());
    const producer = p.page;
    await producer.getByRole('tab', { name: 'Scenes' }).click({ timeout: 60_000 });
    const pages = producer.context().pages().length;
    await producer.getByRole('region', { name: 'Scenes' }).getByRole('button', { name: 'Edit', exact: true }).click();
    const editor = producer.getByRole('dialog', { name: 'Edit scene Live' });
    await expect(editor).toBeVisible({ timeout: 60_000 });
    expect(producer.context().pages().length, 'no new tab').toBe(pages);
    const banner = editor.getByTestId('studio-edit-banner');
    await expect(banner).toContainText('On air: changes wait for Send to air.', { timeout: 30_000 });
    await expect(banner.getByRole('button', { name: 'Send to air' })).toBeDisabled();
    await shot(producer, 'p01-editor-in-studio-on-air');

    // Add a Text source to Live: saved through the session, held back from viewers.
    await editor.getByRole('button', { name: 'Add source' }).first().click();
    const dialog = producer.getByRole('dialog', { name: 'Add a source' });
    await dialog.getByPlaceholder('Search').fill('Text');
    await dialog.getByRole('button', { name: /^Text/ }).first().click();
    await dialog.getByRole('button', { name: 'Add source' }).click();
    const text = editor.getByRole('textbox', { name: 'Text', exact: true });
    await text.fill(MARK);
    await text.blur();
    await expect.poll(() => mongo(`print(db.setups.countDocuments({_id:ObjectId("${setupId}"),"scenes.layers.props.text":"${MARK}"}))`), { timeout: 30_000 }).toBe('1');
    await expect(banner).toContainText('Viewers still see the earlier Live.', { timeout: 30_000 });
    expect(pinnedHas(MARK)).toBe('false');
    await expect(egress.page.getByText(MARK)).toHaveCount(0);
    await shot(producer, 'p02-editor-edit-held');

    // Send to air from the editor: the stream gets the edit.
    await banner.getByRole('button', { name: 'Send to air' }).click();
    await expect.poll(() => pinnedHas(MARK), { timeout: 30_000 }).toBe('true');
    await expect(egress.page.getByText(MARK).first()).toBeVisible({ timeout: 30_000 });
    await expect(banner).toContainText('Viewers see the latest Live.', { timeout: 30_000 });
    await shot(producer, 'p03-editor-sent-to-air');
    await shot(egress.page, 'e02-stream-after-send');

    // Back to the show: the call kept running underneath.
    await editor.getByRole('button', { name: 'Back to the show', exact: true }).click();
    await expect(editor).toBeHidden();
    await expect(producer.getByRole('tab', { name: 'People' })).toBeVisible();

    // A guest cannot write scenes through the session (same rule as the Look card).
    const g = await newPerson(browser);
    await g.page.goto(E2E.guestLink);
    await g.page.getByLabel('Your name').fill('Scene Guest', { timeout: 120_000 });
    await g.page.getByRole('button', { name: /Join now/i }).click();
    await guestLeavesGreenRoom(g.page);
    const status = await g.page.evaluate(async ({ api, id }) => {
      const token = localStorage.getItem('token');
      const r = await fetch(`${api}/api/sessions/${id}/scenes`, { method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ scenes: [] }) });
      return r.status;
    }, { api: process.env.E2E_API_URL ?? 'https://localhost:8000', id: E2E.sessionId });
    expect(status).toBe(403);
    await g.ctx.close();
    await p.ctx.close();
    await egress.ctx.close();
  } finally {
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{recordingActive:false},$unset:{recordProgram:1}})`);
    mongo(`const u=db.users.findOne({email:"${E2E.email}"}); db.brands.deleteMany({userId:u._id,createdAt:{$gt:new Date(${since})}})`);
    dropSetups(since);
  }
});

test('phone guest: Join on screen at 390 px, nothing covers names, and Be right back on air is named', async ({ page: host, browser }) => {
  test.setTimeout(480_000);
  const since = Date.now();
  try {
    const { setupId, scene } = await neonVice(host);
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{recordProgram:true,live:{setupId:ObjectId("${setupId}"),sceneId:"${scene('live')}",at:Date.now()}}})`);
    await hostEntersStudio(host);
    const p = await newPerson(browser);
    await producerJoins(p.page, producerLink());

    // 390 px phone: the green room keeps Join on screen without scrolling.
    const viewport = { width: 390, height: 844 };
    const gctx = await browser.newContext({ userAgent: PHONE.userAgent, viewport, screen: viewport, deviceScaleFactor: PHONE.deviceScaleFactor, isMobile: true, hasTouch: true, ignoreHTTPSErrors: true, storageState: SIGNED_OUT, permissions: ['camera', 'microphone'] });
    const guest = await gctx.newPage();
    await guest.goto(E2E.guestLink);
    await guest.getByLabel('Your name').fill('Pat Phone', { timeout: 120_000 });
    await guest.getByRole('button', { name: /Join now/i }).click();
    await expect(guest.getByText('Ready when you are')).toBeVisible({ timeout: 120_000 });
    const join = guest.getByRole('button', { name: /^Join now/ });
    await expect(join).toBeVisible({ timeout: 60_000 });
    const box = await join.boundingBox();
    expect(box && box.y + box.height <= viewport.height, `Join sits at ${box?.y}`).toBe(true);
    await shot(guest, 'm01-green-room-join-on-screen');
    await guestLeavesGreenRoom(guest);

    // Backstage: the panel tabs never cover the card's title.
    const title = guest.getByText('You’re backstage', { exact: true });
    await expect(title).toBeVisible({ timeout: 60_000 });
    const tabs = await guest.getByRole('tablist', { name: 'Studio panels' }).first().boundingBox();
    const head = await title.boundingBox();
    expect(tabs && head && (head.y >= tabs.y + tabs.height || head.y + head.height <= tabs.y), 'tabs over the backstage title').toBe(true);
    await shot(guest, 'm02-backstage-phone');

    // On stage: the producer line is outside the stage, never over a tile's name.
    await bringOn(host, 'Pat Phone');
    await expect(guest.getByText('On stage').or(guest.getByRole('status').filter({ hasText: 'You’re on stage' })).first()).toBeVisible({ timeout: 60_000 });
    const line = guest.getByTestId('producers-line');
    await expect(line).toBeVisible({ timeout: 60_000 });
    const stage = await guest.getByRole('region', { name: 'Stage' }).boundingBox();
    const lineBox = await line.boundingBox();
    expect(stage && lineBox && lineBox.y >= stage.y + stage.height - 1, 'producer line below the stage').toBe(true);
    await shot(guest, 'm03-on-stage-producer-line');

    // A take that makes the finished show puts the scenes on air; Be right back is then named to the guest.
    await host.getByRole('button', { name: /^Record$/ }).click();
    await expect(host.getByText(/Recording (· )?\d+:\d\d/)).toBeVisible({ timeout: 60_000 });
    const viewersSee = guest.getByTestId('guest-viewers-see');
    await expect(viewersSee).toHaveCount(0);
    await host.keyboard.press('3');
    await expect(viewersSee).toContainText('Viewers see: Be right back', { timeout: 60_000 });
    await shot(guest, 'm04-guest-brb-banner');
    await host.keyboard.press('2');
    await expect(viewersSee).toHaveCount(0, { timeout: 60_000 });
    await host.getByRole('button', { name: /^Stop/ }).first().click();
    await gctx.close();
    await p.ctx.close();
  } finally {
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{recordingActive:false},$unset:{recordProgram:1}})`);
    mongo(`const u=db.users.findOne({email:"${E2E.email}"}); db.brands.deleteMany({userId:u._id,createdAt:{$gt:new Date(${since})}})`);
    dropSetups(since);
  }
});
