import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { signIn } from './support/helpers';
import { api, dragBy, editorUp, findVideoTake, onCanvas, redo, removeEditsNamed, saved, seek, selectRange, storedDoc, timeToX, undo, type Box } from './support/editor';

/**
 * Layouts in the editor (components/tape/edit/layout, timeline/Rows.tsx) on a
 * real two-person video take of the test account: every layout kind drawn on
 * 16:9, 9:16 and 1:1; a layout applied from the playhead, to a selected range
 * and to the whole edit; a section's start dragged, a section deleted; a cut
 * made earlier and the sections following the content; Follow the speaker as
 * one undo step; everything saved across a reload.
 * The edit made here is named "E2E layouts" and deleted at the end.
 */

const NAME = 'E2E layouts';
const area = (b: Box) => b.w * b.h;
/**
 * The tiles once they have stopped moving (a layout change eases over 200 ms). On a busy machine two equal reads can
 * fall inside a stalled animation, so it also waits until no animation or transition is running on the tiles.
 */
async function seats(page: Page): Promise<Box[]> {
  let last = '';
  for (let i = 0; i < 60; i++) {
    await page.waitForTimeout(150);
    const moving = await page.evaluate(() => [...document.querySelectorAll('[data-seat]')].some((el) => el.getAnimations({ subtree: true }).some((a) => a.playState === 'running')));
    const now = await onCanvas(page, '[data-seat]');
    if (!moving && JSON.stringify(now) === last) return now;
    last = JSON.stringify(now);
  }
  return onCanvas(page, '[data-seat]');
}
const inside = (b: Box) => b.w === 0 || (b.x >= -0.2 && b.y >= -0.2 && b.x + b.w <= 100.2 && b.y + b.h <= 100.2);
const within = (inner: Box, outer: Box) => inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;
const pick = (page: Page, kind: string) => page.locator(`[role="radio"][data-layout="${kind}"]`).click();
const scope = (page: Page, id: string) => page.locator(`[role="radio"][data-scope="${id}"]`).click();
const blocks = (page: Page) => page.getByTestId('edit-layout-block');

function check(kind: string, s: Box[]): void {
  expect(s.every(inside), `${kind}: tiles stay on the canvas`).toBe(true);
  const [a, b] = s;
  if (kind === 'grid' || kind === 'split') { expect(area(a)).toBeGreaterThan(0); expect(area(a) / area(b)).toBeCloseTo(1, 1); expect(within(a, b) || within(b, a)).toBe(false); }
  if (kind === 'speaker') { expect(area(a)).toBeGreaterThan(area(b) * 1.5); expect(area(b)).toBeGreaterThan(0); }
  if (kind === 'solo') { expect(area(a)).toBeGreaterThan(0); expect(area(b)).toBe(0); }
  if (kind === 'pip') { expect(area(a)).toBeGreaterThan(area(b) * 6); expect(area(b)).toBeGreaterThan(0); expect(within(b, a)).toBe(true); }
}

