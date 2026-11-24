import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { signIn } from './support/helpers';
import { api, dragBy, editorUp, findVideoTake, removeEditsNamed, saved, seek, storedDoc, timeToX, undo } from './support/editor';

/**
 * Advanced trims in the editor (lib/edit/trim.ts, components/tape/edit/trim/): roll a cut by dragging its middle,
 * slip a clip with Alt-drag, slide it with Alt-drag on its top bar, the precision trimmer (T: two-up of the outgoing
 * and incoming frames, arrows a frame, Escape gives it back, Enter keeps it as one undo step), Q / W ripple trims to the
 * playhead, Alt+Q keeps the length, E rolls the nearest cut to the playhead, comma and period nudge a cut by a frame.
 * The edit is set by API to three clips with footage spare between them, so every trim has room both ways.
 * Every edit made here is named "E2E trim" and deleted at the end (and leftovers at the start).
 */

const NAME = 'E2E trim';
// 0-4, 6-9, 11-14 of the take: 10 s in the edit, 2 s spare either side of the middle clip.
const CLIPS = [{ id: 'k0', start: 0, end: 4 }, { id: 'k1', start: 6, end: 9 }, { id: 'k2', start: 11, end: 14 }];
const FRAME = 1 / 30;

type Clip = { id: string; start: number; end: number };
const clipsOf = async (page: Page, id: string): Promise<Clip[]> => ((await storedDoc(page, id)) as unknown as { clips: Clip[] }).clips;
const length = (page: Page) => page.evaluate(() => (window as unknown as { __cuePlayer: { length: number } }).__cuePlayer.length);

async function reset(page: Page, id: string): Promise<void> {
  const got = (await api(page, 'GET', `/api/edits/${id}`)).body!.edit!;
  expect((await api(page, 'PUT', `/api/edits/${id}`, { doc: { ...got.doc, clips: CLIPS, transitions: [] }, rev: got.rev })).status).toBe(200);
  await page.goto(`/dashboard/edit/${id}`);
  await editorUp(page);
  await expect(page.getByTestId('edit-clip')).toHaveCount(3);
}

