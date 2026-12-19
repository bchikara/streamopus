import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { mongo, signIn } from './support/helpers';
import { api, editorUp, findVideoTake, removeEditsNamed, saved, seek, storedDoc, type StoredLayer } from './support/editor';

/**
 * Title templates (lib/edit/titles.ts, components/tape/edit/titles/,
 * components/stage/TitleView.tsx) on the test account's two-person take.
 * Titles tab: opening title (from the take name), a lower third for the
 * first person (their name, at the playhead: this take has no transcript),
 * its role changed in the inspector, chapter cards from the take's chapters
 * (set for the test, the one at 0:00 skipped under the opening title), a
 * quote and an end card. Screenshots of every template on 16:9, 1:1 and
 * 9:16; on 9:16 every title sits inside the phone-safe area; reload; export
 * 720p and read the frames where each title should be.
 * Screenshots go to E2E_TITLE_SHOTS (or the test's output folder). The edit,
 * its export, the test chapters and the frames are deleted at the end.
 */

const NAME = 'E2E titles';
const RENDER_MS = 480_000;
const BACKDROP = '#203040';
const SAFE_9x16 = { top: 13, bottom: 25, side: 5 };
type Raw = Record<string, unknown>;
type Overlay = { id: string; start: number; end: number; layer: StoredLayer };

const backdrop = (end: number) => ({ id: 'bg', start: 0, end, layer: { id: 'bg', type: 'color', name: 'Backdrop', x: 0, y: 0, w: 100, h: 100, rotation: 0, crop: { t: 0, r: 0, b: 0, l: 0 }, opacity: 1, radius: 0, visible: true, locked: false, props: { color: BACKDROP } as Raw } });

const exportsOf = async (page: Page, editId: string): Promise<Array<{ id: string; status: string }>> => ((await api(page, 'GET', `/api/edits/${editId}/exports`)).body as unknown as { exports: Array<{ id: string; status: string }> }).exports;

async function cleanUp(page: Page, takeId: string): Promise<void> {
  const list = await api(page, 'GET', `/api/edits?recordingId=${takeId}`);
  for (const e of list.body?.edits ?? []) {
    if (!e.name.startsWith(NAME)) continue;
    for (const x of await exportsOf(page, e.id).catch(() => [])) await api(page, 'DELETE', `/api/exports/${x.id}`);
  }
  await removeEditsNamed(page, takeId, NAME);
}

/** Counts of pixel kinds in a box (canvas %) of one frame of a WxH video. */
function pixels(file: string, frame: number, size: { w: number; h: number }, box: { x: number; y: number; w: number; h: number }) {
  const px = { x: Math.round((box.x / 100) * size.w), y: Math.round((box.y / 100) * size.h), w: Math.max(2, Math.round((box.w / 100) * size.w)), h: Math.max(2, Math.round((box.h / 100) * size.h)) };
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', `select=eq(n\\,${frame}),crop=${px.w}:${px.h}:${px.x}:${px.y}`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 64 << 20 });
  const n = raw.length / 3;
  const c = { backdrop: 0, dark: 0, lime: 0, white: 0 };
  for (let i = 0; i < raw.length; i += 3) {
    const [r, g, b] = [raw[i], raw[i + 1], raw[i + 2]];
    if (Math.abs(r - 32) < 14 && Math.abs(g - 48) < 14 && Math.abs(b - 64) < 14) c.backdrop++;
    else if (r < 45 && g < 45 && b < 55) c.dark++;
    else if (r > 150 && g > 190 && b < 110) c.lime++;
    else if (r > 200 && g > 200 && b > 200) c.white++;
  }
  return { backdrop: c.backdrop / n, dark: c.dark / n, lime: c.lime / n, white: c.white / n };
}

async function showAt(page: Page, t: number): Promise<void> {
  await seek(page, t);
  await page.waitForFunction((at) => Math.abs((window as unknown as { __cuePlayer: { time: number } }).__cuePlayer.time - at) < 1e-6, t);
  await page.evaluate(() => document.fonts.ready.then(() => new Promise<void>((r) => { requestAnimationFrame(() => requestAnimationFrame(() => r())); })));
  await page.waitForTimeout(150);
}

