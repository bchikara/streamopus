import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { signIn } from './support/helpers';
import { api, dragBy, editorUp, findVideoTake, onCanvas, playhead, redo, removeAssets, removeEditsNamed, saved, seek, selectRange, storedDoc, timeToX, undo, type StoredDoc } from './support/editor';

/**
 * Adding sources to an edit (components/tape/edit/overlays, timeline/Rows.tsx)
 * on a real two-person video take of the test account. The Add a source
 * dialog offers what can exist after a recording and nothing live-only; every
 * offered kind is added once; one is moved, resized, cropped and rotated on
 * the canvas and edited in its settings; trimmed and moved in the timeline;
 * cuts are made before, through and over it (it follows, shortens, hides and
 * returns); a video file is uploaded and stays on the editor's clock through
 * play, pause, seek and a cut; undo, redo and reload.
 * The edit is named "E2E overlays" and deleted at the end, with the upload.
 */

const NAME = 'E2E overlays';
const CLIP = path.join(__dirname, 'fixtures/short-clip.mp4');
const KINDS = ['Text', 'Image', 'Media file', 'Image slideshow', 'Shape', 'Browser source', 'Scene', 'Countdown', 'Clock', 'Lower third', 'Ticker', 'Goal bar', 'Custom widget'];
const LIVE_ONLY = ['Video capture', 'Screen or window', 'Game or desktop audio', 'Audio input', 'Person', 'Everyone on stage', 'Shared screen', 'Alert box', 'Chat box'];

const dialog = (page: Page) => page.locator('dialog[aria-label="Add a source"]');
const added = (page: Page) => page.getByTestId('edit-added');
const block = (page: Page, id: string) => page.locator(`[data-testid="edit-overlay-block"][data-overlay="${id}"]`);
const hit = (page: Page, id: string) => page.locator(`[data-testid="edit-overlay-handles"] [data-overlay="${id}"]`);
/** A block's box, scrolled into view first: with many overlays at once the lanes scroll. */
async function blockBox(page: Page, id: string) { await block(page, id).first().scrollIntoViewIfNeeded(); return (await block(page, id).first().boundingBox())!; }
const byName = (doc: StoredDoc, name: string) => doc.overlays.find((o) => o.layer.name === name)!;

async function add(page: Page, label: string): Promise<void> {
  await page.getByRole('toolbar', { name: 'Timeline tools' }).getByRole('button', { name: 'Add' }).click();
  await dialog(page).getByRole('button', { name: new RegExp(`^${label}`) }).first().click();
  await dialog(page).getByRole('button', { name: 'Add source' }).click();
  await expect(dialog(page)).toBeHidden();
}

type Slip = { t: number; errors: number[] };
/** Samples the added videos' slip from the editor's clock (ms) every frame for `ms`. */
const watch = (page: Page, ms: number): Promise<Slip[]> => page.evaluate(async (span) => {
  const w = window as unknown as { __cuePlayer: { time: number }; __cueOverlays: () => Array<{ error: number }> };
  const out: Array<{ t: number; errors: number[] }> = [];
  const t0 = performance.now();
  while (performance.now() - t0 < span) { out.push({ t: w.__cuePlayer.time, errors: w.__cueOverlays().map((x) => x.error * 1000) }); await new Promise((r) => requestAnimationFrame(r)); }
  return out;
}, ms);
const worst = (samples: Slip[]) => Math.max(0, ...samples.flatMap((s) => s.errors.map(Math.abs)));