test('advanced trims: roll, slip, slide, precision trimmer, trim to playhead, nudge a cut', async ({ page }) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const takeId = findVideoTake();
  test.skip(!takeId, 'the test account has no two-person video take (run recording.spec.ts first)');
  await removeEditsNamed(page, takeId, NAME);
  const made = await api(page, 'POST', '/api/edits', { recordingId: takeId, name: NAME });
  expect(made.status).toBe(201);
  const id = made.body!.edit!.id;
  try {
    await reset(page, id);

    // Roll: drag the middle of the first cut 1 s later. The edit keeps its length; one undo step.
    const t = await timeToX(page);
    const roll = page.getByTestId('edit-roll').first();
    await roll.hover();
    const box = (await roll.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + t.pps * 0.5, box.y + box.height / 2, { steps: 4 });
    await expect(page.getByTestId('trim-hint')).toHaveAttribute('data-mode', 'roll');
    await expect(page.getByTestId('trim-two-up')).toBeVisible();
    await page.mouse.move(box.x + box.width / 2 + t.pps, box.y + box.height / 2, { steps: 4 });
    await page.mouse.up();
    await expect(page.getByTestId('trim-two-up')).toHaveCount(0);
    await saved(page);
    let clips = await clipsOf(page, id);
    expect(clips[0].end).toBeCloseTo(5, 1);
    expect(clips[1].start).toBeCloseTo(7, 1);
    expect(await length(page)).toBeCloseTo(10, 2);
    await undo(page);
    await saved(page);
    expect((await clipsOf(page, id))[0].end).toBe(4);

    // Escape during a roll drag gives it back.
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + t.pps, box.y + box.height / 2, { steps: 4 });
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await saved(page);
    expect((await clipsOf(page, id))[0].end).toBe(4);

    // Slip the middle clip with Alt-drag: left shows later footage, place and length stay.
    const mid = (await page.getByTestId('edit-clip').nth(1).boundingBox())!;
    await page.keyboard.down('Alt');
    await expect(page.getByTestId('trim-hint')).toHaveAttribute('data-mode', 'alt');
    await page.keyboard.up('Alt');
    await dragBy(page, { x: mid.x + mid.width / 2, y: mid.y + mid.height - 10 }, -t.pps, 0, ['Alt']);
    await saved(page);
    clips = await clipsOf(page, id);
    expect(clips[1].start).toBeCloseTo(7, 1);
    expect(clips[1].end).toBeCloseTo(10, 1);
    expect(await length(page)).toBeCloseTo(10, 2);
    await undo(page);

    // Slide it with Alt-drag on its top bar: the clip before grows, the one after shrinks.
    await dragBy(page, { x: mid.x + mid.width / 2, y: mid.y + 6 }, t.pps, 0, ['Alt']);
    await saved(page);
    clips = await clipsOf(page, id);
    expect(clips[0].end).toBeCloseTo(5, 1);
    expect(clips[1]).toMatchObject({ start: 6, end: 9 });
    expect(clips[2].start).toBeCloseTo(12, 1);
    await undo(page);
    await saved(page);

    // Precision trimmer on the nearest cut: T, three frames later, Escape gives everything back.
    await seek(page, 4.2);
    await page.keyboard.press('t');
    const twoUp = page.getByTestId('trim-two-up');
    await expect(twoUp).toBeVisible();
    await expect(twoUp.getByTestId('trim-frame-a')).toContainText('Outgoing');
    await expect(twoUp.getByTestId('trim-frame-b')).toContainText('Incoming');
    for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
    await expect(twoUp.getByTestId('trim-moved')).toHaveText('+3 frames');
    await page.keyboard.press('Escape');
    await expect(twoUp).toHaveCount(0);
    await saved(page);
    expect((await clipsOf(page, id))[0].end).toBe(4);

    // Again, Enter keeps it: one undo step for all the frames.
    await page.keyboard.press('t');
    for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Shift+ArrowLeft');
    await expect(twoUp.getByTestId('trim-moved')).toHaveText('-7 frames');
    await page.keyboard.press('Enter');
    await saved(page);
    expect((await clipsOf(page, id))[0].end).toBeCloseTo(4 - 7 * FRAME, 2);
    await undo(page);
    await saved(page);
    expect((await clipsOf(page, id))[0].end).toBe(4);

    // The trimmer can switch to a ripple trim of either side.
    await page.keyboard.press('t');
    await twoUp.getByRole('radio', { name: 'Trim in' }).click();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await saved(page);
    expect((await clipsOf(page, id))[1].start).toBeCloseTo(6 + FRAME, 2);
    expect(await length(page)).toBeCloseTo(10 - FRAME, 2);
    await undo(page);
    await saved(page);

    // Q and W ripple trim the clip under the playhead; Alt+Q keeps the length (the clip before fills).
    await seek(page, 5);
    await page.keyboard.press('q');
    await saved(page);
    expect((await clipsOf(page, id))[1].start).toBeCloseTo(7, 2);
    expect(await length(page)).toBeCloseTo(9, 2);
    await undo(page);
    await seek(page, 6);
    await page.keyboard.press('w');
    await saved(page);
    expect((await clipsOf(page, id))[1].end).toBeCloseTo(8, 2);
    await undo(page);
    await seek(page, 5);
    await page.keyboard.press('Alt+q');
    await saved(page);
    clips = await clipsOf(page, id);
    expect(clips[0].end).toBeCloseTo(5, 2);
    expect(clips[1].start).toBeCloseTo(7, 2);
    expect(await length(page)).toBeCloseTo(10, 2);
    await undo(page);

    // E rolls the nearest cut to the playhead; period nudges it a frame.
    await seek(page, 3.5);
    await page.keyboard.press('e');
    await saved(page);
    expect((await clipsOf(page, id))[0].end).toBeCloseTo(3.5, 2);
    await page.keyboard.press('.');
    await saved(page);
    expect((await clipsOf(page, id))[0].end).toBeCloseTo(3.5 + FRAME, 2);
    await undo(page);
    await undo(page);
    await saved(page);
    expect((await clipsOf(page, id))[0].end).toBe(4);

    // The shortcut sheet lists the trimming keys.
    await page.keyboard.press('?');
    await expect(page.getByRole('dialog')).toContainText('Trimming');
    await page.keyboard.press('Escape');
  } finally {
    await api(page, 'DELETE', `/api/edits/${id}`);
  }
});