const titlesTab = (page: Page) => page.getByRole('tab', { name: 'Titles' }).click();
const titleOf = (doc: { overlays: Overlay[] }, look: string) => doc.overlays.find((o) => o.layer.props.kind === 'title' && o.layer.props.look === look);
const inside = (l: StoredLayer, s: typeof SAFE_9x16) => l.x >= s.side - 0.01 && l.y >= s.top - 0.01 && l.x + l.w <= 100 - s.side + 0.01 && l.y + l.h <= 100 - s.bottom + 0.01;
const full = (l: StoredLayer) => l.x <= 1 && l.y <= 1 && l.w >= 98 && l.h >= 98;

/** Adds every template through the Titles tab; returns the times to look at each one. */
async function addTitles(page: Page, person: string): Promise<void> {
  await titlesTab(page);
  await expect(page.getByTestId('titles-panel')).toBeVisible();
  await page.locator('[data-testid="title-template"][data-look="opening"]').click();
  await expect(page.getByTestId('title-fields')).toBeVisible();
  // A lower third for the first person, at the playhead, then their role typed.
  await seek(page, 4.5);
  await titlesTab(page);
  await page.getByTestId('title-person').filter({ hasText: person }).click();
  await expect(page.getByTestId('title-fields').getByLabel('Name')).toHaveValue(person);
  const role = page.getByTestId('title-fields').getByLabel('Role or second line');
  await role.fill('Producer at E2E');
  await role.blur();
  await titlesTab(page);
  await page.getByTestId('title-chapters').click();
  await seek(page, 13.2);
  await page.locator('[data-testid="title-template"][data-look="quote"]').click();
  await titlesTab(page);
  await page.locator('[data-testid="title-template"][data-look="end"]').click();
  await saved(page);
}

/** One screenshot of the canvas per template, at a moment after its entry. */
async function shots(page: Page, dir: string, format: string, at: Record<string, number>): Promise<void> {
  await page.keyboard.press('Escape');
  for (const [look, t] of Object.entries(at)) {
    await showAt(page, t);
    await page.locator('[data-canvas]').first().screenshot({ path: path.join(dir, `title-${look}-${format}.png`) });
  }
}

