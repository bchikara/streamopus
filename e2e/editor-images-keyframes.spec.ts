import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { endCardSec, signIn } from './support/helpers';
import { API, api, editorUp, saved, seek, storedDoc } from './support/editor';
import { eased, imageView, placement, type ImageLook } from '../frontend/lib/edit/keyframes';

/**
 * Pictures as clips with Ken Burns, and keyframes on an added source (lib/edit/images.ts, lib/edit/keyframes.ts,
 * lib/edit/overlayKeys.ts; components/tape/edit/images/, overlays/Keyframes.tsx, timeline/KeyDiamonds.tsx;
 * export services/export/stillGraph.ts and planOverlays.ts).
 * 1. A new show with one short video take (green, 6 s) and an edit of it. From the editor's Media panel, Add
 *    files with a 1600x1200 PNG (grey, a red marker square at 400,300): its row says Picture, 1600 x 1200.
 *    At the playhead (2 s) inserts a 5 s image clip (badge "Image"); the edit is 11 s.
 * 2. Image panel: Fill, Ken Burns on (the badge says Ken Burns), Set start and end shows the boxes; dragging
 *    the Start box moves the start framing (stored); Done. The preview's picture moves between the clip's
 *    first and last moment and is still outside it.
 * 3. Drag the clip's end on the timeline: it gets longer, like a freeze frame. Undo.
 * 4. A lime text source over the take; in Added: Add keyframe at 0.5 s; at 1.5 s drag it on the canvas, which
 *    adds a second keyframe; two diamonds on its block; easing Ease in and out on the first. Reload: all kept.
 * 5. Export 720p: 11 s; inside the image clip the red marker is where the preview's maths puts it (within
 *    3 px) at its first, middle and last frame; the lime text is at its first keyframe's place before 0.5 s,
 *    half way (eased) at 1 s, at the second place after 1.5 s.
 * Everything is made in a new show "E2E images ..." and deleted at the end.
 */

const SHOW = `E2E images ${Date.now()}`;
const RENDER_MS = 480_000;
let WORK = '';

function makeVideo(file: string): void {
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x30A030:s=320x240:r=30', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', '6',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-g', '15', '-c:a', 'aac', '-shortest', file]);
}
function makePicture(file: string): void {
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x808080:s=1600x1200:d=1', '-frames:v', '1', '-vf', 'drawbox=x=380:y=280:w=40:h=40:color=0xFF0000:t=fill', file]);
}

async function upload(page: Page, file: string, showId: string): Promise<void> {
  const b64 = fs.readFileSync(file).toString('base64');
  const status = await page.evaluate(async ([data, name, show, base]) => {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const form = new FormData();
    form.append('file', new Blob([bytes], { type: 'video/mp4' }), name);
    form.append('projectId', show);
    form.append('name', name);
    const token = localStorage.getItem('token');
    const r = await fetch(`${base}/api/upload`, { method: 'POST', credentials: 'include', headers: token ? { Authorization: `Bearer ${token}` } : {}, body: form });
    return r.status;
  }, [b64, path.basename(file), showId, API] as const);
  expect(status).toBeLessThan(300);
}

/** Centre of the red marker in one frame of a 1280x720 file, or null. */
function redAt(file: string, frame: number): { x: number; y: number } | null {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', `select=eq(n\\,${frame})`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 64 << 20 });
  let sx = 0; let sy = 0; let n = 0;
  for (let i = 0; i < raw.length; i += 3) if (raw[i] > 150 && raw[i + 1] < 90 && raw[i + 2] < 90) { const p = i / 3; sx += (p % 1280) + 0.5; sy += Math.floor(p / 1280) + 0.5; n++; }
  return n > 20 ? { x: sx / n, y: sy / n } : null;
}
/** Centre of the lime pixels (the text's background) in one frame. */
function limeAt(file: string, frame: number): { x: number; y: number } | null {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', `select=eq(n\\,${frame})`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 64 << 20 });
  let sx = 0; let sy = 0; let n = 0;
  for (let i = 0; i < raw.length; i += 3) if (raw[i] > 150 && raw[i + 1] > 190 && raw[i + 2] < 110) { const p = i / 3; sx += (p % 1280) + 0.5; sy += Math.floor(p / 1280) + 0.5; n++; }
  return n > 50 ? { x: sx / n, y: sy / n } : null;
}

