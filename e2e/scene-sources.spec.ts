import fs from 'node:fs';
import path from 'node:path';
import { test, expect, type Page } from './support/test';
import { E2E, hostEntersStudio, mongo, resetSession, signIn, LIVEKIT_WS } from './support/helpers';
import { sceneMedia, type SceneMedia } from './support/sceneMedia';
import { addSource, dropSetups, layersOf, makeSetup, mediaState, openEditor, pick, props, rendererToken, saved, sources, uploadFile, type SLayer } from './support/scenes';

/**
 * Every source in the scene editor's Add source dialog, on throwaway setups of
 * the test account: each kind is added, its settings changed, moved, resized,
 * cropped, rotated, hidden, locked, duplicated, removed, undone and redone,
 * and read back after a reload. Every upload type is sent, the wrong ones and
 * the too-big ones are refused in plain words, PDF slides become a deck, a
 * sound file plays, and the live studio and the stream renderer draw it all.
 */

// A step that cannot act fails in seconds with its reason, not at the test's end.
test.use({ actionTimeout: 20_000 });

let media: SceneMedia;
test.beforeAll(() => { media = sceneMedia(); });
test.afterAll(() => { if (media) fs.rmSync(media.dir, { recursive: true, force: true }); });

const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/x-m4a', pdf: 'application/pdf', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' };
const fileOf = (f: string) => ({ name: path.basename(f), mimeType: MIME[path.extname(f).slice(1)] ?? 'application/octet-stream', buffer: fs.readFileSync(f) });
const empty = (id: string, name = 'Main') => ({ id, name, layers: [] as unknown[] });

/** Every tile of the catalogue (frontend components/tape/setups/scenes/sources.ts), with what the stored layer must say. */
const CATALOGUE: Array<[label: string, type: string, extra?: Record<string, string | boolean>]> = [
  ['Video capture', 'camera'], ['Screen or window', 'display'], ['Game or desktop audio', 'desktop'], ['Audio input', 'audio'], ['Browser source', 'web'],
  ['Person', 'person'], ['Everyone on stage', 'grid'], ['Shared screen', 'screen'],
  ['Media file', 'video', { sound: false }], ['Sound file', 'video', { sound: true }], ['Image', 'image'], ['Image slideshow', 'slideshow'], ['Video or slides link', 'web', { embed: 'link' }], ['Text', 'text'], ['Shape', 'color'], ['Scene', 'scene'],
  ['Countdown', 'widget', { kind: 'countdown' }], ['Clock', 'widget', { kind: 'clock' }], ['Lower third', 'widget', { kind: 'lowerThird' }], ['Ticker', 'widget', { kind: 'ticker' }], ['Goal bar', 'widget', { kind: 'goal' }], ['Custom widget', 'widget', { kind: 'custom' }],
  ['Alert box', 'web', { widget: 'alertbox' }], ['Chat box', 'web', { widget: 'chatbox' }], ['Event list', 'web', { widget: 'eventlist' }], ['Viewer count', 'web', { widget: 'viewercount' }],
  ['Tip, sub or follower goal', 'web', { widget: 'goals' }], ['Tip ticker', 'web', { widget: 'tipticker' }], ['Credits', 'web', { widget: 'credits' }], ['Spin wheel', 'web', { widget: 'spinwheel' }],
  ['Stream boss', 'web', { widget: 'streamboss' }], ['Emote wall', 'web', { widget: 'emotewall' }], ['Poll', 'web', { widget: 'poll' }], ['Sponsor banner', 'web', { widget: 'sponsor' }],
];

