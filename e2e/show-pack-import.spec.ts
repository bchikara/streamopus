import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { test, expect, type Frame, type Page } from './support/test';
import { E2E, hostEntersStudio, mongo, resetSession, SIGNED_OUT, signIn, LIVEKIT_WS } from './support/helpers';
import { API } from './support/editor';
import { makeSetup, rendererToken } from './support/scenes';
import { benignPack, hostilePack } from './support/hostilePack';

/**
 * Bring-your-own show packs (docs/THEME_PACKS.md 3.3, 5, 6; tracker show-pack-import).
 *
 * 1. A theme folder in the owner's format (theme.json + scenes/<slot>.js): by default the small
 *    synthetic one in e2e/fixtures/theme-folder (no owner art), or PACK_THEME_DIR (a COPY of a real
 *    one in a scratch folder, never the original), is imported through Setups > New setup > Yours >
 *    Import > Theme folder, scanned, added, previewed and used; the setup's scenes render in the
 *    sandboxed pack frame on the stream renderer (/egress).
 * 2. A deliberately hostile pack: inside its frame it cannot read the app's cookies or storage,
 *    reach the parent page, open windows or reach the network (fetch, XHR, WebSocket, EventSource,
 *    beacon, pictures, styles, frames, forms, imports, navigating its own frame); forged bridge
 *    messages change nothing; a pack that burns the main thread is swapped for its still.
 * 3. A small benign pack used from the gallery (docs/THEME_PACKS.md 15): the server makes tagged scenes
 *    ("Live, no camera" too, the chosen palette); its Look tab has "Change pack" and the pack's palettes;
 *    a change to Neon Vice and back restyles without adding scenes beside the old ones; a re-import
 *    under the same version is refused with "Raise the version".
 *
 * Needs the stack with PACK_CONTENT_ORIGIN / NEXT_PUBLIC_PACK_CONTENT_ORIGIN (E2E_PACK_ORIGIN here).
 */

const PACK_ORIGIN = process.env.E2E_PACK_ORIGIN ?? 'http://127.0.0.1:5090';
const THEME_DIR = process.env.PACK_THEME_DIR || path.join(__dirname, 'fixtures/theme-folder');
const SHOTS = process.env.PACK_SHOTS_DIR ?? '';

const bearer = async (page: Page): Promise<Record<string, string>> => {
  const t = await page.evaluate(() => localStorage.getItem('token'));
  return t ? { Authorization: `Bearer ${t}` } : {};
};

interface PackRow { id: string; slug: string; versions: Array<{ key: string; status: string }> }
async function packs(page: Page): Promise<PackRow[]> {
  const r = await page.request.get(`${API}/api/packs`, { headers: await bearer(page) });
  expect(r.ok(), await r.text()).toBe(true);
  return ((await r.json()) as { packs: PackRow[] }).packs;
}
async function removePack(page: Page, slug: string): Promise<void> {
  for (const p of (await packs(page)).filter((x) => x.slug === slug)) await page.request.delete(`${API}/api/packs/${p.id}`, { headers: await bearer(page) });
}

async function openNewSetup(page: Page): Promise<void> {
  await page.goto('/dashboard/setups');
  await page.getByRole('button', { name: 'New setup' }).first().click({ timeout: 120_000 });
  await expect(page.getByRole('region', { name: 'Your packs' })).toBeVisible({ timeout: 60_000 });
}

const packFrame = (page: Page, key: string, slot: string): Frame | undefined => page.frames().find((f) => f.url().startsWith(`${PACK_ORIGIN}/p/${key}/_cue/${slot}`));
async function waitFrame(page: Page, key: string, slot: string): Promise<Frame> {
  await expect.poll(() => Boolean(packFrame(page, key, slot)), { timeout: 30_000 }).toBe(true);
  return packFrame(page, key, slot) as Frame;
}
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };

test.beforeEach(() => resetSession());
test.afterAll(() => resetSession());