/** Where the preview's still image is drawn (fractions of the canvas), from its data-view. */
const stillView = (page: Page) => page.locator('[data-testid="edit-still"] img').getAttribute('data-view').then((v) => (v ? v.split(',').map(Number) : null));

test('images and keyframes: picture from Media, Ken Burns boxes, keyframes on the canvas, export 720p', async ({ page }) => {
  test.setTimeout(1_200_000);
  await page.setViewportSize({ width: 1400, height: 900 });
  WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-e2e-images-'));
  await signIn(page);
  const made = await api(page, 'POST', '/api/projects', { name: SHOW });
  const showId = (made.body as unknown as { show?: { id: string } }).show?.id ?? '';
  expect(showId).toBeTruthy();
  try {
    const video = path.join(WORK, 'take.mp4');
    const picture = path.join(WORK, 'Marker picture.png');
    makeVideo(video);
    makePicture(picture);
    await upload(page, video, showId);
    let takeId = '';
    await expect.poll(async () => {
      const items = ((await api(page, 'GET', '/api/library')).body as unknown as { items?: Array<{ showId: string; takes: Array<{ id: string; prep?: { editable: boolean } }> }> }).items ?? [];
      const take = items.find((i) => i.showId === showId)?.takes[0];
      takeId = take?.id ?? '';
      return take?.prep?.editable ?? false;
    }, { timeout: 180_000 }).toBe(true);
    const edit = await api(page, 'POST', '/api/edits', { recordingId: takeId, name: 'E2E images' });
    const editId = edit.body!.edit!.id;
    await page.goto(`/dashboard/edit/${editId}`);
    await editorUp(page);

    // 1. The picture from Media, at the playhead.
    await page.getByRole('tab', { name: 'Media' }).click();
    const panel = page.getByTestId('media-panel');
    // Files go in once the panel knows the show (Add files is enabled then); a file handed to the hidden
    // input before that is dropped (MediaPanel useUploads), which a person cannot do.
    await expect(panel.getByRole('button', { name: 'Add files' })).toBeEnabled();
    await panel.getByTestId('bin-file-input').setInputFiles(picture);
    const row = panel.getByTestId('bin-item').filter({ hasText: 'Marker picture' });
    await expect(row).toContainText('Picture, 1600 × 1200', { timeout: 60_000 });
    await seek(page, 2);
    await row.getByRole('button', { name: /at the playhead/ }).click();
    await expect(page.getByTestId('edit-clip')).toHaveCount(3);
    await expect(page.getByTestId('clip-timing').filter({ hasText: 'Image' })).toHaveCount(1);
    await saved(page);
    let doc = await storedDoc(page, editId) as unknown as { clips: Array<{ id: string; start: number; hold?: number; image?: Record<string, unknown> }> };
    expect(doc.clips.map((c) => c.hold ?? null)).toEqual([null, 5, null]);
    const imgId = doc.clips[1].id;

    // 2. Fill, Ken Burns, the boxes.
    await page.getByTestId('edit-image').click();
    const ip = page.getByTestId('image-panel');
    await ip.getByRole('button', { name: 'Fill', exact: true }).click();
    await ip.getByTestId('kb-toggle').check();
    await expect(page.getByTestId('clip-timing').filter({ hasText: 'Ken Burns' })).toHaveCount(1);
    await ip.getByTestId('kb-frame').click();
    const start = page.getByTestId('kb-start');
    await expect(start).toBeVisible();
    await expect(page.getByTestId('kb-end')).toBeVisible();
    await page.screenshot({ path: test.info().outputPath('kb-boxes.png') });
    const b = (await start.boundingBox())!;
    // Grab the start box by its own edge: the smaller end box sits inside it, on top, in the middle.
    await page.mouse.move(b.x + b.width * 0.03, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width * 0.03 - 60, b.y + b.height / 2 - 40, { steps: 8 });
    await page.mouse.up();
    // Zoom the end box in from its corner.
    const e = (await page.getByTestId('kb-end').locator('[data-handle="zoom"]').boundingBox())!;
    await page.mouse.move(e.x + e.width / 2, e.y + e.height / 2);
    await page.mouse.down();
    await page.mouse.move(e.x - 120, e.y - 60, { steps: 8 });
    await page.mouse.up();
    await page.getByTestId('kb-done').click();
    await saved(page);
    doc = await storedDoc(page, editId) as typeof doc;
    const look = doc.clips[1].image as { fill?: boolean; from: { x: number; y: number; z: number }; to: { z: number } };
    expect(look.fill).toBe(true);
    // A 4:3 picture filled into 16:9 already spans the full width at the start zoom: the drag can only move it up.
    expect(look.from.x).toBeCloseTo(0.5, 3);
    expect(look.from.y).toBeLessThan(0.5);
    expect(look.to.z).toBeGreaterThan(1.3);
    await seek(page, 2.01);
    await expect.poll(() => stillView(page)).not.toBeNull();
    const first = await stillView(page);
    await seek(page, 6.95);
    await expect.poll(() => stillView(page)).not.toEqual(first);
    await seek(page, 8);
    await expect(page.locator('[data-testid="edit-still"]')).toHaveCount(0);

    // 3. Longer by dragging its end, like a freeze frame; undo.
    const clip = page.getByTestId('edit-clip').nth(1);
    const end = (await clip.locator('[data-role="handle"][data-edge="end"]').boundingBox())!;
    await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2);
    await page.mouse.down();
    await page.mouse.move(end.x + 80, end.y + end.height / 2, { steps: 6 });
    await page.mouse.up();
    await saved(page);
    expect(((await storedDoc(page, editId)) as unknown as typeof doc).clips[1].hold).toBeGreaterThan(5);
    await page.keyboard.press('ControlOrMeta+z');
    await saved(page);
    expect(((await storedDoc(page, editId)) as unknown as typeof doc).clips[1].hold).toBe(5);

    // 4. A lime text source over the take, with keyframes.
    const got = await api(page, 'GET', `/api/edits/${editId}`);
    const text = { id: 't1', start: 0, end: 2, layer: { id: 't1', type: 'text', name: 'Moving title', x: 10, y: 10, w: 20, h: 10, rotation: 0, crop: { t: 0, r: 0, b: 0, l: 0 }, opacity: 1, radius: 0, visible: true, locked: false, props: { text: 'Hi', size: 3, color: '#000000', background: '#C7F000', weight: 700, align: 'center' } } };
    expect((await api(page, 'PUT', `/api/edits/${editId}`, { doc: { ...got.body!.edit!.doc, overlays: [text] }, rev: got.body!.edit!.rev })).status).toBe(200);
    await page.reload();
    await editorUp(page);
    await page.getByRole('tab', { name: 'Added' }).click();
    await page.getByTestId('edit-added').first().click();
    await seek(page, 0.5);
    await page.getByTestId('key-add').click();
    await seek(page, 1.5);
    const handle = page.locator('[data-testid="edit-overlay-handles"] [data-overlay="t1"]');
    const hb = (await handle.boundingBox())!;
    await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
    await page.mouse.down();
    await page.mouse.move(hb.x + hb.width / 2 + 300, hb.y + hb.height / 2 + 200, { steps: 10 });
    await page.mouse.up();
    await expect(page.getByTestId('key-row')).toHaveCount(2);
    await expect(page.getByTestId('key-diamond')).toHaveCount(2);
    await page.getByTestId('key-row').first().getByRole('combobox').selectOption('inOut');
    await saved(page);
    await page.screenshot({ path: test.info().outputPath('keyframes.png') });
    await page.reload();
    await editorUp(page);
    const keys = ((await storedDoc(page, editId)) as unknown as { overlays: Array<{ keys?: Array<{ t: number; x: number; y: number; ease?: string }> }> }).overlays[0].keys ?? [];
    expect(keys.length).toBe(2);
    expect(keys[0].ease).toBe('inOut');
    expect(keys[1].x).toBeGreaterThan(keys[0].x + 10);
    await expect(page.getByTestId('key-diamond')).toHaveCount(2);

    // 5. Export 720p and measure.
    const ex = await api(page, 'POST', `/api/edits/${editId}/exports`, { kind: 'video', resolution: '720p' });
    expect(ex.status).toBeLessThan(300);
    const list = async () => ((await api(page, 'GET', `/api/edits/${editId}/exports`)).body as unknown as { exports: Array<{ id: string; status: string }> }).exports;
    await expect.poll(async () => (await list())[0]?.status, { timeout: RENDER_MS, intervals: [1000] }).toBe('ready');
    const [row0] = await list();
    const links = (await api(page, 'GET', `/api/exports/${row0.id}/download`)).body as unknown as { files: Array<{ url: string }> };
    const out = path.join(WORK, 'images.mp4');
    fs.writeFileSync(out, await (await page.request.get(links.files[0].url)).body());
    const dur = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', out]).toString());
    // A video export on Free ends with the 2 s "Made with Cue" card (endCardSec()).
    expect(Math.abs(dur - 11 - endCardSec())).toBeLessThan(0.1);
    // The preview's maths for the marker, from the stored look (the same numbers as frontend lib/edit/keyframes.ts).
    const want = (frame: number) => { const p = placement(imageView({ w: 1600, h: 1200 }, { w: 1280, h: 720 }, look as ImageLook, frame / 30 - 2, 5)); return { x: (p.x + 0.25 * p.w) * 1280, y: (p.y + 0.25 * p.h) * 720 }; };
    for (const f of [60, 135, 209]) {
      const got = redAt(out, f);
      const w = want(f);
      process.stdout.write(`[image] frame ${f}: marker ${JSON.stringify(got)} want ${JSON.stringify(w)}\n`);
      // By the end the camera has moved past the marker: where the maths puts it off the frame, none is drawn.
      const onFrame = w.x > 10 && w.x < 1270 && w.y > 10 && w.y < 710;
      if (!onFrame) { expect(got).toBeNull(); continue; }
      expect(got).not.toBeNull();
      if (got) expect(Math.hypot(got.x - w.x, got.y - w.y)).toBeLessThan(3);
    }
    const at0 = limeAt(out, 5); const at1 = limeAt(out, 30); const at2 = limeAt(out, 50);
    process.stdout.write(`[keys] lime at 0.17 s ${JSON.stringify(at0)}, 1 s ${JSON.stringify(at1)}, 1.67 s ${JSON.stringify(at2)}\n`);
    expect(at0 && at1 && at2).toBeTruthy();
    if (at0 && at1 && at2) {
      expect(at2.x - at0.x).toBeGreaterThan(150);
      // 1 s is half way from the keyframe at 0.5 s to the one at 1.5 s, through Ease in and out.
      expect(Math.abs(at1.x - (at0.x + (at2.x - at0.x) * eased('inOut', 0.5)))).toBeLessThan(6);
    }
  } finally {
    expect((await api(page, 'DELETE', `/api/projects/${showId}`)).status).toBe(200);
    fs.rmSync(WORK, { recursive: true, force: true });
  }
});