test('titles: add from the Titles tab, edit, 9:16 safe area, reload, export 720p frames', async ({ page }) => {
  test.setTimeout(900_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const pageErrors: string[] = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') pageErrors.push(`${m.text()} ${m.location().url}`); });
  await signIn(page);
  const takeId = findVideoTake();
  test.skip(!takeId, 'the test account has no two-person video take (run recording.spec.ts first)');
  await cleanUp(page, takeId);
  const hadChapters = mongo(`print(db.chaptersets.countDocuments({recordingId:ObjectId("${takeId}")}))`) !== '0';
  test.skip(hadChapters, 'the test take already has chapters; this spec sets its own and would replace them');
  const made = await api(page, 'POST', '/api/edits', { recordingId: takeId, name: NAME });
  expect(made.status).toBe(201);
  const id = made.body!.edit!.id;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-titles-'));
  const shotDir = process.env.E2E_TITLE_SHOTS ?? test.info().outputPath('shots');
  fs.mkdirSync(shotDir, { recursive: true });
  try {
    const edit = (await api(page, 'GET', `/api/edits/${id}`)).body as unknown as { edit: { rev: number; doc: Raw }; source: { duration: number; title: string; people: Array<{ name: string }> } };
    const total = Math.min(22, Math.floor(edit.source.duration * 10) / 10);
    expect(total).toBeGreaterThan(20);
    const put = await api(page, 'PUT', `/api/edits/${id}`, { doc: { ...edit.edit.doc, format: 'landscape', clips: [{ id: 'k0', start: 0, end: total }], overlays: [backdrop(total)] }, rev: edit.edit.rev });
    expect(put.status).toBe(200);
    expect((await api(page, 'PUT', `/api/recordings/${takeId}/chapters`, { chapters: [{ start: 0, title: 'Welcome' }, { start: 10, title: 'The big idea' }] })).status).toBe(200);
    const person = edit.source.people[0].name;
    const nameTag = mongo(`const u=db.users.findOne({email:"e2e-host@test.local"})._id; const s=db.setups.findOne({userId:u,isDefault:true}); const b=s&&s.brandId?db.brands.findOne({_id:s.brandId}):null; print(b?b.nameTag:"bar")`);

    await page.goto(`/dashboard/edit/${id}`);
    await editorUp(page);
    await addTitles(page, person);
    const doc = (await storedDoc(page, id)) as unknown as { overlays: Overlay[] };
    const [opening, lower, chapter, quote, end] = ['opening', 'lower', 'chapter', 'quote', 'end'].map((l) => titleOf(doc, l));
    expect(opening?.start).toBe(0);
    expect(opening?.layer.props.title).toBe(edit.source.title);
    expect(lower?.start).toBeCloseTo(4.5, 2);
    expect(lower?.layer.props.title).toBe(person);
    expect(lower?.layer.props.subtitle).toBe('Producer at E2E');
    expect(doc.overlays.filter((o) => o.layer.props.look === 'chapter').length).toBe(1); // 0:00 sits under the opening title
    expect(chapter?.start).toBeCloseTo(10, 1);
    expect(chapter?.layer.props.title).toBe('The big idea');
    expect(chapter?.layer.props.text).toBe('Chapter 2');
    expect(quote?.start).toBeCloseTo(13.2, 2);
    expect(end?.end).toBeCloseTo(total, 1);
    expect(lower?.layer.props.accent).toBe('@accent'); // brand tokens, resolved when drawn

    // Every template on every canvas, for the report; 9:16 last (the export's canvas).
    const at = { opening: 2, lower: 7, chapter: 11.5, quote: 14.8, end: 20 };
    await shots(page, shotDir, '16x9', at);
    for (const [label, file] of [['1:1', '1x1'], ['9:16', '9x16']]) {
      await page.getByRole('radio', { name: label }).click();
      await saved(page);
      await shots(page, shotDir, file, at);
    }
    const portrait = (await storedDoc(page, id)) as unknown as { format: string; overlays: Overlay[] };
    expect(portrait.format).toBe('portrait');
    for (const o of portrait.overlays.filter((x) => x.layer.props.kind === 'title')) {
      expect(full(o.layer) || inside(o.layer, SAFE_9x16), `${o.layer.props.look} inside the 9:16 safe area: ${JSON.stringify([o.layer.x, o.layer.y, o.layer.w, o.layer.h])}`).toBe(true);
    }
    // The drawn lower third too (canvas box vs layer box in the preview).
    await showAt(page, 7);
    const lowerP = titleOf(portrait, 'lower')!;
    const drawn = await page.evaluate((lid) => {
      const c = document.querySelector('[data-canvas]')!.getBoundingClientRect();
      const l = document.querySelector(`[data-testid="edit-overlays"] [data-layer="${lid}"]`)!.getBoundingClientRect();
      return { top: ((l.top - c.top) / c.height) * 100, bottom: ((l.bottom - c.top) / c.height) * 100, left: ((l.left - c.left) / c.width) * 100, right: ((l.right - c.left) / c.width) * 100 };
    }, lowerP.layer.id);
    expect(drawn.top).toBeGreaterThanOrEqual(SAFE_9x16.top - 0.5);
    expect(drawn.bottom).toBeLessThanOrEqual(100 - SAFE_9x16.bottom + 0.5);
    expect(drawn.left).toBeGreaterThanOrEqual(SAFE_9x16.side - 0.5);

    // Reload: everything stays.
    await page.reload();
    await editorUp(page);
    await page.getByRole('tab', { name: 'Added' }).click();
    await page.getByTestId('edit-added').filter({ hasText: 'Lower third' }).first().click();
    await expect(page.getByTestId('title-fields').getByLabel('Role or second line')).toHaveValue('Producer at E2E');
    process.stdout.write(`\n[titles] page errors in the editor: ${pageErrors.length ? pageErrors.slice(0, 5).join(' | ') : 'none'}\n`);

    // Export 720p (9:16 -> 720x1280) and read each title where it should be.
    const t0 = Date.now();
    const ex = await api(page, 'POST', `/api/edits/${id}/exports`, { kind: 'video', resolution: '720p' });
    expect(ex.status).toBeLessThan(300);
    await expect.poll(async () => (await exportsOf(page, id))[0]?.status, { timeout: RENDER_MS, intervals: [1000] }).toBe('ready');
    const [row] = await exportsOf(page, id);
    const links = (await api(page, 'GET', `/api/exports/${row.id}/download`)).body as unknown as { files: Array<{ url: string }> };
    const video = path.join(dir, 'titles.mp4');
    fs.writeFileSync(video, await (await page.request.get(links.files[0].url)).body());
    const size = { w: 720, h: 1280 };
    const probe = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', video], { encoding: 'utf8' }).trim();
    expect(probe.split('\n')[0]).toBe('720,1280');
    const f = (t: number) => Math.round(t * 30);
    const whole = { x: 0, y: 0, w: 100, h: 100 };
    const box = (o: Overlay | undefined) => ({ x: o!.layer.x, y: o!.layer.y, w: o!.layer.w, h: o!.layer.h });
    const read = {
      opening: pixels(video, f(2), size, whole), gap: pixels(video, f(4.25), size, whole), lower: pixels(video, f(7), size, box(lowerP)),
      lowerAbove: pixels(video, f(7), size, { ...box(lowerP), y: lowerP.layer.y - lowerP.layer.h - 2 }), chapter: pixels(video, f(11.5), size, whole),
      quote: pixels(video, f(14.8), size, box(titleOf(portrait, 'quote'))), end: pixels(video, f(20), size, whole),
    };
    process.stdout.write(`\n[titles] export ${((Date.now() - t0) / 1000).toFixed(1)} s for ${total} s at 720x1280; pixel shares ${JSON.stringify(read, (_k, v: unknown) => (typeof v === 'number' ? Number(v.toFixed(3)) : v))}\n`);
    expect(read.opening.backdrop).toBeLessThan(0.02); // the card covers the frame in the brand background
    expect(read.opening.dark).toBeGreaterThan(0.6);
    expect(read.opening.white).toBeGreaterThan(0.005); // the title's letters
    expect(read.gap.backdrop).toBeGreaterThan(0.95); // nothing between the opening and the lower third
    // The lower third follows the brand kit's name tag style: 'minimal' draws no box, the others a box in the brand background.
    if (nameTag === 'minimal') expect(read.lower.backdrop).toBeGreaterThan(0.5); else expect(read.lower.dark).toBeGreaterThan(0.5);
    expect(read.lower.white).toBeGreaterThan(0.02); // name and role
    expect(read.lower.lime).toBeGreaterThan(0.001); // the accent stripe or underline
    expect(read.lowerAbove.backdrop).toBeGreaterThan(0.95);
    expect(read.chapter.backdrop).toBeLessThan(0.02);
    expect(read.chapter.lime).toBeGreaterThan(0.001); // "CHAPTER 2" and the accent line
    expect(read.quote.dark).toBeGreaterThan(0.4);
    expect(read.quote.lime).toBeGreaterThan(0.005); // the quote mark and who said it
    expect(read.end.lime).toBeGreaterThan(0.01); // the subscribe button
    expect(read.end.backdrop).toBeLessThan(0.02);
  } finally {
    await cleanUp(page, takeId).catch(() => mongo(`const e=db.edits.find({name:/^${NAME}/}).toArray().map(x=>x._id); db.editversions.deleteMany({editId:{$in:e}}); db.edits.deleteMany({_id:{$in:e}})`));
    mongo(`db.chaptersets.deleteMany({recordingId:ObjectId("${takeId}")})`);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
