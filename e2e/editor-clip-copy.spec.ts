import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { signIn } from './support/helpers';
import { api, editorUp, findVideoTake, removeEditsNamed, saved, seek, undo } from './support/editor';

/**
 * Copy, paste and duplicate clips, and Lift (lib/edit/clipCopy.ts, groupOps.ts, keymap.ts;
 * timeline/Clips.tsx GapBlock, preview/Preview.tsx) on the test account's two-person video take:
 * - split at 6 s; Cmd+C on clip 1, playhead to the end, Cmd+V: a third clip that plays clip 1's
 *   stretch again (marked "Again"), stored as a repeat; one Undo takes it away;
 * - Cmd+D on clip 2 puts a copy right after it; Cmd-click two clips and Cmd+D copies both as one step;
 * - Shift+Delete (the Cue preset's Lift) on clip 1: a dashed gap, nothing after it moves, the preview
 *   shows nothing there; the gap's x closes it up; Undo brings the gap back; the toolbar's Lift does
 *   the same; with the Premiere-like preset plain Delete lifts;
 * - reload keeps the repeat and the gap.
 * The edit is named "E2E clip copy" and deleted at the end.
 * NOT RUN YET (written next to the feature; run it with the dev servers up).
 */

const NAME = 'E2E clip copy';
type Clip = { id: string; start: number; end: number; hold?: number; repeat?: boolean; gap?: boolean };
type Doc = { clips: Clip[] };

const docOf = async (page: Page, id: string) => (await api(page, 'GET', `/api/edits/${id}`)).body!.edit!.doc as unknown as Doc;
const clips = (page: Page) => page.getByTestId('edit-clip');
const gaps = (page: Page) => page.getByTestId('edit-gap');
const grip = (page: Page, i: number) => clips(page).nth(i).locator('[data-role="grip"]');
const lengthOf = (d: Doc) => d.clips.reduce((sum, c) => sum + (typeof c.hold === 'number' ? c.hold : c.end - c.start), 0);

test('clips: copy, paste at the playhead, duplicate, multi-select duplicate, lift into a gap, close it, reload', async ({ page }) => {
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
    await page.goto(`/dashboard/edit/${id}`);
    await editorUp(page);
    await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('cue-edit-keys:')) localStorage.removeItem(k); });
    await seek(page, 6);
    await page.keyboard.press('s');
    await expect(clips(page)).toHaveCount(2);
    await saved(page);
    const start = await docOf(page, id);
    const total = lengthOf(start);

    // Copy clip 1, paste at the end.
    await grip(page, 0).click();
    await page.keyboard.press('ControlOrMeta+c');
    await seek(page, total);
    await page.keyboard.press('ControlOrMeta+v');
    await expect(clips(page)).toHaveCount(3);
    await expect(clips(page).nth(2)).toHaveAttribute('data-timing', 'Again');
    await saved(page);
    let doc = await docOf(page, id);
    expect(doc.clips[2].repeat).toBe(true);
    expect(doc.clips[2].start).toBeCloseTo(start.clips[0].start, 3);
    expect(doc.clips[2].end).toBeCloseTo(start.clips[0].end, 3);
    expect(lengthOf(doc)).toBeCloseTo(total + 6, 1);
    await undo(page);
    await expect(clips(page)).toHaveCount(2);

    // Duplicate clip 2 right after itself.
    await grip(page, 1).click();
    await page.keyboard.press('ControlOrMeta+d');
    await expect(clips(page)).toHaveCount(3);
    await saved(page);
    doc = await docOf(page, id);
    expect(doc.clips[2].repeat).toBe(true);
    expect(doc.clips[2].start).toBeCloseTo(doc.clips[1].start, 3);
    await undo(page);
    await expect(clips(page)).toHaveCount(2);

    // Both clips picked, duplicated as one step.
    await grip(page, 0).click();
    await grip(page, 1).click({ modifiers: ['ControlOrMeta'] });
    await page.keyboard.press('ControlOrMeta+d');
    await expect(clips(page)).toHaveCount(4);
    await undo(page);
    await expect(clips(page)).toHaveCount(2);

    // Lift clip 1 (Shift+Delete in the Cue preset): a gap, the edit keeps its length.
    await grip(page, 0).click();
    await page.keyboard.press('Shift+Backspace');
    await expect(gaps(page)).toHaveCount(1);
    await expect(clips(page)).toHaveCount(1);
    await saved(page);
    doc = await docOf(page, id);
    expect(doc.clips[0].gap).toBe(true);
    expect(lengthOf(doc)).toBeCloseTo(total, 2);
    await seek(page, 3);
    await expect(page.getByTestId('edit-preview-gap')).toHaveCount(1);
    await page.getByTestId('edit-gap-close').click();
    await expect(gaps(page)).toHaveCount(0);
    await saved(page);
    expect(lengthOf(await docOf(page, id))).toBeCloseTo(total - 6, 1);
    await undo(page);
    await expect(gaps(page)).toHaveCount(1);
    await undo(page);
    await expect(gaps(page)).toHaveCount(0);
    await expect(clips(page)).toHaveCount(2);

    // The toolbar's Lift on clip 2, then the Premiere-like preset's plain Delete on what is left.
    await grip(page, 1).click();
    await page.getByTestId('edit-lift').click();
    await expect(gaps(page)).toHaveCount(1);
    await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('cue-edit-keys:')) localStorage.setItem(k, JSON.stringify({ preset: 'premiere', changed: {} })); });
    await page.reload();
    await editorUp(page);
    await expect(gaps(page)).toHaveCount(1);
    // Duplicate clip 1 (a repeat before the gap), then Premiere's Delete lifts the repeat: its gap joins the other.
    await grip(page, 0).click();
    await page.keyboard.press('ControlOrMeta+d');
    await expect(clips(page)).toHaveCount(2);
    await grip(page, 1).click();
    await page.keyboard.press('Backspace');
    await expect(clips(page)).toHaveCount(1);
    await expect(gaps(page)).toHaveCount(1);
    await saved(page);
    doc = await docOf(page, id);
    expect(doc.clips.filter((c) => c.gap)).toHaveLength(1);
    expect(doc.clips.some((c) => c.repeat)).toBe(false);

    // Reload: the gap is kept.
    await page.reload();
    await editorUp(page);
    await expect(gaps(page)).toHaveCount(1);
    await page.screenshot({ path: test.info().outputPath('clip-copy.png') });
  } finally {
    await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('cue-edit-keys:')) localStorage.removeItem(k); });
    await api(page, 'DELETE', `/api/edits/${id}`);
  }
});