test('editor layouts: every kind on every canvas, apply from the playhead, to a range and to all, drag and delete sections, cuts, follow the speaker, reload', async ({ page }) => {
  await signIn(page);
  const takeId = findVideoTake();
  test.skip(!takeId, 'the test account has no two-person video take (run recording.spec.ts first)');
  await removeEditsNamed(page, takeId, NAME);
  const made = await api(page, 'POST', '/api/edits', { recordingId: takeId, name: NAME });
  expect(made.status).toBe(201);
  const id = made.body!.edit!.id;
  try {
    await page.goto(`/dashboard/edit/${id}`);
    await editorUp(page);
    await page.getByRole('tab', { name: 'Layout' }).click();
    await expect(page.locator('[data-seat]')).toHaveCount(2);
    await expect(blocks(page)).toHaveCount(1);

    // Every kind on every canvas: the tiles are where the layout says, inside the canvas.
    for (const format of ['16:9', '9:16', '1:1']) {
      await page.getByRole('radio', { name: format }).click();
      for (const kind of ['speaker', 'solo', 'split', 'pip', 'grid']) {
        await scope(page, 'all');
        await pick(page, kind);
        await expect(page.locator(`[role="radio"][data-layout="${kind}"]`)).toHaveAttribute('aria-checked', 'true');
        check(kind, await seats(page));
        await page.locator('[data-canvas]').screenshot({ path: test.info().outputPath(`layout-${format.replace(':', 'x')}-${kind}.png`) });
      }
    }
    await page.getByRole('radio', { name: '16:9' }).click();
    await expect(page.locator('[data-layout="screen"]')).toHaveCount(0); // nobody shared a screen in this take

    // From the playhead on: a second section starts there, anchored to the take.
    await seek(page, 8);
    await scope(page, 'playhead');
    await pick(page, 'solo');
    await expect(blocks(page)).toHaveCount(2);
    await saved(page);
    let doc = await storedDoc(page, id);
    expect(doc.layouts.map((l) => l.kind)).toEqual(['grid', 'solo']);
    expect(doc.layouts[1].at).toBeCloseTo(8, 1);
    // Who is in focus: the second person takes the frame.
    const who = page.getByLabel('Who is in focus');
    const second = await who.locator('option').nth(2).getAttribute('value');
    await who.selectOption(second!);
    const solo = await seats(page);
    expect(area(solo[0])).toBe(0);
    expect(area(solo[1])).toBeGreaterThan(0);
    await saved(page);
    expect((await storedDoc(page, id)).layouts[1].focus).toBe(second);

    // Drag where the section starts: one undo step, snapped nowhere (Cmd held), saved in take time.
    const t = await timeToX(page);
    const edge = (await page.getByTestId('edit-layout-edge').boundingBox())!;
    await dragBy(page, { x: edge.x + 3, y: edge.y + edge.height / 2 }, 2 * t.pps, 0, ['Meta']);
    await expect(page.getByRole('button', { name: 'Undo Moved a layout change' })).toBeEnabled();
    await saved(page);
    expect((await storedDoc(page, id)).layouts[1].at).toBeCloseTo(10, 0);

    // A selected range gets its own section; what was there carries on after it.
    await selectRange(page, 2, 4);
    await expect(page.locator('[role="radio"][data-scope="range"]')).toHaveAttribute('aria-checked', 'true');
    await pick(page, 'pip');
    await expect(blocks(page)).toHaveCount(4);
    await saved(page);
    doc = await storedDoc(page, id);
    expect(doc.layouts.map((l) => l.kind)).toEqual(['grid', 'pip', 'grid', 'solo']);
    expect(doc.layouts[1].at).toBeCloseTo(2, 0);
    expect(doc.layouts[2].at).toBeCloseTo(4, 0);
    await seek(page, 3);
    check('pip', await seats(page));
    await page.screenshot({ path: test.info().outputPath('layout-sections.png') });

    // A cut made earlier: the sections slide with their content; their take times do not change.
    const pipLeft = (await blocks(page).nth(1).boundingBox())!.x;
    await selectRange(page, 0.5, 1.5);
    await page.keyboard.press('Delete');
    await expect(page.getByTestId('edit-cut')).toHaveCount(1);
    const scale = (await timeToX(page)).pps;
    expect((await blocks(page).nth(1).boundingBox())!.x).toBeLessThan(pipLeft);
    await saved(page);
    const cut = await storedDoc(page, id);
    expect(cut.layouts.map((l) => l.at)).toEqual(doc.layouts.map((l) => l.at));
    const removed = cut.clips[1].start - cut.clips[0].end;
    await seek(page, doc.layouts[1].at - removed + 0.5); // half a second into the pip section, in edited time
    check('pip', await seats(page));
    expect(scale).toBeGreaterThan(0);

    // Delete a section: it merges into the one before. Undo and redo walk through it.
    await blocks(page).nth(1).click();
    await expect(page.getByTestId('edit-selection')).toHaveText('Layout section selected');
    await page.keyboard.press('Delete');
    await expect(blocks(page)).toHaveCount(2);
    await undo(page);
    await expect(blocks(page)).toHaveCount(4);
    await redo(page);
    await expect(blocks(page)).toHaveCount(2);

    // Follow the speaker writes ordinary sections in one undo step.
    await page.getByTestId('edit-follow').click();
    await expect(page.getByTestId('edit-follow-status')).toContainText(/Made \d+ sections? from/, { timeout: 60_000 });
    await expect(page.getByRole('button', { name: 'Undo Followed the speaker' })).toBeEnabled();
    const followed = await blocks(page).count();
    expect(followed).toBeGreaterThan(0);
    await undo(page);
    await expect(blocks(page)).toHaveCount(2);

    // Whole edit, then reload: what was saved is what comes back.
    await scope(page, 'all');
    await pick(page, 'split');
    await expect(blocks(page)).toHaveCount(1);
    await saved(page);
    await page.reload();
    await editorUp(page);
    await expect(blocks(page)).toHaveCount(1);
    await expect(blocks(page)).toHaveAttribute('data-layout', 'split');
    check('split', await seats(page));
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  } finally {
    await api(page, 'DELETE', `/api/edits/${id}`);
  }
});