test('Add source: every kind in the catalogue is added, saved and back after a reload', async ({ page }) => {
  test.setTimeout(600_000);
  const since = Date.now();
  try {
    await signIn(page);
    const id = await makeSetup(page, 'E2E every source', [empty('s1')]);
    await openEditor(page, id);
    for (const [label] of CATALOGUE) await addSource(page, label, `E2E ${label}`);
    await saved(page);
    const stored = layersOf(id, 's1');
    expect(stored.map((l) => l.name)).toEqual(CATALOGUE.map(([label]) => `E2E ${label}`));
    for (const [label, type, extra] of CATALOGUE) {
      const l = stored.find((x) => x.name === `E2E ${label}`)!;
      expect(l.type, label).toBe(type);
      for (const [k, v] of Object.entries(extra ?? {})) expect(l.props[k], `${label} ${k}`).toBe(v);
    }
    await page.screenshot({ path: test.info().outputPath('every-source.png') });
    await page.reload();
    await expect(sources(page).getByRole('button', { name: /^E2E / })).toHaveCount(CATALOGUE.length, { timeout: 120_000 });
    // Sound sources are heard, never drawn: no box on the canvas, a channel in the mixer.
    await expect(page.getByRole('button', { name: 'Select E2E Sound file' })).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Audio mixer' }).getByText('E2E Sound file')).toBeVisible();
  } finally { dropSetups(since); }
});

