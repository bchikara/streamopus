import fs from 'node:fs';
import path from 'node:path';
import { test, expect, type Locator, type Page } from './support/test';
import { E2E, hostEntersStudio, LIVEKIT_WS, mongo, resetSession, SIGNED_OUT, signIn } from './support/helpers';
import { API } from './support/editor';
import { dropSetups, rendererToken } from './support/scenes';
import { storedZip } from './support/hostilePack';

/**
 * Show pack follow-ups (docs/THEME_PACKS.md 8b, 10.4, 11.5):
 * 1. The Show panel's ready-made moments, lower thirds and ticker lines are the on-air pack's own; what
 *    they fire is drawn in the pack's style on the stream page (/egress) and the overlay link; a pack
 *    switch changes the words and the style, and the overlay link plays the new pack's stinger.
 * 2. Imported packs: Export, Remove and the owner's on/off switch on the card, the takedown list with
 *    Clear, "Review update" on the Look tab of a setup made from an older version (server-built), and its Export.
 * 3. A built-in pack with the creator's choices exported from the Look tab as a code-free .cuepack,
 *    imported again ("No code"), and used to make a setup with the same look.
 * Screenshots go to docs/theme-packs/fu-*.jpg.
 */

const SHOTS = path.join(__dirname, '../docs/theme-packs');
const shot = (page: Page | Locator, name: string) => page.screenshot({ path: path.join(SHOTS, `fu-${name}.jpg`), type: 'jpeg', quality: 80 });

const bearer = async (page: Page): Promise<Record<string, string>> => {
  const t = await page.evaluate(() => localStorage.getItem('token'));
  return t ? { Authorization: `Bearer ${t}` } : {};
};

async function newPackSetup(page: Page, pack: string): Promise<string> {
  await page.goto('/dashboard/setups');
  await page.getByRole('button', { name: 'New setup' }).first().click({ timeout: 120_000 });
  await page.getByRole('region', { name: 'Show packs' }).getByRole('button', { name: new RegExp(pack) }).click();
  await page.getByRole('button', { name: `Use ${pack}` }).click();
  await page.waitForURL(/\/dashboard\/setups\/[0-9a-f]{24}\/scenes/, { timeout: 120_000 });
  return /setups\/([0-9a-f]{24})/.exec(page.url())![1];
}

const showPanel = async (page: Page): Promise<Locator> => {
  await page.getByRole('tab', { name: 'Show' }).click();
  return page.getByRole('complementary').filter({ has: page.getByRole('heading', { name: 'Show' }) }).filter({ visible: true }).last();
};

/** Samples a page on every animation frame for `ms`: the pack on screen and whether a stinger is drawn. */
const sampleLook = (page: Page, ms: number) => page.evaluate(async (ms) => {
  const out: Array<{ pack: string | null; stinger: boolean }> = [];
  const start = performance.now();
  while (performance.now() - start < ms) {
    out.push({ pack: document.querySelector('[data-look]')?.getAttribute('data-look') ?? null, stinger: Boolean(document.querySelector('[data-stinger]')) });
    await new Promise((r) => requestAnimationFrame(r));
  }
  return out;
}, ms);

const tinyPack = (version: string, word: string) => storedZip([
  { path: 'pack.json', data: Buffer.from(JSON.stringify({ format: 1, id: 'fu-test', name: 'Follow-up test', version, presets: { moments: ['Fu'] }, slots: { brb: { entry: 'scenes/brb.js' }, offline: { entry: 'scenes/brb.js' } } })) },
  { path: 'scenes/brb.js', data: Buffer.from(`export function mount(ctx) { const h = document.createElement('h1'); h.textContent = ${JSON.stringify(word)}; h.style.cssText = 'color:#fff;font:700 80px sans-serif;margin:30vh 0 0;text-align:center'; document.body.style.background = '#123'; (ctx.root || document.body).appendChild(h); return {}; }`) },
]);