test('editor overlays: the dialog, every kind, canvas and timeline editing, cuts, a video on the clock, undo, reload', async ({ page }) => {
  test.setTimeout(600_000);
  await page.setViewportSize({ width: 1280, height: 860 });
  await signIn(page);
  const takeId = findVideoTake();
  test.skip(!takeId, 'the test account has no two-person video take (run recording.spec.ts first)');
  await removeEditsNamed(page, takeId, NAME);
  const made = await api(page, 'POST', '/api/edits', { recordingId: takeId, name: NAME });
  expect(made.status).toBe(201);
  const id = made.body!.edit!.id;
  const length = made.body!.edit!.doc.clips[0].end;
  const uploads: string[] = [];
  const errors: string[] = [];
  const measured: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${m.text().slice(0, 400)} ${m.location().url.slice(0, 200)}`); });
  page.on('pageerror', (e) => errors.push(`pageerror ${e.message.slice(0, 400)}`));
  page.on('response', (r) => { if (r.status() >= 400) errors.push(`${r.status()} ${r.request().method()} ${r.url().slice(0, 200)}`); });
  try {
    await page.goto(`/dashboard/edit/${id}`);
    await editorUp(page);

    // The dialog: the scene editor's own, without what only exists live; no empty groups or tabs.
    await page.getByRole('toolbar', { name: 'Timeline tools' }).getByRole('button', { name: 'Add' }).click();
    await expect(dialog(page)).toBeVisible();
    for (const label of LIVE_ONLY) await expect(dialog(page).getByRole('button', { name: new RegExp(`^${label}`) })).toHaveCount(0);
    for (const label of KINDS) await expect(dialog(page).getByRole('button', { name: new RegExp(`^${label}`) }).first()).toBeVisible();
    const headings = await dialog(page).locator('section h3').allInnerTexts();
    expect(headings).toEqual(['Essentials', 'Capture', 'Media', 'Scenes', 'Cue widgets']);
    for (const tab of ['Capture', 'Media', 'Widgets']) { await dialog(page).getByRole('tab', { name: tab }).click(); expect(await dialog(page).locator('section button').count()).toBeGreaterThan(0); }
    await page.screenshot({ path: test.info().outputPath('overlays-dialog.png') });
    await dialog(page).getByRole('button', { name: 'Close' }).click();

    // Every offered kind once, each at its own second: it lands at the playhead for 5 s, in take time.
    for (const [i, label] of KINDS.entries()) {
      await seek(page, 1 + i);
      await add(page, label);
      await expect(added(page)).toHaveCount(i + 1);
    }
    await saved(page);
    let doc = await storedDoc(page, id);
    expect(doc.overlays).toHaveLength(KINDS.length);
    expect(doc.overlays.map((o) => o.start)).toEqual(KINDS.map((_, i) => 1 + i));
    expect(doc.overlays.every((o, i) => Math.abs(o.end - Math.min(length, 6 + i)) < 0.06)).toBe(true);
    expect(new Set(doc.overlays.map((o) => `${o.layer.type}:${String(o.layer.props.kind ?? '')}`)).size).toBe(KINDS.length);
    await expect(page.getByTestId('edit-overlay-block')).toHaveCount(KINDS.length);
    await seek(page, 9.5);
    await page.screenshot({ path: test.info().outputPath('overlays-all-kinds.png') });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    // The text on the canvas: move, resize, crop (Alt), rotate. Each is one named undo step.
    const text = byName(doc, 'Text');
    await seek(page, 3);
    await added(page).filter({ hasText: 'Text' }).click();
    const canvas = (await page.locator('[data-canvas]').boundingBox())!;
    const centre = async () => { const b = (await hit(page, text.id).boundingBox())!; return { x: b.x + b.width / 2, y: b.y + b.height / 2, b }; };
    await dragBy(page, await centre(), -0.1 * canvas.width, -0.3 * canvas.height, ['Meta']);
    await expect(page.getByRole('button', { name: 'Undo Moved Text' })).toBeEnabled();
    let c = await centre();
    await dragBy(page, { x: c.b.x + c.b.width, y: c.b.y + c.b.height }, 0.1 * canvas.width, 0.1 * canvas.height, ['Meta']);
    await expect(page.getByRole('button', { name: 'Undo Resized Text' })).toBeEnabled();
    c = await centre();
    await dragBy(page, { x: c.b.x + c.b.width, y: c.y }, -0.1 * canvas.width, 0, ['Alt']);
    await expect(page.getByRole('button', { name: 'Undo Cropped Text' })).toBeEnabled();
    c = await centre();
    const knob = (await page.locator('[data-handle="rotate"]').boundingBox())!;
    await dragBy(page, { x: knob.x + knob.width / 2, y: knob.y + knob.height / 2 }, c.b.height + 40, c.b.height / 2 + 40);
    await expect(page.getByRole('button', { name: 'Undo Rotated Text' })).toBeEnabled();
    await saved(page);
    const moved = byName(await storedDoc(page, id), 'Text').layer;
    expect(moved.x).toBeCloseTo(text.layer.x - 10, 0);
    expect(moved.y).toBeCloseTo(text.layer.y - 30, 0);
    expect(moved.h).toBeCloseTo(text.layer.h + 10, 0);
    expect(moved.crop.r).toBeGreaterThan(5);
    expect(Math.abs(moved.rotation)).toBeGreaterThan(20);
    // Its settings are the scene editor's fields; typing shows on the canvas at once.
    const inspector = page.getByTestId('edit-overlay-inspector');
    await inspector.locator('textarea').first().fill('Hello from the edit');
    await expect(page.getByTestId('edit-overlays').getByText('Hello from the edit')).toBeVisible();
    await inspector.getByLabel('Name').click();
    await inspector.getByRole('spinbutton', { name: 'Rotation °' }).fill('0');
    await inspector.getByRole('spinbutton', { name: 'Rotation °' }).press('Enter');
    await page.screenshot({ path: test.info().outputPath('overlays-canvas.png') });

    // In the timeline: drag its end to trim, drag it to move. Stored in take time.
    let t = await timeToX(page);
    let box = await blockBox(page, text.id);
    await dragBy(page, { x: box.x + box.width - 3, y: box.y + box.height / 2 }, -2 * t.pps, 0, ['Meta']);
    await expect(page.getByRole('button', { name: 'Undo Trimmed Text' })).toBeEnabled();
    box = await blockBox(page, text.id);
    await dragBy(page, { x: box.x + box.width / 2, y: box.y + box.height / 2 }, 5 * t.pps, 0, ['Meta']);
    await expect(page.getByRole('button', { name: 'Undo Moved Text' })).toBeEnabled();
    await saved(page);
    doc = await storedDoc(page, id);
    const placed = byName(doc, 'Text');
    expect(placed.start).toBeCloseTo(6, 0);
    expect(placed.end - placed.start).toBeCloseTo(3, 0);
    await expect(page.getByTestId('edit-overlay-times')).toContainText('It stays on this part of the take');

    // A cut before it: it follows its content (2 s earlier), unchanged in take time.
    const before = await blockBox(page, text.id);
    await selectRange(page, 2, 4);
    await page.keyboard.press('Delete');
    await expect(page.getByTestId('edit-cut')).toHaveCount(1);
    t = await timeToX(page);
    const after = await blockBox(page, text.id);
    expect(after.x).toBeLessThan(before.x - 1);
    expect(after.width / t.pps).toBeCloseTo(placed.end - placed.start, 0);
    await saved(page);
    expect(byName(await storedDoc(page, id), 'Text').start).toBe(placed.start);
    await seek(page, placed.start - 2 + 0.5);
    await expect(hit(page, text.id)).toBeVisible();
    await seek(page, placed.start - 2 - 0.5);
    await expect(hit(page, text.id)).toHaveCount(0);
    // A cut through its start: it is shorter. A cut over all of it: hidden, listed as cut, and back on undo.
    await selectRange(page, placed.start - 3, placed.start - 1);
    await page.keyboard.press('Delete');
    t = await timeToX(page);
    expect((await blockBox(page, text.id)).width / t.pps).toBeCloseTo(placed.end - placed.start - 1, 0);
    const left = await blockBox(page, text.id);
    const shownFrom = (left.x - t.x(0)) / t.pps;
    await selectRange(page, shownFrom - 0.5, shownFrom + left.width / t.pps + 0.5);
    await page.keyboard.press('Delete');
    await expect(block(page, text.id)).toHaveCount(0);
    await added(page).filter({ hasText: 'Text' }).click();
    await expect(page.getByTestId('edit-overlay-hidden')).toBeVisible();
    await expect(added(page).filter({ hasText: 'Text' })).toContainText('Cut');
    await page.screenshot({ path: test.info().outputPath('overlays-hidden-by-cut.png') });
    await undo(page);
    await expect(block(page, text.id)).toHaveCount(1);
    await undo(page);
    await undo(page);
    await expect(page.getByTestId('edit-cut')).toHaveCount(0);
    await redo(page);
    await expect(page.getByTestId('edit-cut')).toHaveCount(1);
    await undo(page);

    // A video file: uploaded in its settings, it takes its own length and follows the editor's clock.
    const video = byName(doc, 'Media file');
    await added(page).filter({ hasText: 'Media file' }).click();
    await page.getByTestId('edit-overlay-inspector').locator('input[type=file]').setInputFiles(CLIP);
    await expect(page.getByRole('button', { name: 'Undo Fitted Media file to its length' })).toBeEnabled({ timeout: 90_000 });
    await saved(page);
    doc = await storedDoc(page, id);
    uploads.push(String(byName(doc, 'Media file').layer.props.src));
    expect(uploads[0]).toMatch(/^\/api\/setups\/assets\//);
    expect(byName(doc, 'Media file').end - video.start).toBeCloseTo(3, 0);
    await expect.poll(() => page.evaluate(() => { const v = document.querySelector<HTMLVideoElement>('[data-testid="edit-overlays"] video'); return v ? v.readyState : -1; }), { timeout: 60_000 }).toBeGreaterThanOrEqual(2);
    // Paused and seeked: the video shows the frame for that moment.
    await seek(page, video.start + 1.2);
    await expect.poll(async () => worst(await watch(page, 200)), { timeout: 15_000 }).toBeLessThan(60);
    measured.push(`paused after a seek: worst ${worst(await watch(page, 300)).toFixed(0)} ms`);
    // Playing: it stays within a few frames of the clock; paused again: it stops with it.
    await seek(page, video.start + 0.2);
    await page.waitForTimeout(500);
    await page.keyboard.press('Space');
    const playing = await watch(page, 2200);
    await page.keyboard.press('Space');
    const settled = playing.filter((s) => s.t > video.start + 0.9 && s.t < video.start + 2.8);
    expect(settled.length).toBeGreaterThan(20);
    test.info().annotations.push({ type: 'overlay video slip while playing (ms, worst after 0.7 s)', description: worst(settled).toFixed(0) });
    const slips = settled.flatMap((x) => x.errors.map(Math.abs));
    measured.push(`playing: worst ${worst(settled).toFixed(0)} ms, mean ${(slips.reduce((a, b) => a + b, 0) / slips.length).toFixed(0)} ms over ${settled.length} frames; first 0.7 s worst ${worst(playing.filter((x) => x.t <= video.start + 0.9)).toFixed(0)} ms`);
    expect(worst(settled)).toBeLessThan(150);
    // It stops with the clock, on the next frame.
    await expect.poll(() => page.evaluate(() => document.querySelector<HTMLVideoElement>('[data-testid="edit-overlays"] video')?.paused ?? true)).toBe(true);
    // A cut under it: the video carries on from where it was, it does not jump or restart.
    await selectRange(page, video.start + 1, video.start + 2);
    await page.keyboard.press('Delete');
    await seek(page, video.start + 1.4);
    await expect.poll(async () => worst(await watch(page, 200)), { timeout: 15_000 }).toBeLessThan(60);
    measured.push(`paused after a cut under it and a seek: worst ${worst(await watch(page, 300)).toFixed(0)} ms`);
    const at = await page.evaluate(() => document.querySelector<HTMLVideoElement>('[data-testid="edit-overlays"] video')?.currentTime ?? -1);
    expect(at).toBeCloseTo(1.4, 1);
    await undo(page);
    expect(await playhead(page)).toBeGreaterThan(0);

    // Whole edit, order, duplicate, copy and paste, delete.
    await added(page).filter({ has: page.getByText('Image', { exact: true }) }).click();
    await page.getByLabel('Show for the whole edit').check();
    await saved(page);
    const logo = (await storedDoc(page, id)).overlays.find((o) => o.layer.type === 'image')!;
    expect(logo.start).toBe(0);
    expect(logo.end).toBeCloseTo(length, 1);
    await page.getByRole('button', { name: 'Bring forward' }).click();
    await expect(page.getByRole('button', { name: /^Undo Moved .* forward$/ })).toBeEnabled();
    await page.getByRole('button', { name: 'Duplicate', exact: true }).click();
    await expect(added(page)).toHaveCount(KINDS.length + 1);
    await page.keyboard.press('ControlOrMeta+c');
    await seek(page, 12);
    await page.keyboard.press('ControlOrMeta+v');
    await expect(added(page)).toHaveCount(KINDS.length + 2);
    await page.keyboard.press('Delete');
    await expect(added(page)).toHaveCount(KINDS.length + 1);
    await undo(page);
    await expect(added(page)).toHaveCount(KINDS.length + 2);
    await redo(page);

    // The canvas shape: overlays are re-placed for it and stay on the canvas.
    await page.getByRole('radio', { name: '9:16' }).click();
    await seek(page, 9.5);
    await page.waitForTimeout(300);
    await page.screenshot({ path: test.info().outputPath('overlays-portrait.png') });
    const tall = await onCanvas(page, '[data-testid="edit-overlay-handles"] [data-overlay]');
    expect(tall.length).toBeGreaterThan(3);
    await undo(page);

    // Reload: everything was saved.
    await saved(page);
    const kept = await storedDoc(page, id);
    await page.reload();
    await editorUp(page);
    await page.getByRole('tab', { name: 'Added' }).click();
    await expect(added(page)).toHaveCount(kept.overlays.length);
    expect(kept.overlays.length).toBe(KINDS.length + 1);
    expect(byName(kept, 'Text').layer.props.text).toBe('Hello from the edit');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  } finally {
    if (process.env.E2E_ERRORS_OUT) fs.writeFileSync(process.env.E2E_ERRORS_OUT, [...measured, ...errors].join('\n'));
    removeAssets(uploads);
    await api(page, 'DELETE', `/api/edits/${id}`);
  }
});