test('Designs: a design adds its layers to the scene in the brand, every piece editable', async ({ page }) => {
  const since = Date.now();
  try {
    await signIn(page);
    const id = await makeSetup(page, 'E2E designs', [empty('s1')]);
    await openEditor(page, id);
    await page.getByRole('banner').getByRole('button', { name: 'Add source', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Add a source' });
    await dialog.getByRole('tab', { name: 'Designs' }).click();
    for (const d of ['Name bar', 'Title card', 'Be right back', 'Camera frame', 'Socials bar', 'Logo corner']) await expect(dialog.getByText(d, { exact: true })).toBeVisible();
    await dialog.locator('button[aria-pressed]', { has: page.getByText('Name bar', { exact: true }) }).dblclick();
    await saved(page);
    const stored = layersOf(id, 's1');
    expect(stored.map((l) => [l.type, l.name])).toEqual([['color', 'Name bar'], ['text', 'Name'], ['text', 'Second line']]);
    expect(stored[0].props.color).toBe('@accent');
    // Drawn in the brand: the default brand's accent is lime.
    const bar = page.getByRole('main').locator(`[data-layer="${stored[0].id}"] div.h-full.w-full`).first();
    await expect(bar).toHaveCSS('background-color', 'rgb(199, 240, 0)');
    await pick(page, 'Name');
    await props(page).getByRole('textbox', { name: 'Text' }).fill('Ada Lovelace');
    await props(page).getByRole('textbox', { name: 'Text' }).blur();
    await saved(page);
    expect(layersOf(id, 's1')[1].props.text).toBe('Ada Lovelace');
    await page.screenshot({ path: test.info().outputPath('design-name-bar.png') });
  } finally { dropSetups(since); }
});

/** Uploads through the source's own file button and waits for the result line or the saved layer. */
async function choose(page: Page, button: string, file: string): Promise<void> {
  await props(page).locator(`input[type=file][aria-label="${button}"]`).setInputFiles(file);
}

test('Uploads: every image, video and sound type, refusals in plain words', async ({ page }) => {
  test.setTimeout(900_000);
  const since = Date.now();
  try {
    await signIn(page);
    const id = await makeSetup(page, 'E2E uploads', [{ id: 's1', name: 'Main', layers: [
      { id: 'img', type: 'image', name: 'Pic', x: 5, y: 5, w: 30, h: 30 },
      { id: 'vid', type: 'video', name: 'Clip', x: 40, y: 5, w: 30, h: 30 },
      { id: 'snd', type: 'video', name: 'Jingle', props: { sound: true, muted: false, loop: true } },
    ] }]);
    await openEditor(page, id);
    const status = props(page).getByRole('status');
    const src = (layer: string) => () => layersOf(id, 's1').find((l) => l.id === layer)?.props.src;
    // Images: each type is stored under its real type and drawn on the canvas.
    await pick(page, 'Pic');
    for (const [f, ext] of [[media.png, 'png'], [media.jpg, 'jpg'], [media.gif, 'gif'], [media.webp, 'webp'], [media.svg, 'svg']] as const) {
      await choose(page, (await props(page).locator('input[type=file]').first().getAttribute('aria-label'))!, f);
      await expect.poll(src('img'), { timeout: 60_000 }).toMatch(new RegExp(`^/api/setups/assets/[0-9a-f-]{36}\\.${ext}$`));
      await expect.poll(() => page.getByRole('main').locator('[data-layer="img"] img').evaluate((el) => (el as HTMLImageElement).naturalWidth), { timeout: 30_000 }).toBeGreaterThan(0);
    }
    await choose(page, 'Replace image', media.textAsPng);
    await expect(status).toHaveText('Use a PNG, JPG, GIF, WebP or SVG image.', { timeout: 60_000 });
    await choose(page, 'Replace image', media.imageOver);
    await expect(status).toHaveText('Images can be up to 8 MB.');
    // Videos: MP4 and WebM play; an iPhone HEVC MOV, a sound and a too-big file are refused with the reason.
    await pick(page, 'Clip');
    await choose(page, 'Choose a video', media.mp4);
    await expect.poll(src('vid'), { timeout: 60_000 }).toMatch(/\.mp4$/);
    await expect.poll(() => page.getByRole('main').locator('[data-layer="vid"] video').evaluate((el) => (el as HTMLVideoElement).readyState), { timeout: 30_000 }).toBeGreaterThan(1);
    await choose(page, 'Replace file', media.webm);
    await expect.poll(src('vid'), { timeout: 60_000 }).toMatch(/\.webm$/);
    await choose(page, 'Replace file', media.movHevc);
    await expect(status).toHaveText(/HEVC \(H\.265, the iPhone default\)/, { timeout: 60_000 });
    await choose(page, 'Replace file', media.mp3);
    await expect(status).toHaveText(/Use an MP4 or WebM video\. For music or a jingle, add a Sound file source\./, { timeout: 60_000 });
    await choose(page, 'Replace file', media.mp4Over);
    await expect(status).toHaveText(/Videos can be up to 100 MB/);
    await choose(page, 'Replace file', media.mp4Near);
    await expect.poll(src('vid'), { timeout: 300_000 }).toMatch(/\.mp4$/);
    await props(page).getByLabel('Play its sound').check();
    await props(page).getByLabel('Loop (off: plays once)').uncheck();
    await saved(page);
    const vid = layersOf(id, 's1').find((l) => l.id === 'vid')!;
    expect([vid.props.muted, vid.muted, vid.props.loop]).toEqual([false, false, false]);
    // Sound files: MP3, WAV and M4A are kept; a video renamed .mp3 is not a sound.
    await pick(page, 'Jingle');
    for (const [f, ext] of [[media.mp3, 'mp3'], [media.wav, 'wav'], [media.m4a, 'm4a']] as const) {
      await choose(page, (await props(page).locator('input[type=file]').first().getAttribute('aria-label'))!, f);
      await expect.poll(src('snd'), { timeout: 60_000 }).toMatch(new RegExp(`^/api/setups/assets/s-[0-9a-f-]{36}\\.${ext}$`));
    }
    await choose(page, 'Replace file', media.videoAsMp3);
    await expect(status).toHaveText('Use an MP3, WAV or M4A sound file.', { timeout: 60_000 });
    // The renderer can fetch a stored sound without an account (the stream has none).
    const served = await page.request.get(`${process.env.E2E_API_URL ?? 'https://localhost:8000'}${String(src('snd')())}`);
    expect(served.headers()['content-type']).toMatch(/^audio\//);
  } finally { dropSetups(since); }
});

test('Uploads by API: what each file type gets back', async ({ page }) => {
  test.setTimeout(600_000);
  await signIn(page);
  const cases: Array<[file: string, status: number, expect: RegExp]> = [
    [media.png, 201, /"kind":"image"/], [media.svg, 201, /"kind":"image"/], [media.mp4, 201, /"kind":"video"/], [media.webm, 201, /"kind":"video"/],
    [media.mp3, 201, /"kind":"sound"/], [media.wav, 201, /"kind":"sound"/], [media.m4a, 201, /"kind":"sound"/],
    [media.movHevc, 400, /HEVC/], [media.mp4Over, 413, /up to 100 MB/], [media.imageOver, 413, /up to 8 MB/], [media.textAsPng, 400, /Use a PNG/],
    [media.pdf, 400, /Import slides from a PDF/], [media.pptx, 400, /Export the deck as a PDF/],
  ];
  for (const [f, status, re] of cases) {
    const r = await uploadFile(page, fileOf(f));
    expect(r.status, path.basename(f)).toBe(status);
    expect(JSON.stringify(r.body), path.basename(f)).toMatch(re);
  }
  const slides = await uploadFile(page, fileOf(media.pdf), '/api/setups/assets/slides');
  expect(slides.status).toBe(201);
  expect((slides.body.urls as string[]).length).toBe(3);
  const notPdf = await uploadFile(page, fileOf(media.pptx), '/api/setups/assets/slides');
  expect([notPdf.status, String(notPdf.body.message)]).toEqual([400, 'PowerPoint and Keynote files can’t be read here. Export the deck as a PDF first (File, Export, PDF) and import that.']);
});

const L = (id: string, type: string, name: string, p: Record<string, unknown> = {}, at: Record<string, number> = {}) => ({ id, type, name, x: 10, y: 10, w: 30, h: 20, ...at, props: p });

/** Changes a field in Properties and leaves it, so it saves as one undo step. */
async function field(page: Page, label: string, value: string): Promise<void> {
  // By role: a textarea's label text includes what is typed in it, so a label match stops matching after typing.
  const f = props(page).getByRole('textbox', { name: label, exact: true }).or(props(page).getByRole('spinbutton', { name: label, exact: true })).first();
  await f.fill(value, { timeout: 15_000 });
  await f.press('Tab', { timeout: 15_000 });
}
const select = (page: Page, label: string, value: string) => props(page).getByRole('combobox', { name: label, exact: true }).first().selectOption(value, { timeout: 15_000 });

test('Settings: every kind’s own fields change and are saved', async ({ page }) => {
  test.setTimeout(600_000);
  const since = Date.now();
  try {
    await signIn(page);
    const id = await makeSetup(page, 'E2E settings', [
      { id: 's1', name: 'Main', layers: [
        L('txt', 'text', 'Title'), L('shp', 'color', 'Box'), L('web', 'web', 'Page'), L('nest', 'scene', 'Overlay'),
        L('cd', 'widget', 'Countdown', { kind: 'countdown' }), L('ck', 'widget', 'Clock', { kind: 'clock' }), L('lt', 'widget', 'Lower', { kind: 'lowerThird' }),
        L('tk', 'widget', 'Ticker', { kind: 'ticker' }), L('gl', 'widget', 'Goal', { kind: 'goal', target: 100 }), L('cu', 'widget', 'Custom', { kind: 'custom' }),
        L('al', 'web', 'Alerts', { widget: 'alertbox' }), L('cam', 'camera', 'Cam'), L('mic', 'audio', 'Mic'), L('per', 'person', 'Guest box'),
        L('grd', 'grid', 'Everyone'), L('scr', 'screen', 'Share'), L('dsp', 'display', 'Game'), L('ss', 'slideshow', 'Deck'),
      ] },
      empty('s2', 'Frame'),
    ]);
    await openEditor(page, id);
    const get = (lid: string) => layersOf(id, 's1').find((l) => l.id === lid)!;
    // Devices first: the browser's camera and mic list.
    for (const [name, label] of [['Cam', 'Camera or capture card'], ['Mic', 'Microphone or audio input']] as const) {
      await pick(page, name);
      // The list shows once the browser has said which devices there are; Allow only if it asks.
      const box = props(page).getByRole('combobox', { name: label, exact: true });
      if (!(await box.waitFor({ timeout: 5_000 }).then(() => true, () => false))) await props(page).getByRole('button', { name: /^Allow / }).first().click();
      await expect(box.locator('option')).not.toHaveCount(1, { timeout: 20_000 });
      await box.selectOption({ index: 1 });
    }
    await pick(page, 'Title');
    await props(page).getByRole('textbox', { name: 'Text' }).fill('Hello stream');
    await props(page).getByRole('textbox', { name: 'Text' }).blur();
    await select(page, 'Align', 'center');
    await select(page, 'Weight', '800');
    await field(page, 'Size', '5');
    await pick(page, 'Box');
    await field(page, 'Outline width (px)', '12');
    await props(page).getByRole('radio', { name: 'Circle' }).click();
    await pick(page, 'Page');
    await field(page, 'Address', 'http://example.com');
    await expect(props(page).getByText('Use an address that starts with https://')).toBeVisible();
    await field(page, 'Address', 'https://example.com/');
    await pick(page, 'Overlay');
    await select(page, 'Scene to show', 's2');
    await pick(page, 'Countdown');
    await field(page, 'Title', 'Back in');
    await props(page).getByRole('button', { name: '5 min from now', exact: true }).click();
    await pick(page, 'Clock');
    await props(page).getByLabel('12-hour time').check();
    await pick(page, 'Lower');
    await field(page, 'Name', 'Grace Hopper');
    await pick(page, 'Ticker');
    await field(page, 'Message', 'Thanks for watching');
    await field(page, 'Seconds per pass', '30');
    await pick(page, 'Goal');
    await props(page).getByRole('button', { name: '+5', exact: true }).click();
    await pick(page, 'Custom');
    await field(page, 'HTML, CSS and JavaScript', '<b id="x">custom ok</b>');
    await pick(page, 'Alerts');
    await field(page, 'Address', 'https://streamlabs.com/alert-box/v3/e2e-not-a-real-token');
    await pick(page, 'Guest box');
    await select(page, 'Shows', 'guest-2');
    await pick(page, 'Everyone');
    await props(page).getByRole('radio', { name: /Spotlight/ }).click();
    await pick(page, 'Share');
    await select(page, 'Fit', 'cover');
    await pick(page, 'Game');
    await props(page).getByLabel('Include its sound').uncheck();
    await saved(page);
    const want: Array<[string, string, string | number | boolean]> = [
      ['txt', 'text', 'Hello stream'], ['txt', 'align', 'center'], ['txt', 'weight', 800], ['txt', 'size', 5], ['shp', 'strokeWidth', 12],
      ['web', 'url', 'https://example.com/'], ['nest', 'sceneId', 's2'], ['cd', 'title', 'Back in'], ['ck', 'hour12', true], ['lt', 'title', 'Grace Hopper'],
      ['tk', 'text', 'Thanks for watching'], ['tk', 'speed', 30], ['gl', 'current', 5], ['cu', 'html', '<b id="x">custom ok</b>'],
      ['al', 'url', 'https://streamlabs.com/alert-box/v3/e2e-not-a-real-token'], ['per', 'bind', 'guest-2'], ['grd', 'layout', 'spotlight'], ['scr', 'fit', 'cover'], ['dsp', 'audio', false],
    ];
    await expect.poll(() => want.filter(([lid, k, v]) => get(lid).props[k] !== v).map(([lid, k]) => `${lid}.${k}=${String(get(lid).props[k])}`), { timeout: 30_000 }).toEqual([]);
    expect(JSON.stringify(get('shp'))).toContain('"shape":"circle"');
    expect(String(get('cam').props.deviceId)).not.toBe('');
    expect(String(get('mic').props.deviceId)).not.toBe('');
    expect(Number(get('cd').props.until)).toBeGreaterThan(Date.now());
    // Drawn on the canvas as set.
    await expect(page.getByRole('main').locator('[data-layer="txt"]')).toContainText('Hello stream');
    await expect(page.getByRole('main').locator('[data-layer="lt"]')).toContainText('Grace Hopper');
    await expect(page.getByRole('main').locator('[data-layer="cu"] iframe')).toHaveCount(1);
    // The custom widget runs on the pack origin: Cue's host page frames the widget page (overlay-custom-html).
    await expect(page.getByRole('main').frameLocator('[data-layer="cu"] iframe').first().frameLocator('#pack').locator('#x')).toHaveText('custom ok', { timeout: 30_000 });
    await page.screenshot({ path: test.info().outputPath('settings.png') });
  } finally { dropSetups(since); }
});

test('Editing: move, resize, crop, rotate, hide, lock, duplicate, delete, undo, redo, reload', async ({ page }) => {
  test.setTimeout(400_000);
  const since = Date.now();
  try {
    await signIn(page);
    const id = await makeSetup(page, 'E2E editing', [{ id: 's1', name: 'Main', layers: [L('a', 'color', 'Box A', { color: '#FF6600' }, { x: 10, y: 10, w: 20, h: 20 }), L('b', 'text', 'Words', { text: 'Hi' }, { x: 50, y: 50, w: 30, h: 10 })] }]);
    await openEditor(page, id);
    const get = (lid: string): SLayer | undefined => layersOf(id, 's1').find((l) => l.id === lid);
    // Drag on the canvas moves it; the corner handle resizes it.
    const hit = page.getByRole('button', { name: 'Select Box A' });
    const box = (await hit.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 + 60, { steps: 8 });
    await page.mouse.up();
    await saved(page);
    await expect.poll(() => get('a')!.x).toBeGreaterThan(15);
    const moved = get('a')!;
    const handle = page.locator('span.pointer-events-auto.absolute.h-3').nth(4);
    const hb = (await handle.boundingBox())!;
    await page.mouse.move(hb.x + 6, hb.y + 6);
    await page.mouse.down();
    await page.mouse.move(hb.x + 90, hb.y + 50, { steps: 8 });
    await page.mouse.up();
    await saved(page);
    await expect.poll(() => get('a')!.w).toBeGreaterThan(moved.w + 2);
    // Exact numbers, rotation and crop from Properties.
    await field(page, 'X %', '12');
    await field(page, 'Rotation °', '15');
    await field(page, 'Top', '10');
    await field(page, 'Left', '5');
    await saved(page);
    await expect.poll(() => { const a = get('a')!; return [a.x, a.rotation, a.crop.t, a.crop.l]; }).toEqual([12, 15, 10, 5]);
    // Hide, lock, duplicate, delete from the Sources dock.
    const row = sources(page).getByRole('listitem').filter({ hasText: 'Words' });
    await row.hover();
    await row.getByRole('button', { name: 'Hide Words' }).click();
    await row.hover();
    await row.getByRole('button', { name: 'Lock Words' }).click();
    await saved(page);
    await expect.poll(() => [get('b')!.visible, get('b')!.locked]).toEqual([false, true]);
    await expect(page.getByRole('main').locator('[data-layer="b"]')).toHaveCount(0);
    await row.hover();
    await row.getByRole('button', { name: 'Duplicate Words' }).click();
    await saved(page);
    await expect.poll(() => layersOf(id, 's1').length).toBe(3);
    const rowA = sources(page).getByRole('listitem').filter({ hasText: 'Box A' });
    await rowA.hover();
    await rowA.getByRole('button', { name: 'Delete Box A' }).click();
    await saved(page);
    await expect.poll(() => get('a')).toBeUndefined();
    // Undo brings Box A back with its edits; redo removes it again; undo once more and reload.
    await page.locator('main').click({ position: { x: 4, y: 4 } });
    await page.keyboard.press('Control+z');
    await saved(page);
    await expect.poll(() => get('a')?.rotation).toBe(15);
    await page.keyboard.press('Control+Shift+z');
    await saved(page);
    await expect.poll(() => get('a')).toBeUndefined();
    await page.keyboard.press('Control+z');
    await saved(page);
    await page.reload();
    await expect(page.getByRole('button', { name: 'Select Box A' })).toBeVisible({ timeout: 120_000 });
    expect(get('a')!.crop).toEqual({ t: 10, r: 0, b: 0, l: 5 });
    await expect(sources(page).getByRole('button', { name: 'Words copy', exact: true })).toHaveCount(1);
    await expect(sources(page).getByRole('button', { name: 'Words', exact: true })).toHaveCount(1);
  } finally { dropSetups(since); }
});

test('Slides: a PDF becomes a deck, a PowerPoint file is refused with the way to export', async ({ page }) => {
  test.setTimeout(300_000);
  const since = Date.now();
  try {
    await signIn(page);
    const id = await makeSetup(page, 'E2E slides', [{ id: 's1', name: 'Main', layers: [L('ss', 'slideshow', 'Deck', {}, { x: 10, y: 10, w: 60, h: 60 })] }]);
    await openEditor(page, id);
    await pick(page, 'Deck');
    await choose(page, 'Import slides from a PDF', media.pptx);
    await expect(props(page).getByRole('status')).toHaveText(/Export the deck as a PDF first/, { timeout: 60_000 });
    await choose(page, 'Import slides from a PDF', media.pdf);
    await expect(props(page).getByRole('status')).toHaveText('Imported 3 slides.', { timeout: 120_000 });
    await saved(page);
    const deck = () => layersOf(id, 's1')[0];
    expect(String(deck().props.srcs).split('|')).toHaveLength(3);
    expect([deck().props.advance, deck().props.index]).toEqual(['click', 0]);
    await expect(props(page).getByText('Starts on slide 1 of 3')).toBeVisible();
    await props(page).getByRole('button', { name: 'Next slide' }).click();
    await saved(page);
    expect(deck().props.index).toBe(1);
    const shown = page.getByRole('main').locator('[data-layer="ss"] img');
    await expect(shown).toHaveAttribute('src', new RegExp(String(deck().props.srcs).split('|')[1].split('/').pop()!));
    await choose(page, 'Add more images', media.png);
    await expect.poll(() => String(deck().props.srcs).split('|').length, { timeout: 60_000 }).toBe(4);
    await page.screenshot({ path: test.info().outputPath('slides.png') });
  } finally { dropSetups(since); }
});

test('Live: the studio program and the stream renderer draw the sources, play the sound, and the host clicks through slides', async ({ page, browser }) => {
  test.setTimeout(600_000);
  const since = Date.now();
  resetSession();
  try {
    await signIn(page);
    const up = async (f: string, p?: string) => (await uploadFile(page, fileOf(f), p)).body;
    const slides = (await up(media.pdf, '/api/setups/assets/slides')).urls as string[];
    const logo = (await up(media.png)).url as string;
    const jingle = (await up(media.mp3)).url as string;
    const clip = (await up(media.mp4)).url as string;
    const id = await makeSetup(page, 'E2E live sources', [{ id: 'live1', name: 'Show', layers: [
      L('bg', 'color', 'Back', { color: '#0A0A0A' }, { x: 0, y: 0, w: 100, h: 100 }),
      L('deck', 'slideshow', 'Deck', { srcs: slides.join('|'), advance: 'click', index: 0, fit: 'contain' }, { x: 2, y: 2, w: 60, h: 60 }),
      L('logo', 'image', 'Logo', { src: logo }, { x: 85, y: 2, w: 12, h: 12 }),
      L('clip', 'video', 'Clip', { src: clip, muted: false, loop: true }, { x: 64, y: 30, w: 34, h: 30 }),
      { ...L('jingle', 'video', 'Jingle', { src: jingle, sound: true, muted: false, loop: true }), volume: 0.5 },
      L('title', 'text', 'Title', { text: 'Live from E2E', size: 4, color: '#FFFFFF' }, { x: 2, y: 70, w: 60, h: 12 }),
      L('lt', 'widget', 'Lower', { kind: 'lowerThird', title: 'Ada', subtitle: 'Host' }, { x: 64, y: 70, w: 34, h: 14 }),
    ] }]);
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{live:{setupId:ObjectId("${id}"),sceneId:"live1"}},$unset:{slides:1}})`);
    await hostEntersStudio(page);
    // The studio opens on People; the on-air design is in Stream view.
    await page.getByRole('radiogroup', { name: 'Stage shows' }).getByRole('radio', { name: 'Stream view' }).click({ timeout: 60_000 });
    // The program: the visible renderer around the on-air scene (the scene list's thumbnails draw it too, hidden).
    const program = page.locator('[data-layer="title"]').filter({ visible: true }).first().locator('xpath=ancestor::div[contains(@class,"aspect-video")][1]');
    await expect(program.locator('[data-layer="title"]')).toContainText('Live from E2E', { timeout: 60_000 });
    await expect(program.locator('[data-layer="lt"]')).toContainText('Ada');
    const slide = program.locator('[data-layer="deck"] img');
    await expect(slide).toHaveAttribute('src', new RegExp(slides[0].split('/').pop()!));
    // The sound file plays in the program (the host hears it) at the mixer's volume; the clip plays with its sound.
    await expect.poll(async () => (await mediaState(program)).find((m) => m.tag === 'audio' && !m.paused && m.time > 0.2 && !m.muted && Math.abs(m.volume - 0.5) < 0.01) !== undefined, { timeout: 30_000 }).toBe(true);
    await expect.poll(async () => (await mediaState(program)).find((m) => m.tag === 'video' && !m.paused && !m.muted) !== undefined, { timeout: 30_000 }).toBe(true);
    // Next and Previous under the program; a clicker's Page Down too. The server keeps the position.
    const controls = page.getByRole('group', { name: 'Deck slides' });
    await controls.getByRole('button', { name: 'Next slide' }).click();
    await expect(slide).toHaveAttribute('src', new RegExp(slides[1].split('/').pop()!));
    await page.keyboard.press('PageDown');
    await expect(slide).toHaveAttribute('src', new RegExp(slides[2].split('/').pop()!));
    await expect(controls).toContainText('3 / 3');
    expect(mongo(`print(db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}).slides.deck)`)).toBe('2');
    await page.screenshot({ path: test.info().outputPath('studio-program.png') });
    // The stream renderer (the page LiveKit egress records) shows the same slide and plays the same sound.
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 720 }, storageState: { cookies: [], origins: [] } });
    const egress = await ctx.newPage();
    await egress.goto(`/egress?url=${encodeURIComponent(LIVEKIT_WS)}&token=${await rendererToken(E2E.sessionId)}`);
    await expect(egress.locator('[data-layer="title"]')).toContainText('Live from E2E', { timeout: 60_000 });
    await expect(egress.locator('[data-layer="deck"] img')).toHaveAttribute('src', new RegExp(slides[2].split('/').pop()!));
    await expect.poll(async () => (await mediaState(egress.locator('main'))).filter((m) => !m.paused && !m.muted).map((m) => m.tag).sort().join(','), { timeout: 30_000 }).toBe('audio,video');
    await controls.getByRole('button', { name: 'Previous slide' }).click();
    await expect(egress.locator('[data-layer="deck"] img')).toHaveAttribute('src', new RegExp(slides[1].split('/').pop()!), { timeout: 20_000 });
    await egress.screenshot({ path: test.info().outputPath('egress.png') });
    await ctx.close();
  } finally {
    resetSession();
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$unset:{slides:1}})`);
    dropSetups(since);
  }
});