interface PackRow { id: string; slug: string; versions: Array<{ id: string; key: string; version: string; status: string }> }
async function packRows(page: Page): Promise<PackRow[]> {
  const r = await page.request.get(`${API}/api/packs`, { headers: await bearer(page) });
  return ((await r.json()) as { packs?: PackRow[] }).packs ?? [];
}
async function cleanPacks(page: Page, slugs: string[]): Promise<void> {
  const h = await bearer(page);
  for (const p of (await packRows(page)).filter((x) => slugs.includes(x.slug))) {
    await page.request.post(`${API}/api/packs/${p.id}/enable`, { headers: h });
    await page.request.delete(`${API}/api/packs/${p.id}`, { headers: h });
  }
  const t = (await (await page.request.get(`${API}/api/packs/takedowns`, { headers: h })).json()) as { takedowns?: Array<{ id: string; slug: string }> };
  for (const row of (t.takedowns ?? []).filter((x) => slugs.includes(x.slug))) await page.request.delete(`${API}/api/packs/takedowns/${row.id}`, { headers: h });
}
async function importByApi(page: Page, zip: Buffer): Promise<void> {
  const h = await bearer(page);
  const r = await page.request.post(`${API}/api/packs/import`, { headers: h, multipart: { file: { name: 'fu.cuepack', mimeType: 'application/zip', buffer: zip } } });
  expect(r.status(), await r.text()).toBe(201);
  const id = ((await r.json()) as { import: { id: string } }).import.id;
  expect((await page.request.post(`${API}/api/packs/imports/${id}/confirm`, { headers: h })).ok()).toBe(true);
}

test.beforeEach(() => resetSession());
test.afterAll(() => resetSession());

