import path from 'node:path';
import { test, expect, type Locator, type Page } from './support/test';
import { E2E, hostEntersStudio, mongo, newPerson, producerJoins, resetSession, signIn, SIGNED_OUT, LIVEKIT_WS } from './support/helpers';
import { dropSetups, rendererToken } from './support/scenes';

/**
 * Show packs phase 2 (docs/THEME_PACKS.md sections 4 and 7):
 * - Setups: a Neon Vice setup made through the real gallery; its Look tab; a
 *   pack update offered when the setup's scenes are on an older version,
 *   reviewed, applied, and a layer the creator moved kept as it was.
 * - Studio: host and producer, each in their own context, plus the stream
 *   page (/egress, what LiveKit egress records) in a third. The producer
 *   switches the palette (applies at once, no stinger, the stream recolours);
 *   then, on air, the host switches the pack: one inline confirm, the new
 *   pack's stinger plays on the stream page and the stream shows the new pack.
 *
 * Cue ships one built-in pack today (more are being added beside this work),
 * so the "before" pack for the switch is the same setup with its scenes and kit
 * renamed to a retired pack id: the switch then restyles every scene into Neon
 * Vice exactly as a switch between two shipped packs would.
 * Screenshots go to docs/theme-packs/2b-*.jpg.
 */

const SHOTS = path.join(__dirname, '../docs/theme-packs');
const shot = (page: Page | Locator, name: string) => page.screenshot({ path: path.join(SHOTS, `2b-${name}.jpg`), type: 'jpeg', quality: 80 });

