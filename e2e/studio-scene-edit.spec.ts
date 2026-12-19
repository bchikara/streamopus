import path from 'node:path';
import { test, expect, devices, type Locator, type Page } from './support/test';
import type { Browser, BrowserContext } from 'playwright-core';
import { E2E, bringOn, guestLeavesGreenRoom, hostEntersStudio, LIVEKIT_WS, mongo, newPerson, producerJoins, resetSession, signIn, SIGNED_OUT } from './support/helpers';
import { dropSetups, props, rendererToken } from './support/scenes';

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

const MOVED_X = '9.5';
type Scene = { id: string; layers: Array<{ id: string; props: Record<string, unknown> } & Record<string, unknown>> };
const layerIdByName = (setupId: string, sceneId: string, name: string) => mongo(`print(db.setups.findOne({_id:ObjectId("${setupId}")}).scenes.find(s=>s.id==="${sceneId}").layers.find(l=>l.name==="${name}").id)`);
const savedX = (setupId: string, sceneId: string, layer: string) => mongo(`print(db.setups.findOne({_id:ObjectId("${setupId}")}).scenes.find(s=>s.id==="${sceneId}").layers.find(l=>l.id==="${layer}").x)`);
const overlayX = (sceneId: string, layer: string) => mongo(`const s=db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}); const p=s.sceneOverlay&&s.sceneOverlay.patch.scenes["${sceneId}"]; const l=p&&p.layers&&p.layers["${layer}"]; print(l&&l.x!==undefined?l.x:"none")`);
const pinnedX = (layer: string) => mongo(`const s=db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}); const l=s.live&&s.live.pinned&&s.live.pinned.scene.layers.find(x=>x.id==="${layer}"); print(l?l.x:"none")`);

/** GET or PUT /api/sessions/:id/scenes as the person signed in on `page`. */
async function sceneCall(page: Page, method: 'GET' | 'PUT', scenes?: Scene[]): Promise<{ status: number; body: { message?: string; setup?: { scenes: Scene[] } } }> {
  return page.evaluate(async ({ api, id, method, scenes }) => {
    const token = localStorage.getItem('token');
    const r = await fetch(`${api}/api/sessions/${id}/scenes`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, ...(scenes ? { body: JSON.stringify({ scenes }) } : {}) });
    return { status: r.status, body: await r.json() };
  }, { api: process.env.E2E_API_URL ?? 'https://localhost:8000', id: E2E.sessionId, method, scenes });
}

const layerId = (setupId: string, sceneId: string, type: string) => mongo(`print(db.setups.findOne({_id:ObjectId("${setupId}")}).scenes.find(s=>s.id==="${sceneId}").layers.find(l=>l.type==="${type}").id)`);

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

    // A producer from another account arranges what is there: move the Live bar. Saved through the session, held back from viewers.
    await expect(banner).toContainText('Move, resize, hide, reword only');
    const bar = layerIdByName(setupId, live, 'Live bar');
    // A limited producer's Properties shows the name, not a rename field (studio leftovers #2).
    await editor.getByRole('region', { name: 'Sources' }).getByRole('button', { name: 'Live bar', exact: true }).first().click();
    await expect(producer.getByTestId('limited-inspector')).toContainText('Live bar');
    const xField = props(producer).getByRole('spinbutton', { name: 'X %' }).or(props(producer).getByRole('textbox', { name: 'X %' })).first();
    await xField.fill(MOVED_X);
    await xField.blur();
    // Kept for this session only (studio leftovers #3): the host's saved setup is not touched.
    await expect.poll(() => overlayX(live, bar), { timeout: 30_000 }).toBe(MOVED_X);
    expect(savedX(setupId, live, bar)).not.toBe(MOVED_X);
    await expect(banner).toContainText('Viewers still see the earlier Live.', { timeout: 30_000 });
    expect(pinnedX(bar)).not.toBe(MOVED_X);
    await shot(producer, 'p02-editor-edit-held');

    // Send to air from the editor: the stream gets the edit.
    await banner.getByRole('button', { name: 'Send to air' }).click();
    await expect.poll(() => pinnedX(bar), { timeout: 30_000 }).toBe(MOVED_X);
    await expect.poll(() => egress.page.locator(`[data-layer="${bar}"]`).first().evaluate((el) => (el as HTMLElement).style.left), { timeout: 30_000 }).toBe(`${MOVED_X}%`);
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

    // Security review: the owner writes in full; a producer only arranges and rewords, judged on the server.
    const current = async () => (await sceneCall(host, 'GET')).body.setup!.scenes;
    const withLayer = (scenes: Scene[], extra: Record<string, unknown>) => scenes.map((s) => (s.id === live ? { ...s, layers: [...s.layers, extra] } : s));
    const web = { id: 'e2eweb', type: 'web', name: 'Chat', x: 5, y: 60, w: 20, h: 30, props: { url: 'https://example.com/chat' } };
    const cam = { id: 'e2ecam', type: 'camera', name: 'Desk cam', x: 60, y: 60, w: 20, h: 20, props: { device: 'Desk cam', deviceId: 'dev-a' } };
    expect((await sceneCall(producer, 'PUT', withLayer(await current(), web))).status, 'producer adds a web layer').toBe(403);
    expect((await sceneCall(host, 'PUT', withLayer(withLayer(await current(), web), cam))).status, 'owner adds web and camera layers').toBe(200);
    const editLayer = (scenes: Scene[], id: string, patch: Record<string, unknown>) => scenes.map((s) => ({ ...s, layers: s.layers.map((l) => (l.id === id ? { ...l, ...patch } : l)) }));
    const camNow = (await current()).find((s) => s.id === live)!.layers.find((l) => l.id === 'e2ecam')!;
    const refused = await sceneCall(producer, 'PUT', editLayer(await current(), 'e2ecam', { props: { ...camNow.props, deviceId: 'dev-b' } }));
    expect(refused.status, 'producer changes the camera source').toBe(403);
    expect(refused.body.message).toMatch(/move, resize, show or hide and reword/);
    expect((await sceneCall(producer, 'PUT', editLayer(await current(), 'e2ecam', { x: 40, w: 30 }))).status, 'producer moves and resizes').toBe(200);
    // After the session ends nobody writes scenes from the studio.
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{status:"ended"}})`);
    expect((await sceneCall(producer, 'PUT', editLayer(await current(), 'e2ecam', { x: 41 }))).status, 'producer after the end').toBe(403);
    expect((await sceneCall(host, 'PUT', await current())).status, 'owner after the end').toBe(403);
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
    // The recording notice holds the guest's top slot until closed (components/studio/notice/RecordingNotice.tsx).
    await guest.getByRole('button', { name: 'Close the recording notice' }).click({ timeout: 30_000 });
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
