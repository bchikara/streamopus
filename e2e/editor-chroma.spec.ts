import fs from 'node:fs';
import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { signIn } from './support/helpers';
import { API, api, editorUp, redo, removeAssets, saved, undo } from './support/editor';
import { W, H, exportVideo, makeVideo, mean, near, ofShow, pixels, previewAt, round, uploadTake } from './support/pixels';

/**
 * A chroma key on an added video, B-roll shot on a green screen (components/tape/edit/overlays/OverlayMaskKey.tsx,
 * KeyedVideo.tsx, keyer.ts; export backend services/export/overlayMedia.ts keyedScale) (edit-mask-chroma-stabilize):
 * - the take is a blue picture; the B-roll a warm square on green, added in the top-right quarter;
 * - select it, Chroma key on: stored with the default key; Pick screen colour, click the green in the preview:
 *   the picked colour is stored (green); undo gives the default back, redo the picked one;
 * - preview: where the B-roll's green was, the blue take shows; its square stays warm;
 * - reload, export 720p: the same at the same points, preview and export agreeing;
 * - a rectangle mask on the B-roll's right half: the square's left half shows the take, in the preview and the export.
 * Everything goes into a new show "E2E chroma ..." deleted at the end, with the B-roll file.
 */

const SHOW = `E2E chroma ${Date.now()}`;
const WARM: [number, number, number] = [200, 140, 110];
type Key = { color: string; similarity: number; smoothness: number; spill: number };
type Overlay = { id: string; key?: Key };
const overlayOf = async (page: Page, id: string): Promise<Overlay | undefined> => ((await api(page, 'GET', `/api/edits/${id}`)).body!.edit!.doc.overlays as unknown as Overlay[])[0];