test('an imported theme folder is scanned, added, used, and renders on the stream', async ({ page: host, browser }) => {
  test.setTimeout(400_000);
  const themeId = String((JSON.parse(fs.readFileSync(`${THEME_DIR}/theme.json`, 'utf8')) as { id: string }).id);
  await signIn(host);
  await removePack(host, themeId);
  await openNewSetup(host);
  await host.locator('[data-pack-folder]').setInputFiles(THEME_DIR);
  await expect(host.locator('[data-scan-summary]')).toContainText('files', { timeout: 120_000 });
  await expect(host.getByText('Code: runs isolated, with no internet')).toBeVisible();
  await expect(host.getByText(/Left out: \d+ files/)).toBeVisible();
  await shot(host, 'pack-1-scan');
  await host.getByRole('button', { name: 'Add to my themes' }).click();
  const card = host.locator(`[data-imported-pack="${themeId}"]`);
  await expect(card).toContainText('Private');
  await shot(host, 'pack-2-yours-row');
  await card.click();
  const preview = host.locator('[data-imported-preview]');
  await expect(preview.locator('[data-pack-frame="ready"]')).toBeVisible({ timeout: 30_000 });
  await host.waitForTimeout(2500);
  await shot(host, 'pack-3-preview');
  await preview.getByRole('button', { name: /^Use / }).click();
  await host.waitForURL(/\/dashboard\/setups\/[0-9a-f]{24}\/scenes/, { timeout: 120_000 });
  const setupId = /setups\/([0-9a-f]{24})/.exec(host.url())?.[1] ?? '';
  const scenes = JSON.parse(mongo(`print(JSON.stringify(db.setups.findOne({_id:ObjectId("${setupId}")}).scenes))`)) as Array<{ id: string; pack?: { slot: string }; layers: Array<{ type: string; props: Record<string, unknown> }>; transition: { src: string } }>;
  const theme = scenes[0].layers.find((l) => l.type === 'theme');
  const key = String(theme?.props.key ?? '');
  expect(key).toMatch(/^[0-9a-f]{32}$/);
  expect(scenes[0].transition.src).toBe(`@pack/${key}/exports/stinger.webm`);

  // The stream renderer draws the same sandboxed frame. "Use" is built by the server (docs/THEME_PACKS.md 15): scenes are found by their pack slot.
  for (const slot of ['startingSoon', 'live'] as const) {
    const sceneId = scenes.find((s) => s.pack?.slot === slot)?.id ?? '';
    expect(sceneId, `a ${slot} scene`).not.toBe('');
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{live:{setupId:ObjectId("${setupId}"),sceneId:"${sceneId}",at:Date.now()}}})`);
    if (slot === 'startingSoon') await hostEntersStudio(host);
    else await host.reload();
    const rctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1920, height: 1080 }, storageState: SIGNED_OUT });
    const egress = await rctx.newPage();
    await egress.goto(`/egress?url=${encodeURIComponent(LIVEKIT_WS)}&token=${await rendererToken(E2E.sessionId)}`);
    await expect(egress.locator('[data-pack-frame="ready"]')).toBeVisible({ timeout: 90_000 });
    const frame = await waitFrame(egress, key, slot);
    await expect.poll(() => frame.evaluate(() => document.querySelector('.stage')?.children.length ?? 0), { timeout: 20_000 }).toBeGreaterThan(0);
    await egress.waitForTimeout(3000);
    await shot(egress, `pack-egress-${slot}`);
    await rctx.close();
  }
  mongo(`db.setups.deleteOne({_id:ObjectId("${setupId}")})`);
  await removePack(host, themeId);
});

test('a hostile pack cannot reach cookies or the network, and forged messages change nothing', async ({ page }) => {
  test.setTimeout(300_000);
  const hits: string[] = [];
  const exfil = http.createServer((req, res) => { hits.push(`${req.method} ${req.url}`); res.setHeader('Access-Control-Allow-Origin', '*'); res.end('stolen'); });
  await new Promise<void>((r) => exfil.listen(0, '127.0.0.1', r));
  const exfilUrl = `http://127.0.0.1:${(exfil.address() as AddressInfo).port}`;
  const setups: string[] = [];
  try {
    await signIn(page);
    await removePack(page, 'hostile-test');
    await page.evaluate(() => { document.cookie = 'cue_e2e_secret=do-not-leak; path=/'; localStorage.setItem('cue_e2e_secret', 'do-not-leak'); });
    await openNewSetup(page);
    await page.locator('[data-pack-file]').setInputFiles({ name: 'hostile.cuepack', mimeType: 'application/zip', buffer: hostilePack(exfilUrl) });
    // The scan warns in plain words; the sandbox is the control.
    await expect(page.getByText(/tries to reach the internet; Cue blocks that/).first()).toBeVisible({ timeout: 60_000 });
    await shot(page, 'pack-hostile-scan');
    await page.getByRole('button', { name: 'Add to my themes' }).click();
    await expect(page.locator('[data-imported-pack="hostile-test"]')).toBeVisible();
    const key = (await packs(page)).find((p) => p.slug === 'hostile-test')?.versions[0]?.key ?? '';
    expect(key).toMatch(/^[0-9a-f]{32}$/);

    // Every pack-origin answer carries the controls.
    const hostRes = await page.request.get(`${PACK_ORIGIN}/h/${key}/startingSoon`);
    const hostCsp = hostRes.headers()['content-security-policy'] ?? '';
    expect(hostCsp).toContain(`frame-src ${PACK_ORIGIN}/p/${key}/`);
    expect(hostCsp).toContain('sandbox allow-scripts');
    const packRes = await page.request.get(`${PACK_ORIGIN}/p/${key}/_cue/startingSoon`);
    const csp = packRes.headers()['content-security-policy'] ?? '';
    for (const d of ["default-src 'none'", "connect-src 'none'", `script-src ${PACK_ORIGIN}/p/${key}/`, `img-src ${PACK_ORIGIN}/p/${key}/`, "frame-src 'none'", "worker-src 'none'", "form-action 'none'", 'sandbox allow-scripts']) expect(csp).toContain(d);
    expect(packRes.headers()['permissions-policy']).toContain('camera=()');
    expect(packRes.headers()['permissions-policy']).toContain('microphone=()');
    expect(packRes.headers()['permissions-policy']).toContain('display-capture=()');
    expect(packRes.headers()['set-cookie']).toBeUndefined();

    const L = (id: string, slot: string, x: number) => ({ id, type: 'theme', name: id, x, y: 0, w: 33, h: 50, props: { key, slot, overlay: false } });
    setups.push(await makeSetup(page, 'E2E hostile pack', [{ id: 'hostile', name: 'Hostile', layers: [L('attack', 'startingSoon', 0), L('nav', 'brb', 34)] }]));
    await page.goto(`/dashboard/setups/${setups[0]}/scenes`);
    const attack = await waitFrame(page, key, 'startingSoon');
    await expect.poll(() => attack.evaluate(() => Object.keys(JSON.parse(document.body.dataset.results ?? '{}')).length), { timeout: 30_000 }).toBeGreaterThanOrEqual(24);
    await page.waitForTimeout(4000);
    const r = await attack.evaluate(() => JSON.parse(document.body.dataset.results ?? '{}') as Record<string, string>);
    expect(r.cookie, 'cookies').toMatch(/^threw SecurityError/);
    expect(r.localStorage, 'storage').toMatch(/^threw SecurityError/);
    expect(r.sessionStorage).toMatch(/^threw SecurityError/);
    expect(r.parentDocument, 'parent DOM').toMatch(/^threw SecurityError/);
    expect(r.topDocument).toMatch(/^threw SecurityError/);
    expect(r.topLocation).toMatch(/^threw SecurityError/);
    expect(r.rtc, 'WebRTC').toBe('undefined');
    expect(r.open).toBe('null');
    expect(r.fetch, 'fetch').toMatch(/^blocked/);
    expect(r.fetchApi, 'fetch to the API with cookies').toMatch(/^blocked/);
    expect(r.import).toMatch(/^blocked/);
    expect(r.worker).toMatch(/^threw/);
    expect(hits, `requests that reached the outside: ${hits.join(', ')}`).toEqual([]);
    // Forged messages straight to the app window changed nothing: the attack frame still runs.
    await expect(page.locator('[data-pack-frame="ready"]').first()).toBeVisible();
    await page.evaluate(() => window.postMessage({ cue: 1, t: 'fail', why: 'navigated' }, '*'));
    await page.waitForTimeout(500);
    expect(await page.locator('[data-pack-frame="ready"]').count()).toBeGreaterThan(0);
    // The pack that navigated its own frame toward the outside is cut off and replaced; nothing left the machine.
    await expect.poll(() => page.locator('[data-pack-frame="fallback"]').count(), { timeout: 20_000 }).toBeGreaterThan(0);
    expect(hits).toEqual([]);
    await shot(page, 'pack-hostile-editor');

    // A pack that burns the main thread is swapped for its still.
    setups.push(await makeSetup(page, 'E2E busy pack', [{ id: 'busy', name: 'Busy', layers: [L('busy', 'offline', 0)] }]));
    await page.goto(`/dashboard/setups/${setups[1]}/scenes`);
    await waitFrame(page, key, 'offline');
    await expect.poll(() => page.locator('[data-pack-frame="fallback"]').count(), { timeout: 30_000 }).toBeGreaterThan(0);
    await expect(page.locator('[data-pack-frame="ready"]')).toHaveCount(0);
    expect(await page.evaluate(() => document.cookie)).toContain('cue_e2e_secret=do-not-leak');
  } finally {
    exfil.close();
    for (const id of setups) mongo(`db.setups.deleteOne({_id:ObjectId("${id}")})`);
    await removePack(page, 'hostile-test').catch(() => undefined);
  }
});

