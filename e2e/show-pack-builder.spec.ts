import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect, type Locator, type Page } from './support/test';
import { E2E, hostEntersStudio, LIVEKIT_WS, mongo, resetSession, SIGNED_OUT, signIn } from './support/helpers';
import { API } from './support/editor';
import { dropSetups, rendererToken, uploadFile, type SScene } from './support/scenes';

/**
 * The theme builder (docs/THEME_PACKS.md 13), end to end through the real screens:
 * 1. New setup > Yours > Make your own > Neon Vice: a setup to design in, opened in the scene editor.
 * 2. A scene edited (an uploaded picture and new words on Be right back, a text added in the editor) and the
 *    stinger changed to an uploaded video in "Save as pack"; saved as a private pack, version 1.0.0.
 * 3. A setup made from the new pack in the gallery ("Yours", its preview, Use).
 * 4. On air: the stream page (/egress) shows the pack, its picture from the pack origin, and a scene switch
 *    plays the pack's own video stinger.
 * 5. The pack saved again from the first setup with new words: version 1.1.0.
 * 6. The second setup's Look tab offers "Update to 1.1.0"; after it the stream shows the new words.
 * Screenshots go to docs/theme-packs/tb-*.jpg.
 */

const SHOTS = path.join(__dirname, '../docs/theme-packs');
const shot = (page: Page | Locator, name: string) => page.screenshot({ path: path.join(SHOTS, `tb-${name}.jpg`), type: 'jpeg', quality: 80 });
const bearer = async (page: Page): Promise<Record<string, string>> => {
  const t = await page.evaluate(() => localStorage.getItem('token'));
  return t ? { Authorization: `Bearer ${t}` } : {};
};

/** A small picture and a one-second VP9 WebM, made with ffmpeg in a folder of their own. */
function media(): { png: Buffer; webm: string; dir: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-tb-media-'));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0xC7F000:s=320x180', '-frames:v', '1', path.join(dir, 'moon.png')]);
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=s=640x360:d=1.2:r=25', '-c:v', 'libvpx-vp9', '-b:v', '300k', path.join(dir, 'stinger.webm')]);
  return { png: fs.readFileSync(path.join(dir, 'moon.png')), webm: path.join(dir, 'stinger.webm'), dir };
}

const scenesOf = (id: string): SScene[] & Array<{ pack?: { id: string; slot: string; version: string }; transition?: { src: string } }> => JSON.parse(mongo(`print(JSON.stringify(db.setups.findOne({_id:ObjectId("${id}")}).scenes))`));
const revOf = (id: string): number => Number(mongo(`print(db.setups.findOne({_id:ObjectId("${id}")}).scenesRev||0)`));

/** Words and a picture on Be right back, saved like the editor saves (PUT with the scenes revision). */
async function editBrb(page: Page, setupId: string, words: string, picture?: string): Promise<void> {
  const scenes = scenesOf(setupId).map((s) => {
    if (s.pack?.slot !== 'brb') return s;
    const layers = s.layers.map((l) => (l.name === 'Sign' ? { ...l, props: { ...l.props, subtitle: words } } : l));
    if (picture) layers.push({ id: 'moon1', type: 'image', name: 'Moon', x: 70, y: 55, w: 20, h: 20, rotation: 0, visible: true, locked: false, muted: false, volume: 1, crop: { t: 0, r: 0, b: 0, l: 0 }, props: { src: picture, fit: 'contain' } });
    return { ...s, layers };
  });
  const r = await page.request.put(`${API}/api/setups/${setupId}`, { headers: await bearer(page), data: { scenes, scenesRev: revOf(setupId) } });
  expect(r.status(), await r.text()).toBe(200);
}

async function savePack(page: Page, opts: { name?: string; video?: string }): Promise<Locator> {
  await expect(page.getByRole('banner').getByRole('status')).toHaveText(/Saved/, { timeout: 60_000 });
  await page.getByRole('banner').getByRole('button', { name: 'Save as pack' }).click();
  const sheet = page.getByRole('dialog', { name: 'Save as a show pack' });
  await expect(sheet.getByRole('radiogroup', { name: 'Stinger' })).toBeVisible({ timeout: 60_000 });
  if (opts.name) await sheet.getByRole('textbox', { name: 'Pack name' }).fill(opts.name);
  if (opts.video) {
    await sheet.getByRole('radio', { name: 'Your video' }).click();
    await sheet.getByLabel('Upload video').setInputFiles(opts.video);
    await expect(sheet.getByText('Video ready.')).toBeVisible({ timeout: 120_000 });
  }
  return sheet;
}