function producerLink(): string {
  let token = mongo(`print(db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}).producerToken || "")`);
  if (!token) {
    token = `e2eprod${Date.now().toString(36)}`;
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{producerToken:"${token}"}})`);
  }
  return `/join/${token}`;
}

/** The stream page's look: the pack of the scene on screen, the background colour, and whether a stinger is drawn. */
const egressLook = (page: Page) => page.evaluate(() => {
  const cur = document.querySelector('[data-look]');
  const root = cur?.parentElement;
  return { pack: cur?.getAttribute('data-look') ?? null, bg: root ? getComputedStyle(root).backgroundColor : '', stinger: Boolean(document.querySelector('[data-stinger]')) };
});

/** Samples the stream page on every animation frame for `ms`: pack on screen and stinger presence. */
const sampleLook = (page: Page, ms: number) => page.evaluate(async (ms) => {
  const out: Array<{ t: number; pack: string | null; stinger: boolean }> = [];
  const start = performance.now();
  while (performance.now() - start < ms) {
    out.push({ t: performance.now() - start, pack: document.querySelector('[data-look]')?.getAttribute('data-look') ?? null, stinger: Boolean(document.querySelector('[data-stinger]')) });
    await new Promise((r) => requestAnimationFrame(r));
  }
  return out;
}, ms);

const showPanel = async (page: Page): Promise<Locator> => {
  await page.getByRole('tab', { name: 'Show' }).click();
  const panel = page.getByRole('complementary').filter({ has: page.getByRole('heading', { name: 'Show' }) }).filter({ visible: true }).last();
  const card = panel.getByRole('region', { name: 'Look' });
  await card.scrollIntoViewIfNeeded({ timeout: 60_000 });
  return card;
};

test.beforeEach(() => resetSession());
test.afterAll(() => resetSession());

test('Look tab, pack update, palette from the producer and a pack switch on air with its stinger', async ({ page: host, browser }) => {
  test.setTimeout(480_000);
  const since = Date.now();
  try {
    // 1. A setup from the Neon Vice pack through the real gallery.
    await signIn(host);
    await host.goto('/dashboard/setups');
    await host.getByRole('button', { name: 'New setup' }).first().click();
    await host.getByRole('region', { name: 'Show packs' }).getByRole('button', { name: /Neon Vice/ }).click();
    await host.getByRole('button', { name: 'Use Neon Vice' }).click();
    await host.waitForURL(/\/dashboard\/setups\/[0-9a-f]{24}\/scenes/, { timeout: 120_000 });
    const setupId = /setups\/([0-9a-f]{24})/.exec(host.url())![1];
    const scene = (slot: string) => mongo(`print(db.setups.findOne({_id:ObjectId("${setupId}")}).scenes.find(s=>s.pack&&s.pack.slot==="${slot}").id)`);

    // 2. The Look tab.
    await host.goto(`/dashboard/setups?setup=${setupId}&mode=look`);
    await expect(host.getByText('Show pack', { exact: true })).toBeVisible({ timeout: 60_000 });
    await expect(host.getByRole('radio', { name: /Dusk/ })).toHaveAttribute('aria-checked', 'true');
    await shot(host, '01-look-tab');

    // 3. A pack update: the setup is on an older version and the creator moved the Sign on Starting soon.
    mongo(`const s=db.setups.findOne({_id:ObjectId("${setupId}")}); s.scenes.forEach(x=>{ if(x.pack){ x.pack.version="0.0.1"; } if(x.pack&&x.pack.slot==="startingSoon"){ x.layers.forEach(l=>{ if(l.pack&&l.pack.key==="Sign"){ l.x=l.x+6; l.pack.edited=true; } }); } }); db.setups.updateOne({_id:s._id},{$set:{scenes:s.scenes}})`);
    await host.reload();
    const updateRow = host.getByRole('status').filter({ hasText: 'Update available' });
    await expect(updateRow).toBeVisible({ timeout: 60_000 });
    await expect(host.getByText('Changed by you')).toBeVisible();
    await shot(host, '02-update-available');
    await updateRow.getByRole('button', { name: 'Review update' }).click();
    const dialog = host.getByRole('dialog', { name: 'Pack update' });
    await expect(dialog.getByRole('list', { name: 'What changes' })).toContainText('Restyles 5 scenes');
    await shot(dialog, '03-update-review');
    await dialog.getByRole('button', { name: /^Update to / }).click();
    await expect(dialog).toBeHidden({ timeout: 30_000 });
    await expect(updateRow).toBeHidden();
    const after = JSON.parse(mongo(`const s=db.setups.findOne({_id:ObjectId("${setupId}")}); print(JSON.stringify({v:s.scenes.filter(x=>x.pack).map(x=>x.pack.version), sign:s.scenes.find(x=>x.pack.slot==="startingSoon").layers.filter(l=>l.pack&&l.pack.key==="Sign").map(l=>({x:l.x,edited:l.pack.edited}))}))`)) as { v: string[]; sign: Array<{ x: number; edited?: boolean }> };
    expect(after.v.every((v) => v !== '0.0.1')).toBe(true);
    expect(after.sign).toHaveLength(1);
    expect(after.sign[0].edited).toBe(true);

    // 4. Studio: the setup's Starting soon scene live; producer and stream page join.
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{live:{setupId:ObjectId("${setupId}"),sceneId:"${scene('startingSoon')}",at:Date.now()}}})`);
    await hostEntersStudio(host);
    const p = await newPerson(browser);
    await producerJoins(p.page, producerLink());
    const rctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 720 }, storageState: SIGNED_OUT });
    const egress = await rctx.newPage();
    await egress.goto(`/egress?url=${encodeURIComponent(LIVEKIT_WS)}&token=${await rendererToken(E2E.sessionId)}`);
    await expect.poll(async () => (await egressLook(egress)).pack, { timeout: 90_000 }).toBe('neon-vice');
    const dusk = (await egressLook(egress)).bg;
    await shot(egress, '04-stream-dusk');

    // 5. Producer: palette at once, no confirm and no stinger; the stream recolours.
    const pCard = await showPanel(p.page);
    await expect(pCard.getByRole('radio', { name: /Dusk/ })).toHaveAttribute('aria-checked', 'true', { timeout: 60_000 });
    const palSampling = sampleLook(egress, 4000);
    await pCard.getByRole('radio', { name: /Ultraviolet/ }).click();
    await expect(pCard.getByRole('radio', { name: /Ultraviolet/ })).toHaveAttribute('aria-checked', 'true', { timeout: 30_000 });
    expect((await palSampling).some((s) => s.stinger), 'a palette change plays no stinger').toBe(false);
    await expect.poll(async () => (await egressLook(egress)).bg, { timeout: 30_000 }).not.toBe(dusk);
    expect((await egressLook(egress)).bg).toBe('rgb(11, 8, 32)');
    await shot(pCard, '05-producer-look-card');
    await shot(egress, '06-stream-ultraviolet');

    // 6. The setup now on a retired pack (see the header).
    mongo(`const s=db.setups.findOne({_id:ObjectId("${setupId}")}); s.scenes.forEach(x=>{ if(x.pack){ x.pack.id="e2e-retired"; x.transition={type:"fade",ms:300,src:"",cutAt:500}; } }); db.setups.updateOne({_id:s._id},{$set:{scenes:s.scenes}}); db.brands.updateOne({_id:s.brandId},{$set:{pack:"e2e-retired",colors:{accent:"#3DDC84",primary:"#FFFFFF",background:"#0E2A1E",surface:"#1C3D2E",text:"#FFFFFF"}}})`);
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$unset:{"live.pinned":1},$set:{"live.at":Date.now()}})`);
    // The host rejoining re-sends the stage state, so the room (and the stream page) picks the changed setup up.
    await host.reload();
    await host.getByRole('button', { name: /Enter studio/i }).click({ timeout: 120_000 }).catch(() => undefined);
    await expect(host.getByRole('tab', { name: 'People' })).toBeVisible({ timeout: 120_000 });
    const hCard = await showPanel(host);
    await expect.poll(async () => (await egressLook(egress)).pack, { timeout: 60_000 }).toBe('e2e-retired');
    await shot(egress, '07-stream-before-switch');

    // 7. On air: the finished-show recording composing the scene counts as on air (backend stageState sessionOnAir).
    // Set only now: a fake stream run would be closed by the usage sweep (LiveKit does not know it), and the host's
    // client resumes a take it finds running when it joins, so the flags go on after the host is in.
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{recordingActive:true,recordProgram:true}})`);
    // Host switches the pack on air: asked once, then the stinger covers the swap on the stream.
    await hCard.getByRole('button', { name: /Neon Vice/ }).click();
    const ask = hCard.getByRole('alertdialog', { name: /Switch to Neon Vice on air/ });
    await expect(ask).toBeVisible({ timeout: 30_000 });
    await shot(hCard, '08-confirm-on-air');
    expect((await egressLook(egress)).pack, 'nothing changes before the confirm').toBe('e2e-retired');
    const sampling = sampleLook(egress, 5000);
    const midShots = (async () => {
      await egress.waitForSelector('[data-stinger]', { timeout: 15_000 });
      await egress.waitForTimeout(350);
      await shot(egress, '09-stream-stinger');
    })();
    await ask.getByRole('button', { name: 'Switch now' }).click();
    const frames = await sampling;
    await midShots;
    const firstStinger = frames.findIndex((f) => f.stinger);
    expect(firstStinger, 'the stinger plays on the stream page').toBeGreaterThanOrEqual(0);
    const firstNew = frames.findIndex((f) => f.pack === 'neon-vice');
    expect(firstNew, 'the stream shows the new pack').toBeGreaterThan(firstStinger);
    expect(frames[firstNew].stinger, 'the swap happens under the stinger').toBe(true);
    await expect.poll(async () => egressLook(egress), { timeout: 30_000 }).toMatchObject({ pack: 'neon-vice', stinger: false });
    await shot(egress, '10-stream-after-switch');
    const saved = JSON.parse(mongo(`const s=db.setups.findOne({_id:ObjectId("${setupId}")}); print(JSON.stringify({packs:[...new Set(s.scenes.map(x=>x.pack&&x.pack.id))], art:s.scenes[0].transition.art, kit:db.brands.findOne({_id:s.brandId}).pack}))`)) as { packs: string[]; art: string; kit: string };
    expect(saved).toEqual({ packs: ['neon-vice'], art: 'neonVice.slash', kit: 'neon-vice' });
    // The producer's card follows through the shared stage state.
    await expect(pCard.getByText('Neon Vice', { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(pCard.getByRole('radio', { name: /Dusk/ })).toBeVisible();
  } finally {
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{recordingActive:false},$unset:{recordProgram:1}})`);
    mongo(`const u=db.users.findOne({email:"${E2E.email}"}); db.brands.deleteMany({userId:u._id,createdAt:{$gt:new Date(${since})}})`);
    dropSetups(since);
  }
});