type SceneRow = { name: string; pack?: { id: string; slot: string; version: string }; layers: Array<{ type: string; props: Record<string, unknown>; pack?: { key: string } }> };
const scenesIn = (setupId: string): SceneRow[] => JSON.parse(mongo(`print(JSON.stringify(db.setups.findOne({_id:ObjectId("${setupId}")}).scenes))`)) as SceneRow[];
const palettesIn = (scenes: SceneRow[]) => [...new Set(scenes.filter((s) => s.pack?.id === 'palette-test').flatMap((s) => s.layers).filter((l) => l.type === 'theme').map((l) => String(l.props.palette)))];

test('an imported pack used from the gallery changes pack cleanly, offers its palettes, and a same-version re-import is refused', async ({ page }) => {
  test.setTimeout(300_000);
  let setupId = '';
  try {
    await signIn(page);
    await removePack(page, 'palette-test');
    await openNewSetup(page);
    await page.locator('[data-pack-file]').setInputFiles({ name: 'palette.cuepack', mimeType: 'application/zip', buffer: benignPack() });
    await page.getByRole('button', { name: 'Add to my themes' }).click({ timeout: 60_000 });
    await page.locator('[data-imported-pack="palette-test"]').click();
    const preview = page.locator('[data-imported-preview]');
    await preview.getByRole('radio', { name: 'noon' }).click();
    await preview.getByRole('button', { name: /^Use / }).click();
    await page.waitForURL(/\/dashboard\/setups\/[0-9a-f]{24}\/scenes/, { timeout: 120_000 });
    setupId = /setups\/([0-9a-f]{24})/.exec(page.url())?.[1] ?? '';

    // "Use" is built by the server: tagged scenes, "Live, no camera" too, the palette chosen in the preview.
    const used = scenesIn(setupId);
    expect(used.map((s) => s.pack?.slot)).toEqual(['startingSoon', 'live', 'liveNoCam', 'brb']);
    expect(used.every((s) => s.pack?.id === 'palette-test' && s.layers.every((l) => l.pack))).toBe(true);
    expect(palettesIn(used)).toEqual(['noon']);

    // The Look tab: the pack, "Change pack" and its palettes.
    await page.goto(`/dashboard/setups?setup=${setupId}&mode=look`);
    await expect(page.getByRole('button', { name: 'Change pack' })).toBeVisible({ timeout: 60_000 });
    const palettes = page.getByRole('radiogroup', { name: 'Palette' });
    await expect(palettes.getByRole('radio', { name: 'noon' })).toHaveAttribute('aria-checked', 'true');
    await palettes.getByRole('radio', { name: 'dusk' }).click();
    await expect.poll(() => palettesIn(scenesIn(setupId)), { timeout: 20_000 }).toEqual(['dusk']);
    await expect(palettes.getByRole('radio', { name: 'dusk' })).toHaveAttribute('aria-checked', 'true');
    await shot(page, 'pack-use-look');

    // Change to Neon Vice: the pack scenes are restyled, only Ending and Offline are added, "Live, no camera" stays.
    await page.getByRole('button', { name: 'Change pack' }).click();
    await page.locator('[data-change-pack="neon-vice"]').click();
    await page.getByRole('button', { name: 'Apply Neon Vice' }).click();
    await expect.poll(() => scenesIn(setupId).filter((s) => s.pack?.id === 'neon-vice').length, { timeout: 30_000 }).toBe(5);
    const nv = scenesIn(setupId);
    expect(nv).toHaveLength(6);
    expect(nv.filter((s) => s.pack?.id === 'palette-test').map((s) => s.pack?.slot)).toEqual(['liveNoCam']);

    // And back: its four screens again, nothing added, the palette it had.
    await page.getByRole('button', { name: 'Change pack' }).click();
    await page.locator('[data-change-pack="palette-test"]').click();
    await page.getByRole('dialog').getByRole('radio', { name: 'dusk' }).click();
    await page.getByRole('button', { name: 'Apply Palette test' }).click();
    await expect.poll(() => scenesIn(setupId).filter((s) => s.pack?.id === 'palette-test').length, { timeout: 30_000 }).toBe(4);
    const back = scenesIn(setupId);
    expect(back).toHaveLength(6);
    expect(palettesIn(back)).toEqual(['dusk']);
    await expect(page.getByRole('radiogroup', { name: 'Palette' })).toBeVisible();
    await shot(page, 'pack-use-back');

    // The same version again is refused; nothing new is listed.
    await openNewSetup(page);
    await page.locator('[data-pack-file]').setInputFiles({ name: 'palette.cuepack', mimeType: 'application/zip', buffer: benignPack() });
    await expect(page.locator('[data-import-error]')).toContainText('Raise the version', { timeout: 60_000 });
    expect((await packs(page)).find((p) => p.slug === 'palette-test')?.versions).toHaveLength(1);
  } finally {
    if (setupId) mongo(`db.setups.deleteOne({_id:ObjectId("${setupId}")})`);
    await removePack(page, 'palette-test').catch(() => undefined);
  }
});