/** Uploads the B-roll as an added-layer file (the scene editor's own route) and returns its address. */
async function uploadBroll(page: Page, file: string): Promise<string> {
  const b64 = fs.readFileSync(file).toString('base64');
  const url = await page.evaluate(async ([data, base]) => {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const form = new FormData();
    form.append('want', 'video');
    form.append('file', new File([bytes], 'broll.mp4', { type: 'video/mp4' }));
    const r = await fetch(`${base}/api/setups/assets`, { method: 'POST', credentials: 'include', body: form });
    return ((await r.json()) as { url?: string }).url ?? '';
  }, [b64, API] as const);
  expect(url).toMatch(/^\/api\/setups\/assets\//);
  return url;
}

/** Points on the canvas: the B-roll's green (top-left of its box), its square's middle, and the take outside it. */
const SPOTS = { green: [W / 2 + 40, 40], square: [Math.round(W * 0.75), Math.round(H * 0.25)], take: [200, 500] } as const;
const read = (p: ReturnType<typeof pixels>) => ({ green: mean(p, SPOTS.green[0], SPOTS.green[1]), square: mean(p, SPOTS.square[0], SPOTS.square[1]), take: mean(p, SPOTS.take[0], SPOTS.take[1]) });

test('chroma key: a green-screen B-roll keyed by picking on the preview, undo, export 720p matches the preview', async ({ page }) => {
  test.setTimeout(1_200_000);
  await signIn(page);
  const take = makeVideo('blue.mp4', '0x2040A0', `${W}x${H}`, 6);
  const broll = makeVideo('broll.mp4', '0x0AB140', '640x360', 5, 'drawbox=x=220:y=80:w=200:h=200:color=0xC88C6E:t=fill');
  let showId = '';
  const uploads: string[] = [];
  try {
    const item = await uploadTake(page, take, SHOW);
    showId = item.showId;
    const made = await api(page, 'POST', '/api/edits', { recordingId: item.takes[0].id, name: 'E2E chroma' });
    expect(made.status).toBe(201);
    const edit = made.body!.edit!;
    uploads.push(await uploadBroll(page, broll));
    const layer = { id: 'broll', type: 'video', name: 'B-roll', x: 50, y: 0, w: 50, h: 50, rotation: 0, crop: { t: 0, r: 0, b: 0, l: 0 }, opacity: 1, radius: 0, visible: true, locked: false, props: { src: uploads[0], loop: true, muted: true, fit: 'cover', sound: false } };
    const put = await api(page, 'PUT', `/api/edits/${edit.id}`, { rev: edit.rev, doc: { ...edit.doc, overlays: [{ id: 'ov1', start: 0, end: 5, layer }] } });
    expect(put.status).toBe(200);

    await page.goto(`/dashboard/edit/${edit.id}`);
    await editorUp(page);
    await page.getByRole('tab', { name: 'Added' }).click();
    await page.getByTestId('edit-added').filter({ hasText: 'B-roll' }).click();
    const inspector = page.getByTestId('edit-overlay-inspector');
    await expect(inspector).toBeVisible();
    await inspector.getByRole('switch', { name: 'Chroma key' }).click();
    await saved(page);
    expect((await overlayOf(page, edit.id))?.key?.color).toBe('#00b140');
    await expect(page.getByTestId('keyed-video')).toBeVisible();

    // Pick the screen colour: click the green near the B-roll's top-left corner.
    await inspector.getByTestId('overlay-key-pick-button').click();
    const pick = page.getByTestId('overlay-key-pick');
    await expect(pick).toBeVisible();
    const box = (await pick.boundingBox())!;
    await page.mouse.click(box.x + box.width * 0.06, box.y + box.height * 0.08);
    await expect(pick).toHaveCount(0);
    await saved(page);
    const picked = (await overlayOf(page, edit.id))!.key!.color;
    const g = parseInt(picked.slice(1), 16);
    expect((g >> 8) & 255).toBeGreaterThan(140);
    expect(picked).not.toBe('#00b140');
    await undo(page);
    await saved(page);
    expect((await overlayOf(page, edit.id))?.key?.color).toBe('#00b140');
    await redo(page);
    await saved(page);
    expect((await overlayOf(page, edit.id))?.key?.color).toBe(picked);

    const p = read(await previewAt(page, 1, 'preview-keyed'));
    process.stdout.write(`\n[preview] green->${round(p.green)} square ${round(p.square)} take ${round(p.take)}\n`);
    expect(near(p.green, p.take, 6)).toBe(true);
    expect(near(p.square, WARM, 6)).toBe(true);

    await page.reload();
    await editorUp(page);
    const file = await exportVideo(page, 'chroma.mp4');
    const e = read(pixels(file, 1));
    process.stdout.write(`[export] green->${round(e.green)} square ${round(e.square)} take ${round(e.take)}\n`);
    expect(near(e.green, e.take, 3)).toBe(true);
    // The export's layer page matches the preview within 3 levels (planChunks.ts untaggedMatrix; before it, 212,148,106).
    expect(near(e.square, WARM, 3)).toBe(true);
    expect(near(p.green, e.green, 3) && near(p.square, e.square, 3) && near(p.take, e.take, 3)).toBe(true);

    // A mask on the same B-roll (an added layer's mask is drawn by the layer itself, in the preview and the export's
    // page): a rectangle over its right half hides the square's left half.
    const now = (await api(page, 'GET', `/api/edits/${edit.id}`)).body!.edit!;
    const ov = (now.doc.overlays as unknown as Array<Record<string, unknown>>).map((o) => ({ ...o, mask: { shape: 'rect', x: 0.5, y: 0, w: 0.5, h: 1, feather: 0 } }));
    expect((await api(page, 'PUT', `/api/edits/${edit.id}`, { rev: now.rev, doc: { ...now.doc, overlays: ov } })).status).toBe(200);
    await page.reload();
    await editorUp(page);
    const left = [Math.round(W * 0.7), Math.round(H * 0.25)] as const;
    const right = [Math.round(W * 0.8), Math.round(H * 0.25)] as const;
    const pm = await previewAt(page, 1, 'preview-masked');
    const mf = pixels(await exportVideo(page, 'chroma-masked.mp4'), 1);
    const at = (px: ReturnType<typeof pixels>) => ({ left: mean(px, left[0], left[1]), right: mean(px, right[0], right[1]) });
    const a = at(pm); const b = at(mf);
    process.stdout.write(`[masked] preview left ${round(a.left)} right ${round(a.right)}; export left ${round(b.left)} right ${round(b.right)}\n`);
    expect(near(a.left, p.take, 6) && near(b.left, e.take, 3)).toBe(true);
    expect(near(a.right, WARM, 6) && near(b.right, WARM, 3)).toBe(true);
    expect(near(a.left, b.left, 3) && near(a.right, b.right, 3)).toBe(true);
  } finally {
    if (!showId) showId = (await ofShow(page, SHOW))[0]?.showId ?? '';
    if (showId) expect((await api(page, 'DELETE', `/api/projects/${showId}`)).status).toBe(200);
    removeAssets(uploads);
  }
});