async function packRow(page: Page, slug?: string): Promise<{ id: string; slug: string; kind: string; versions: Array<{ version: string; key: string; files: unknown }> } | undefined> {
  const r = await page.request.get(`${API}/api/packs`, { headers: await bearer(page) });
  const packs = ((await r.json()) as { packs?: Array<{ id: string; slug: string; kind: string; name: string; versions: Array<{ version: string; key: string; files: unknown }> }> }).packs ?? [];
  return packs.find((p) => (slug ? p.slug === slug : p.name === 'Night Run'));
}

async function pickScene(page: Page, name: string): Promise<void> {
  const scenes = page.getByRole('tab', { name: 'Scenes' });
  if ((await scenes.getAttribute('aria-selected')) !== 'true') await scenes.click();
  await page.getByRole('region', { name: 'Scenes' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
}

test.beforeEach(() => resetSession());
test.afterAll(() => resetSession());

test('make a pack from Neon Vice, use it on air, save a new version and update the setup', async ({ page: host, browser }) => {
  test.setTimeout(600_000);
  const since = Date.now();
  const files = media();
  let slug = '';
  try {
    // 1. Make your own, from Neon Vice.
    await signIn(host);
    await host.goto('/dashboard/setups');
    await host.getByRole('button', { name: 'New setup' }).first().click({ timeout: 120_000 });
    const make = host.locator('[data-make-own]');
    await expect(make).toBeVisible({ timeout: 60_000 });
    await shot(host.getByRole('dialog', { name: 'Start a setup' }), '01-make-your-own');
    await make.getByRole('button', { name: 'Neon Vice' }).click();
    await host.waitForURL(/\/dashboard\/setups\/[0-9a-f]{24}\/scenes\?build=1/, { timeout: 120_000 });
    const setupA = /setups\/([0-9a-f]{24})/.exec(host.url())![1];

    // 2. Edit: a picture and words on Be right back (as the editor saves), and a text added in the editor.
    const up = await uploadFile(host, { name: 'moon.png', mimeType: 'image/png', buffer: files.png }, '/api/setups/assets', 'image');
    expect(up.status).toBeLessThan(300);
    await editBrb(host, setupA, 'Back in five', String(up.body.url));
    await host.reload();
    await expect(host.getByRole('region', { name: 'Sources' })).toBeVisible({ timeout: 120_000 });
    await host.getByRole('button', { name: 'Add text' }).click();
    await expect(host.getByRole('region', { name: 'Sources' }).getByRole('button', { name: /^Text/ }).first()).toBeVisible();
    const sheet = await savePack(host, { name: 'Night Run', video: files.webm });
    // The creator's own lists: a new palette, a named word and Show panel preset lines.
    await sheet.getByRole('button', { name: 'New palette' }).click();
    await sheet.getByRole('list', { name: 'Palettes' }).getByRole('textbox', { name: 'Palette name' }).last().fill('Ice');
    await sheet.getByRole('combobox', { name: 'Screen' }).selectOption('brb');
    await sheet.getByRole('button', { name: 'Add words' }).click();
    await sheet.getByRole('list', { name: 'Words setups can change' }).getByRole('textbox').last().fill('Back line');
    await sheet.getByRole('textbox', { name: 'New moments' }).fill('Run it back');
    await sheet.getByRole('textbox', { name: 'New moments' }).press('Enter');
    await sheet.getByRole('button', { name: 'Add a lower third' }).click();
    await sheet.getByRole('textbox', { name: 'Lower third title' }).last().fill('Night Run crew');
    await sheet.getByRole('textbox', { name: 'New ticker lines' }).fill('Raid us next week');
    await sheet.getByRole('button', { name: 'Add' }).last().click();
    await shot(sheet, '02-save-as-pack');
    await sheet.getByRole('button', { name: 'Save pack' }).click();
    await expect(sheet.getByText(/Saved Night Run 1\.0\.0/)).toBeVisible({ timeout: 120_000 });
    await shot(sheet, '03-saved');
    await sheet.getByRole('button', { name: 'Done' }).click();
    const row = await packRow(host);
    expect(row?.kind).toBe('built');
    slug = row!.slug;
    const v1 = JSON.parse(mongo(`const v=db.showpackversions.findOne({version:"1.0.0",'manifest.id':"${slug}"}); const b=v.manifest.build; print(JSON.stringify({key:v.key,files:v.files.map(f=>f.kind),scenes:b.scenes.length,st:b.stinger,palettes:b.palettes.map(p=>p.name),fields:b.fields.map(f=>[f.label,f.targets[0].slot]),presets:b.presets}))`)) as { key: string; files: string[]; scenes: number; st: { file?: string }; palettes: string[]; fields: string[][]; presets: { moments: string[]; lowerThirds: Array<{ title: string }>; ticker: string[] } };
    expect(v1.scenes).toBe(5);
    // The sheet's lists, as the server kept them.
    expect(v1.palettes).toContain('Ice');
    expect(v1.fields).toContainEqual(['Back line', 'brb']);
    expect(v1.presets.moments).toContain('Run it back');
    expect(v1.presets.lowerThirds.map((l) => l.title)).toContain('Night Run crew');
    expect(v1.presets.ticker).toContain('Raid us next week');
    expect(v1.files.sort()).toEqual(['image', 'video']);
    expect(v1.st.file).toMatch(/^assets\/[0-9a-f]+\.webm$/);

    // 3. A setup from the new pack, through the gallery.
    await host.goto('/dashboard/setups');
    await host.getByRole('button', { name: 'New setup' }).first().click({ timeout: 120_000 });
    await host.locator(`[data-imported-pack="${slug}"]`).click({ timeout: 60_000 });
    await expect(host.getByRole('button', { name: 'Use Night Run' })).toBeVisible({ timeout: 60_000 });
    await host.getByRole('button', { name: /Be right back/ }).first().click();
    await host.waitForTimeout(1500);
    await shot(host.getByRole('dialog', { name: 'Start a setup' }), '04-preview-yours');
    await host.getByRole('button', { name: 'Use Night Run' }).click();
    await host.waitForURL(/\/dashboard\/setups\/[0-9a-f]{24}\/scenes/, { timeout: 120_000 });
    const setupB = /setups\/([0-9a-f]{24})/.exec(host.url())![1];
    const bScenes = scenesOf(setupB);
    expect(bScenes.every((s) => s.pack?.id === slug && s.pack.version === '1.0.0')).toBe(true);
    expect(bScenes[0].transition?.src).toBe(`@pack/${v1.key}/${v1.st.file}`);

    // 4. On air: the stream page shows the pack; a switch plays its video stinger; the picture loads from the pack origin.
    const start = bScenes.find((s) => s.pack?.slot === 'startingSoon')!.id;
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{live:{setupId:ObjectId("${setupB}"),sceneId:"${start}",at:Date.now()}}})`);
    await hostEntersStudio(host);
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{recordingActive:true,recordProgram:true}})`);
    const rctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1920, height: 1080 }, storageState: SIGNED_OUT });
    const egress = await rctx.newPage();
    await egress.goto(`/egress?url=${encodeURIComponent(LIVEKIT_WS)}&token=${await rendererToken(E2E.sessionId)}`);
    await expect.poll(() => egress.locator('[data-look]').first().getAttribute('data-look'), { timeout: 90_000 }).toBe(slug);
    await shot(egress, '05-stream-starting-soon');
    const stingerSeen = egress.waitForSelector(`video[src*="/p/${v1.key}/assets/"]`, { timeout: 30_000 });
    await pickScene(host, 'Be right back');
    await stingerSeen;
    await egress.waitForTimeout(400);
    await shot(egress, '06-stream-video-stinger');
    await expect(egress.locator(`[data-look="${slug}"]`)).toContainText('Back in five', { timeout: 30_000 });
    const moon = egress.locator(`img[src*="/p/${v1.key}/assets/"]`).first();
    await expect.poll(() => moon.evaluate((i) => (i as HTMLImageElement).naturalWidth), { timeout: 30_000 }).toBeGreaterThan(0);
    await egress.waitForTimeout(800);
    await shot(egress, '07-stream-brb');

    // 5. A new version from the first setup, with new words (in a second tab; the studio stays open).
    const dash = await host.context().newPage();
    await editBrb(host, setupA, 'Back in ten');
    await dash.goto(`/dashboard/setups/${setupA}/scenes`);
    const again = await savePack(dash, {});
    await expect(again.getByRole('combobox', { name: 'Save as' })).toHaveValue(row!.id);
    await again.getByRole('button', { name: 'Save new version' }).click();
    await expect(again.getByText(/Saved Night Run 1\.1\.0/)).toBeVisible({ timeout: 120_000 });
    await again.getByRole('button', { name: 'Done' }).click();

    // 6. The second setup offers the update; after it the stream shows the new words.
    await dash.goto(`/dashboard/setups?setup=${setupB}&mode=look`);
    const updateRow = dash.getByRole('status').filter({ hasText: 'Update available' });
    await expect(updateRow).toBeVisible({ timeout: 60_000 });
    await shot(dash, '08-update-available');
    await updateRow.getByRole('button', { name: 'Review update' }).click();
    const dialog = dash.getByRole('dialog', { name: 'Pack update' });
    await expect(dialog.getByRole('button', { name: 'Update to 1.1.0' })).toBeVisible({ timeout: 30_000 });
    await shot(dialog, '09-update-review');
    await dialog.getByRole('button', { name: 'Update to 1.1.0' }).click();
    await expect(dialog).toBeHidden({ timeout: 30_000 });
    const after = scenesOf(setupB);
    expect(after.every((s) => s.pack?.version === '1.1.0')).toBe(true);
    // The Setups tab keeps the on-air scene as it went out; the next switch brings the update to the stream.
    await host.bringToFront();
    await pickScene(host, 'Starting soon');
    await expect.poll(() => egress.locator('[data-look]').first().innerText(), { timeout: 30_000 }).not.toContain('Back in five');
    await pickScene(host, 'Be right back');
    await expect(egress.locator(`[data-look="${slug}"]`)).toContainText('Back in ten', { timeout: 60_000 });
    await egress.waitForTimeout(800);
    await shot(egress, '10-stream-after-update');
    await rctx.close();

    // 7. "Change pack" in the Look tab lists the workspace's own packs beside Cue's; the first setup moves to Night Run.
    await dash.goto(`/dashboard/setups?setup=${setupA}&mode=look`);
    await dash.getByRole('button', { name: 'Change pack' }).click({ timeout: 60_000 });
    const change = dash.getByRole('dialog', { name: 'Change pack' });
    const yours = change.getByRole('list', { name: 'Your packs' });
    await expect(yours.locator(`[data-change-pack="${slug}"]`)).toBeVisible({ timeout: 30_000 });
    await shot(change, '11-change-pack-yours');
    await yours.locator(`[data-change-pack="${slug}"]`).click();
    await expect(change.getByRole('radio', { name: 'Ice' })).toBeVisible();
    await change.getByRole('button', { name: 'Apply Night Run' }).click();
    await expect(change).toBeHidden({ timeout: 30_000 });
    const moved = scenesOf(setupA);
    expect(moved.filter((s) => s.pack?.id === slug).length).toBe(5);
    expect(moved.every((s) => !s.pack || s.pack.version === '1.1.0')).toBe(true);
  } finally {
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{recordingActive:false},$unset:{recordProgram:1}})`);
    if (slug) {
      const p = await packRow(host, slug).catch(() => undefined);
      if (p) await host.request.delete(`${API}/api/packs/${p.id}`, { headers: await bearer(host) });
    }
    mongo(`const u=db.users.findOne({email:"${E2E.email}"}); db.brands.deleteMany({userId:u._id,createdAt:{$gt:new Date(${since})}})`);
    dropSetups(since);
    fs.rmSync(files.dir, { recursive: true, force: true });
  }
});
