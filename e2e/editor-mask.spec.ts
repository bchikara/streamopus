import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { signIn } from './support/helpers';
import { api, editorUp, redo, saved, undo } from './support/editor';
import { W, H, exportVideo, makeVideo, mean, near, ofShow, pixels, previewAt, round, uploadTake, type Pixels } from './support/pixels';

/**
 * A shape mask on a camera (components/tape/edit/picture/MaskSection.tsx, mask/; export backend
 * services/export/maskFilter.ts), on an uploaded warm full-frame video (edit-mask-chroma-stabilize):
 * - People > picture > Mask > Ellipse: stored with the default box, handles on the preview;
 * - drag the shape right on the preview: stored further right; undo puts it back, redo again;
 * - preview: warm inside the shape, the canvas outside it, half way on its soft edge;
 * - reload, export 720p: the same at the same points, preview and export agreeing;
 * - Invert: stored, and the preview swaps inside and outside.
 * Everything goes into a new show "E2E mask ..." deleted at the end.
 */

const SHOW = `E2E mask ${Date.now()}`;
const WARM: [number, number, number] = [200, 140, 110];

type Mask = { shape: string; x: number; y: number; w: number; h: number; feather: number; invert?: boolean };
const maskOf = async (page: Page, id: string): Promise<Mask | undefined> =>
  (Object.values((await api(page, 'GET', `/api/edits/${id}`)).body!.edit!.doc.people as Record<string, { camera?: { mask?: Mask } }>)[0]?.camera?.mask);

/** Inside the shape, outside it (a corner), and on its left edge (half way through the soft edge), in canvas pixels. */
function points(m: Mask) {
  return { inside: [Math.round((m.x + m.w / 2) * W), Math.round((m.y + m.h / 2) * H)], outside: [30, 30], edge: [Math.round(m.x * W), Math.round((m.y + m.h / 2) * H)] };
}
const read = (p: Pixels, m: Mask) => { const q = points(m); return { inside: mean(p, q.inside[0], q.inside[1]), outside: mean(p, q.outside[0], q.outside[1]), edge: mean(p, q.edge[0], q.edge[1], 2) }; };

test('mask: an ellipse on a camera, placed on the preview, undo, export 720p matches the preview, invert', async ({ page }) => {
  test.setTimeout(1_200_000);
  await signIn(page);
  const fixture = makeVideo('warm.mp4', '0xC88C6E', `${W}x${H}`, 6);
  let showId = '';
  try {
    const item = await uploadTake(page, fixture, SHOW);
    showId = item.showId;
    const made = await api(page, 'POST', '/api/edits', { recordingId: item.takes[0].id, name: 'E2E mask' });
    expect(made.status).toBe(201);
    const editId = made.body!.edit!.id;
    await page.goto(`/dashboard/edit/${editId}`);
    await editorUp(page);

    await page.getByRole('tab', { name: 'People' }).click();
    await page.getByTestId('edit-person-picture').first().click();
    await expect(page.getByTestId('picture-panel')).toBeVisible();
    await page.getByTestId('mask-shape-choice').getByRole('radio', { name: 'Ellipse' }).click();
    await saved(page);
    const first = await maskOf(page, editId);
    expect(first?.shape).toBe('ellipse');
    const handles = page.getByTestId('mask-handles');
    await expect(handles).toBeVisible();

    // Drag the shape a tenth of the tile to the right.
    const tile = (await handles.boundingBox())!;
    const shape = (await page.getByTestId('mask-shape').boundingBox())!;
    await page.mouse.move(shape.x + shape.width / 2, shape.y + shape.height / 2);
    await page.mouse.down();
    await page.mouse.move(shape.x + shape.width / 2 + tile.width * 0.05, shape.y + shape.height / 2, { steps: 4 });
    await page.mouse.move(shape.x + shape.width / 2 + tile.width * 0.1, shape.y + shape.height / 2, { steps: 4 });
    await page.mouse.up();
    await saved(page);
    const moved = (await maskOf(page, editId))!;
    expect(moved.x).toBeCloseTo(first!.x + 0.1, 1);
    await page.getByTestId('mask-edit').click();
    await expect(handles).toHaveCount(0);
    await undo(page);
    await saved(page);
    expect((await maskOf(page, editId))?.x).toBeCloseTo(first!.x, 2);
    await redo(page);
    await saved(page);
    const m = (await maskOf(page, editId))!;
    expect(m.x).toBeCloseTo(moved.x, 3);

    const p = read(await previewAt(page, 1, 'preview-mask'), m);
    process.stdout.write(`\n[preview] inside ${round(p.inside)} outside ${round(p.outside)} edge ${round(p.edge)}\n`);
    expect(near(p.inside, WARM, 14)).toBe(true);
    expect(near(p.outside, WARM, 30)).toBe(false);

    await page.reload();
    await editorUp(page);
    const file = await exportVideo(page, 'mask.mp4');
    const e = read(pixels(file, 1), m);
    process.stdout.write(`[export] inside ${round(e.inside)} outside ${round(e.outside)} edge ${round(e.edge)}\n`);
    expect(near(e.inside, WARM, 10)).toBe(true);
    expect(near(p.inside, e.inside, 12)).toBe(true);
    expect(near(p.outside, e.outside, 12)).toBe(true);
    // Half way through the soft edge in both, and the same there.
    for (const c of [p.edge, e.edge]) expect(c[0]).toBeGreaterThan(e.outside[0] + 20);
    for (const c of [p.edge, e.edge]) expect(c[0]).toBeLessThan(e.inside[0] - 20);
    expect(near(p.edge, e.edge, 24)).toBe(true);

    // Invert: the outside shows the picture, the middle the canvas.
    await page.getByRole('tab', { name: 'People' }).click();
    await page.getByTestId('edit-person-picture').first().click();
    await page.getByRole('switch', { name: 'Invert mask' }).click();
    await saved(page);
    expect((await maskOf(page, editId))?.invert).toBe(true);
    const inv = read(await previewAt(page, 1, 'preview-inverted'), m);
    expect(near(inv.outside, WARM, 14)).toBe(true);
    expect(near(inv.inside, p.outside, 14)).toBe(true);
  } finally {
    if (!showId) showId = (await ofShow(page, SHOW))[0]?.showId ?? '';
    if (showId) expect((await api(page, 'DELETE', `/api/projects/${showId}`)).status).toBe(200);
  }
});