test('Show panel presets and fired graphics follow the pack; the overlay link plays the stinger on a switch', async ({ page: host, browser }) => {
  test.setTimeout(480_000);
  const since = Date.now();
  try {
    await signIn(host);
    const setupId = await newPackSetup(host, 'Neon Vice');
    const liveScene = mongo(`print(db.setups.findOne({_id:ObjectId("${setupId}")}).scenes.find(s=>s.pack&&s.pack.slot==="live").id)`);
    const link = await host.request.post(`${API}/api/setups/${setupId}/overlay`, { headers: await bearer(host) });
    const overlayPath = ((await link.json()) as { overlay: { path: string } }).overlay.path;
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{live:{setupId:ObjectId("${setupId}"),sceneId:"${liveScene}",at:Date.now()}}})`);
    await hostEntersStudio(host);

    const octx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1920, height: 1080 }, storageState: SIGNED_OUT });
    const overlay = await octx.newPage();
    await overlay.goto(overlayPath);
    await expect.poll(() => overlay.locator('[data-look]').first().getAttribute('data-look'), { timeout: 60_000 }).toBe('neon-vice');
    const rctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1920, height: 1080 }, storageState: SIGNED_OUT });
    const egress = await rctx.newPage();
    await egress.goto(`/egress?url=${encodeURIComponent(LIVEKIT_WS)}&token=${await rendererToken(E2E.sessionId)}`);
    await expect.poll(() => egress.locator('[data-look]').first().getAttribute('data-look'), { timeout: 90_000 }).toBe('neon-vice');

    // 1. Neon Vice's own words in the cards.
    const panel = await showPanel(host);
    const moment = panel.getByRole('region', { name: 'Moment' });
    await expect(moment).toContainText('From Neon Vice', { timeout: 60_000 });
    await expect(moment.getByRole('group', { name: 'Ready-made moments' }).getByRole('button', { name: 'Clutch' })).toBeVisible();
    await expect(moment.getByRole('button', { name: 'Big moment' })).toHaveCount(0);
    const lt = panel.getByRole('region', { name: 'Lower third' });
    const ticker = panel.getByRole('region', { name: 'Ticker' });
    await shot(panel, '01-show-panel-neon-vice');

    // 2. One press fires them; the stream page and the overlay draw them in Neon Vice's style.
    await lt.getByRole('button', { name: 'New challenger' }).click();
    await ticker.getByRole('button', { name: /Stay close/ }).click();
    for (const page of [egress, overlay]) {
      await expect(page.locator('[data-layer^="show-lt-"]')).toContainText('New challenger', { timeout: 20_000 });
      await expect(page.locator('[data-pack-ticker="neonVice"]')).toContainText('Stay close', { timeout: 20_000 });
    }
    await egress.waitForTimeout(800);
    await shot(egress, '02-stream-neon-graphics');
    await shot(overlay, '03-overlay-neon-graphics');

    // 3. Switch the pack (off air, so at once): the overlay link plays Signal's stinger and swaps under it.
    const look = panel.getByRole('region', { name: 'Look' });
    await look.scrollIntoViewIfNeeded();
    const sampling = sampleLook(overlay, 5000);
    const mid = (async () => { await overlay.waitForSelector('[data-stinger]', { timeout: 15_000 }); await overlay.waitForTimeout(300); await shot(overlay, '04-overlay-stinger'); })();
    await look.getByRole('button', { name: /Signal/ }).click();
    const frames = await sampling;
    await mid;
    const firstStinger = frames.findIndex((f) => f.stinger);
    const firstNew = frames.findIndex((f) => f.pack === 'signal');
    expect(firstStinger, 'the overlay link plays the stinger').toBeGreaterThanOrEqual(0);
    expect(firstNew, 'the overlay shows the new pack after the stinger starts').toBeGreaterThan(firstStinger);
    expect(frames[firstNew].stinger, 'the swap happens under the stinger').toBe(true);
    await expect.poll(() => overlay.locator('[data-stinger]').count(), { timeout: 15_000 }).toBe(0);
    expect(await overlay.locator('[data-stinger] video').count(), 'no video stinger with sound on the overlay').toBe(0);

    // 4. Signal's words in the cards, Signal's style on air.
    await expect(moment).toContainText('From Signal', { timeout: 30_000 });
    await expect(moment.getByRole('button', { name: 'Clutch' })).toHaveCount(0);
    // A pack switch takes the old pack's fired ticker, lower third and moment off air (services/packLook.ts clearPackShow):
    // the ticker is drawn in Signal's style again, with the scene's own words, not Neon Vice's "Stay close".
    for (const page of [egress, overlay]) {
      const tick = page.locator('[data-pack-ticker="signal"]').first();
      await expect(tick).toBeVisible({ timeout: 20_000 });
      await expect(tick).not.toContainText('Stay close', { timeout: 20_000 });
    }
    await expect(lt.getByRole('button', { name: 'New challenger' })).toHaveCount(0);
    await lt.getByRole('button', { name: 'Your guest' }).click();
    for (const page of [egress, overlay]) await expect(page.locator('[data-layer^="show-lt-"]')).toContainText('Your guest', { timeout: 20_000 });
    await moment.getByRole('button', { name: 'Breaking' }).click();
    await egress.waitForTimeout(700);
    await shot(panel, '05-show-panel-signal');
    await shot(egress, '06-stream-signal-graphics');
    await shot(overlay, '07-overlay-signal-graphics');
    await octx.close();
    await rctx.close();
  } finally {
    mongo(`const u=db.users.findOne({email:"${E2E.email}"}); db.brands.deleteMany({userId:u._id,createdAt:{$gt:new Date(${since})}})`);
    dropSetups(since);
  }
});

test('imported packs: export, update a setup, turn off, remove, clear the takedown', async ({ page }) => {
  test.setTimeout(400_000);
  const since = Date.now();
  try {
    await signIn(page);
    await cleanPacks(page, ['fu-test']);
    await page.goto('/dashboard/setups');
    await page.getByRole('button', { name: 'New setup' }).first().click({ timeout: 120_000 });
    await page.locator('[data-pack-file]').setInputFiles({ name: 'fu.cuepack', mimeType: 'application/zip', buffer: tinyPack('1.0.0', 'Version one') });
    await page.getByRole('button', { name: 'Add to my themes' }).click({ timeout: 60_000 });
    const card = page.locator('li').filter({ has: page.locator('[data-imported-pack="fu-test"]') });
    await expect(card.getByRole('button', { name: 'Export' })).toBeVisible({ timeout: 30_000 });
    await expect(card.getByRole('switch', { name: /on for this workspace/ })).toHaveAttribute('aria-checked', 'true');
    await shot(page, '10-yours-row-actions');

    // Export from the card: the pack's own files and a pack.json, never its key.
    const [dl] = await Promise.all([page.waitForEvent('download'), card.getByRole('button', { name: 'Export' }).click()]);
    expect(dl.suggestedFilename()).toBe('fu-test-1.0.0.cuepack');
    const bytes = fs.readFileSync(await dl.path());
    const v1 = (await packRows(page)).find((p) => p.slug === 'fu-test')!.versions[0];
    expect(bytes.includes(Buffer.from('pack.json')) && bytes.includes(Buffer.from('scenes/brb.js'))).toBe(true);
    expect(bytes.includes(Buffer.from(v1.key)), 'the version key never leaves').toBe(false);
    await expect(card).toContainText('Saved fu-test-1.0.0.cuepack');

    // A setup from 1.0.0, then 1.1.0 is added: the Look tab offers the update.
    await page.locator('[data-imported-pack="fu-test"]').click();
    await page.locator('[data-imported-preview]').getByRole('button', { name: /^Use / }).click();
    await page.waitForURL(/\/dashboard\/setups\/[0-9a-f]{24}\/scenes/, { timeout: 120_000 });
    const setupId = /setups\/([0-9a-f]{24})/.exec(page.url())![1];
    await importByApi(page, tinyPack('1.1.0', 'Version two'));
    await page.goto(`/dashboard/setups?setup=${setupId}&mode=look`);
    // "Use" tags the scenes (docs/THEME_PACKS.md 15), so the update is the Look tab's "Review update", built by the server.
    const updateRow = page.getByRole('status').filter({ hasText: 'Update available' });
    await expect(updateRow).toContainText('1.1.0', { timeout: 60_000 });
    await shot(page, '11-look-update-available');
    await updateRow.getByRole('button', { name: 'Review update' }).click();
    const dialog = page.getByRole('dialog', { name: 'Pack update' });
    await dialog.getByRole('button', { name: 'Update to 1.1.0' }).click();
    await expect(dialog).toBeHidden({ timeout: 30_000 });
    await expect(updateRow).toBeHidden();
    const mine = page.getByRole('region', { name: 'Your imported pack' });
    const v2 = (await packRows(page)).find((p) => p.slug === 'fu-test')!.versions.find((v) => v.version === '1.1.0')!;
    const keys = mongo(`print(JSON.stringify([...new Set(db.setups.findOne({_id:ObjectId("${setupId}")}).scenes.flatMap(s=>s.layers.filter(l=>l.type==="theme").map(l=>l.props.key)))]))`);
    expect(JSON.parse(keys)).toEqual([v2.key]);
    const [dl2] = await Promise.all([page.waitForEvent('download'), mine.getByRole('button', { name: 'Export 1.1.0 as .cuepack' }).click()]);
    expect(dl2.suggestedFilename()).toBe('fu-test-1.1.0.cuepack');
    await shot(page, '12-look-updated');

    // Owner: turn it off (a takedown), remove it, then clear the takedown.
    await page.goto('/dashboard/setups');
    await page.getByRole('button', { name: 'New setup' }).first().click({ timeout: 120_000 });
    await card.getByRole('switch', { name: /on for this workspace/ }).click();
    await expect(card).toContainText('Turned off by an admin', { timeout: 30_000 });
    await expect(card.getByRole('button', { name: 'Export' })).toHaveCount(0);
    await shot(page, '13-turned-off');
    await card.getByRole('button', { name: 'Remove' }).click();
    const ask = card.getByRole('alertdialog', { name: /Remove Follow-up test/ });
    await expect(ask).toBeVisible();
    await ask.getByRole('button', { name: 'Remove' }).click();
    await expect(page.locator('[data-imported-pack="fu-test"]')).toHaveCount(0, { timeout: 30_000 });
    const downs = page.getByRole('region', { name: 'Turned off in this workspace' });
    await expect(downs).toContainText('Follow-up test', { timeout: 30_000 });
    await shot(page, '14-takedowns');
    // Still refused at import while the takedown stands.
    const again = await page.request.post(`${API}/api/packs/import`, { headers: await bearer(page), multipart: { file: { name: 'fu.cuepack', mimeType: 'application/zip', buffer: tinyPack('1.0.0', 'Version one') } } });
    expect(again.status()).toBe(403);
    await downs.getByRole('button', { name: 'Clear' }).click();
    await expect(downs).toHaveCount(0, { timeout: 30_000 });
    const t = (await (await page.request.get(`${API}/api/packs/takedowns`, { headers: await bearer(page) })).json()) as { takedowns: Array<{ slug: string }> };
    expect(t.takedowns.some((x) => x.slug === 'fu-test')).toBe(false);
  } finally {
    await cleanPacks(page, ['fu-test']).catch(() => undefined);
    dropSetups(since);
  }
});

test('a built-in pack with your choices exports as a code-free .cuepack and makes the same look again', async ({ page }) => {
  test.setTimeout(400_000);
  const since = Date.now();
  try {
    await signIn(page);
    await cleanPacks(page, ['neon-vice-look']);
    const setupId = await newPackSetup(page, 'Neon Vice');
    await page.goto(`/dashboard/setups?setup=${setupId}&mode=look`);
    await page.getByRole('radio', { name: /Ultraviolet/ }).click();
    await expect(page.getByText('Saved. Live shows using this setup follow.')).toBeVisible({ timeout: 30_000 });
    await page.getByLabel('Headings').selectOption('Oswald');
    await expect(page.getByText('Saved. Live shows using this setup follow.')).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(800);
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export as .cuepack' }).click()]);
    expect(dl.suggestedFilename()).toBe('neon-vice-look.cuepack');
    const file = fs.readFileSync(await dl.path());
    expect(file.toString('latin1')).toContain('"kind": "look"');
    await shot(page, '20-look-export');

    await page.goto('/dashboard/setups');
    await page.getByRole('button', { name: 'New setup' }).first().click({ timeout: 120_000 });
    await page.locator('[data-pack-file]').setInputFiles({ name: 'neon-vice-look.cuepack', mimeType: 'application/zip', buffer: file });
    await expect(page.getByText('No code: Cue draws it with its own pack.')).toBeVisible({ timeout: 60_000 });
    await expect(page.locator('[data-scan-summary]')).toContainText('A look made from Neon Vice');
    await shot(page, '21-look-scan');
    await page.getByRole('button', { name: 'Add to my themes' }).click();
    await expect(page.locator('[data-imported-pack="neon-vice-look"]')).toContainText('Neon Vice with your colours and words', { timeout: 30_000 });
    await shot(page, '22-look-in-yours');
    await page.locator('[data-imported-pack="neon-vice-look"]').click();
    await expect(page.getByText('Your look, made from Neon Vice.', { exact: false })).toBeVisible();
    await expect(page.getByRole('radio', { name: /Ultraviolet/ })).toHaveAttribute('aria-checked', 'true');
    await shot(page, '23-look-preview');
    await page.getByRole('button', { name: 'Use Neon Vice look' }).click();
    await page.waitForURL(/\/dashboard\/setups\/[0-9a-f]{24}\/scenes/, { timeout: 120_000 });
    const made = /setups\/([0-9a-f]{24})/.exec(page.url())![1];
    expect(made).not.toBe(setupId);
    const sameLook = (id: string) => JSON.parse(mongo(`const s=db.setups.findOne({_id:ObjectId("${id}")}); const b=db.brands.findOne({_id:s.brandId}); print(JSON.stringify({pack:[...new Set(s.scenes.map(x=>x.pack&&x.pack.id))], colors:b.colors, heading:b.fonts.heading, graphics:b.graphics}))`)) as Record<string, unknown>;
    expect(sameLook(made)).toEqual(sameLook(setupId));
  } finally {
    await cleanPacks(page, ['neon-vice-look']).catch(() => undefined);
    mongo(`const u=db.users.findOne({email:"${E2E.email}"}); db.brands.deleteMany({userId:u._id,createdAt:{$gt:new Date(${since})}})`);
    dropSetups(since);
  }
});
