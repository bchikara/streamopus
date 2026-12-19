import path from 'node:path';
import { test, expect, type Locator, type Page } from './support/test';
import { E2E, hostEntersStudio, mongo, newPerson, producerJoins, resetSession, signIn, SIGNED_OUT, LIVEKIT_WS } from './support/helpers';
import { dropSetups, rendererToken } from './support/scenes';
import { API } from './support/editor';

const bearer = async (page: Page): Promise<Record<string, string>> => {
  const t = await page.evaluate(() => localStorage.getItem('token'));
  return t ? { Authorization: `Bearer ${t}` } : {};
};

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
 * The switch goes between two shipped packs: Neon Vice to Signal.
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
  test.setTimeout(600_000);
  const since = Date.now();
  let builtSlug = '';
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
    // A builder pack in the host's workspace (made from this setup), for the producer's switch in step 8.
    const made = await host.request.post(`${API}/api/packs/build`, { headers: await bearer(host), data: {
      setupId, name: 'Night Run', stinger: { art: 'neonVice.slash' }, style: 'neon',
      presets: { moments: ['Run it back'], lowerThirds: [{ title: 'Night Run', subtitle: 'Live now' }], ticker: ['Thanks for riding along'] },
    } });
    expect(made.status(), await made.text()).toBe(201);
    builtSlug = ((await made.json()) as { version: { manifest: { id: string } } }).version.manifest.id;
    // The webinar records host-only: the producer's Record is off before it is pressed.
    mongo(`db.webinars.deleteMany({sessionId:ObjectId("${E2E.sessionId}")}); const u=db.users.findOne({email:"${E2E.email}"}); db.webinars.insertOne({userId:u._id,sessionId:ObjectId("${E2E.sessionId}"),publicId:"e2elook${Date.now().toString(36)}",recordingPolicy:{hostOnly:true,guestLocal:true,watermark:false},createdAt:new Date(),updatedAt:new Date()})`);
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{live:{setupId:ObjectId("${setupId}"),sceneId:"${scene('startingSoon')}",at:Date.now()}}})`);
    await hostEntersStudio(host);
    const p = await newPerson(browser);
    await producerJoins(p.page, producerLink());
    const locked = p.page.locator('[data-record-locked]');
    await expect(locked).toBeVisible({ timeout: 60_000 });
    await locked.hover();
    await expect(p.page.getByRole('tooltip')).toContainText('Only the host can record this show');
    await shot(p.page, '11-producer-record-host-only');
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

    // 6. The host's Look card, still on Neon Vice.
    const hCard = await showPanel(host);
    await expect(hCard.getByRole('button', { name: /Signal/ })).toBeVisible({ timeout: 60_000 });
    await shot(egress, '07-stream-before-switch');

    // 7. On air: the finished-show recording composing the scene counts as on air (backend stageState sessionOnAir).
    // Set only now: a fake stream run would be closed by the usage sweep (LiveKit does not know it), and the host's
    // client resumes a take it finds running when it joins, so the flags go on after the host is in.
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{recordingActive:true,recordProgram:true}})`);
    // Host switches the pack on air: asked once, then the stinger covers the swap on the stream.
    await hCard.getByRole('button', { name: /Signal/ }).click();
    const ask = hCard.getByRole('alertdialog', { name: /Switch to Signal on air/ });
    await expect(ask).toBeVisible({ timeout: 30_000 });
    await shot(hCard, '08-confirm-on-air');
    expect((await egressLook(egress)).pack, 'nothing changes before the confirm').toBe('neon-vice');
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
    const firstNew = frames.findIndex((f) => f.pack === 'signal');
    expect(firstNew, 'the stream shows the new pack').toBeGreaterThan(firstStinger);
    expect(frames[firstNew].stinger, 'the swap happens under the stinger').toBe(true);
    await expect.poll(async () => egressLook(egress), { timeout: 30_000 }).toMatchObject({ pack: 'signal', stinger: false });
    await shot(egress, '10-stream-after-switch');
    // Signal's own words on the stream: Neon Vice's untouched defaults never carry over (only typed words do).
    const onStream = await egress.locator('[data-look="signal"]').innerText();
    expect(onStream).toMatch(/live in a moment/i);
    expect(onStream).not.toMatch(/the city wakes up/i);
    expect(onStream).not.toMatch(/the night is young/i);
    const words = JSON.parse(mongo(`const s=db.setups.findOne({_id:ObjectId("${setupId}")}); print(JSON.stringify(s.scenes.filter(x=>x.pack).flatMap(x=>x.layers.map(l=>[l.props.text,l.props.subtitle,l.props.title]).flat()).filter(Boolean)))`)) as string[];
    expect(words.some((w) => /city wakes up|night is young|riding along/i.test(w)), words.join(' | ')).toBe(false);
    const saved = JSON.parse(mongo(`const s=db.setups.findOne({_id:ObjectId("${setupId}")}); print(JSON.stringify({packs:[...new Set(s.scenes.map(x=>x.pack&&x.pack.id))], art:s.scenes[0].transition.art, kit:db.brands.findOne({_id:s.brandId}).pack}))`)) as { packs: string[]; art: string; kit: string };
    expect(saved).toEqual({ packs: ['signal'], art: 'signal.sweep', kit: 'signal' });
    // The producer's card follows through the shared stage state.
    await expect(pCard.getByText('Signal', { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(pCard.getByRole('radio', { name: /Night desk/ })).toBeVisible();

    // 8. The producer, from another account, switches on air to the host's builder pack: it is listed under Yours
    // (the session's setup workspace, not the producer's), asks once, plays its stinger and swaps under it.
    const yours = pCard.getByRole('group', { name: 'Your packs' });
    await expect(yours.getByRole('button', { name: /Night Run/ })).toBeVisible({ timeout: 60_000 });
    await shot(pCard, '12-producer-yours');
    await yours.getByRole('button', { name: /Night Run/ }).click();
    const pAsk = pCard.getByRole('alertdialog', { name: /Switch to Night Run on air/ });
    await expect(pAsk).toBeVisible({ timeout: 30_000 });
    expect((await egressLook(egress)).pack, 'nothing changes before the confirm').toBe('signal');
    const builtFrames = sampleLook(egress, 5000);
    await pAsk.getByRole('button', { name: 'Switch now' }).click();
    const bf = await builtFrames;
    const bStinger = bf.findIndex((f) => f.stinger);
    const bNew = bf.findIndex((f) => f.pack === builtSlug);
    expect(bStinger, 'the builder pack\'s stinger plays on the stream page').toBeGreaterThanOrEqual(0);
    expect(bNew, 'the stream shows the builder pack').toBeGreaterThan(bStinger);
    expect(bf[bNew].stinger, 'the swap happens under the stinger').toBe(true);
    await expect.poll(async () => egressLook(egress), { timeout: 30_000 }).toMatchObject({ pack: builtSlug, stinger: false });
    await shot(egress, '13-stream-builder-pack');
    const kit = JSON.parse(mongo(`const s=db.setups.findOne({_id:ObjectId("${setupId}")}); print(JSON.stringify({packs:[...new Set(s.scenes.map(x=>x.pack&&x.pack.id))], kit:db.brands.findOne({_id:s.brandId}).pack}))`)) as { packs: string[]; kit: string };
    expect(kit).toEqual({ packs: [builtSlug], kit: builtSlug });
    // The builder pack's presets reach the producer's Show panel (the host's workspace, not the producer's own).
    const pPanel = p.page.getByRole('complementary').filter({ has: p.page.getByRole('heading', { name: 'Show' }) }).filter({ visible: true }).last();
    await expect(pPanel.getByText('From Night Run').first()).toBeVisible({ timeout: 30_000 });
    await expect(pPanel.getByRole('button', { name: 'Run it back' })).toBeVisible();
    await pPanel.getByRole('button', { name: 'Run it back' }).scrollIntoViewIfNeeded();
    await shot(pPanel, '14-producer-builder-presets');
  } finally {
    mongo(`db.webinars.deleteMany({sessionId:ObjectId("${E2E.sessionId}")})`);
    if (builtSlug) {
      const r = await host.request.get(`${API}/api/packs`, { headers: await bearer(host) }).catch(() => undefined);
      const id = r ? ((await r.json()) as { packs?: Array<{ id: string; slug: string }> }).packs?.find((x) => x.slug === builtSlug)?.id : undefined;
      if (id) await host.request.delete(`${API}/api/packs/${id}`, { headers: await bearer(host) });
    }
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{recordingActive:false},$unset:{recordProgram:1}})`);
    mongo(`const u=db.users.findOne({email:"${E2E.email}"}); db.brands.deleteMany({userId:u._id,createdAt:{$gt:new Date(${since})}})`);
    dropSetups(since);
  }
});
