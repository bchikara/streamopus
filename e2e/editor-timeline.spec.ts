import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { signIn } from './support/helpers';
import { api, editorUp, findVideoTake, playhead, removeEditsNamed, saved, seek, timeToX, undo } from './support/editor';

/**
 * Timeline workflow in the editor (lib/edit/selection.ts, groupOps.ts,
 * markers.ts, chapters.ts, keymap.ts; components/tape/edit/selection, marks,
 * keys) on the test account's two-person video take:
 * - multi-select: Cmd/Ctrl-click two clips, the chip says "2 clips selected",
 *   Delete removes both and the rest closes up, one Undo brings both back;
 *   Shift-click picks a run;
 * - markers: M adds one at the playhead, double click names and recolours it
 *   in place, a marquee over the marker strip picks two markers, Alt+Right
 *   moves both, Delete removes both, Undo brings them back; saved in the edit;
 * - chapters: the take's chapters show on the timeline in edited time, C adds
 *   one at the playhead (saved to the take), the Chapters panel lists them,
 *   flags a list too short for YouTube and copies "0:00 ..." text;
 * - shortcuts: the sheet lists every action, giving M to "Start of the edit"
 *   is flagged as taken and can be moved there, the key then works after a
 *   reload (and no longer adds a marker), Reset all puts it back.
 * The edit is named "E2E timeline" and deleted at the end; the take's chapter
 * list is put back as it was.
 */

const NAME = 'E2E timeline';
type Doc = { clips: Array<{ id: string; start: number; end: number }>; markers?: Array<{ id: string; at: number; label: string; color?: string }> };
type ChapterReply = { chapters?: Array<{ id: string; start: number; title: string }> };

const docOf = async (page: Page, id: string) => (await api(page, 'GET', `/api/edits/${id}`)).body!.edit!.doc as unknown as Doc;
const chaptersOf = async (page: Page, takeId: string) => ((await api(page, 'GET', `/api/recordings/${takeId}/chapters`)).body as unknown as ChapterReply).chapters ?? [];
const clips = (page: Page) => page.getByTestId('edit-clip');
const chip = (page: Page) => page.getByTestId('edit-selection-chip');

async function split(page: Page, at: number): Promise<void> {
  await seek(page, at);
  await page.keyboard.press('s');
}

test('timeline: multi-select, group delete with one undo, markers, marquee, chapters, YouTube copy, custom shortcuts', async ({ page, context }) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const takeId = findVideoTake();
  test.skip(!takeId, 'the test account has no two-person video take (run recording.spec.ts first)');
  await removeEditsNamed(page, takeId, NAME);
  const before = await chaptersOf(page, takeId);
  const made = await api(page, 'POST', '/api/edits', { recordingId: takeId, name: NAME });
  expect(made.status).toBe(201);
  const id = made.body!.edit!.id;
  const length = made.body!.edit!.doc.clips[0].end;
  // Chapters 10 s apart (the take's rule): 0, 10, then 20 added from the editor.
  const third = 10;
  // Two chapters to start with: the list is too short for YouTube until a third is added.
  // Exactly 10 s apart: the server snaps starts to word starts only where that keeps the gap (services/chapterGenerator.ts).
  const seeded = await api(page, 'PUT', `/api/recordings/${takeId}/chapters`, { chapters: [{ start: 0, title: 'E2E opening' }, { start: third, title: 'E2E middle' }] });
  expect(seeded.status).toBe(200);
  try {
    await page.goto(`/dashboard/edit/${id}`);
    await editorUp(page);
    await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('cue-edit-keys:')) localStorage.removeItem(k); });

    // ---- Multi-select clips, group delete, one undo.
    await split(page, 4);
    await split(page, 8);
    await split(page, 12);
    await expect(clips(page)).toHaveCount(4);
    await clips(page).nth(1).click({ position: { x: 20, y: 40 } });
    await clips(page).nth(2).click({ position: { x: 20, y: 40 }, modifiers: ['ControlOrMeta'] });
    await expect(chip(page)).toContainText('2 clips selected');
    await expect(clips(page).nth(1)).toHaveAttribute('aria-pressed', 'true');
    await expect(clips(page).nth(2)).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Delete');
    await expect(clips(page)).toHaveCount(2);
    await saved(page);
    const cut = await docOf(page, id);
    expect(cut.clips.map((c) => [c.start, c.end])).toEqual([[0, 4], [12, cut.clips[1].end]]);
    await undo(page);
    await expect(clips(page)).toHaveCount(4);
    await expect(page.getByRole('button', { name: /^Redo Deleted 2 clips$/ })).toBeEnabled();
    // Shift-click picks the run between.
    await clips(page).nth(0).click({ position: { x: 20, y: 40 } });
    await clips(page).nth(2).click({ position: { x: 20, y: 40 }, modifiers: ['Shift'] });
    await expect(chip(page)).toContainText('3 clips selected');
    await page.keyboard.press('Escape');
    await expect(chip(page)).toHaveCount(0);

    // ---- Markers: M adds, double click names and recolours, saved in the edit.
    await seek(page, 2);
    await page.keyboard.press('m');
    await seek(page, 6);
    await page.keyboard.press('m');
    await expect(page.getByTestId('edit-marker')).toHaveCount(2);
    await page.getByTestId('edit-marker').first().dblclick();
    const pop = page.getByTestId('edit-mark-popover');
    await pop.getByRole('textbox').fill('E2E cold open');
    await pop.getByRole('radio', { name: 'Red' }).click();
    await pop.getByRole('textbox').press('Enter');
    await expect(pop).toHaveCount(0);
    await saved(page);
    const marked = await docOf(page, id);
    const first = marked.markers?.find((m) => m.label === 'E2E cold open');
    expect(first?.color).toBe('red');
    expect(first?.at).toBeCloseTo(2, 1);

    // ---- Marquee over the marker strip picks both markers; Alt+Right moves both; Delete; Undo.
    // Started on empty space in the strip, right of both markers (the opening chapter's tab is at the far left).
    const pin = (await page.getByTestId('edit-marker').first().boundingBox())!;
    const t = await timeToX(page);
    const mid = pin.y + pin.height / 2;
    await page.mouse.move(t.x(7.5), mid - 3);
    await page.mouse.down();
    await page.mouse.move(t.x(4), mid, { steps: 4 });
    await page.mouse.move(t.x(1.8), mid + 3, { steps: 4 });
    await page.mouse.up();
    await expect(chip(page)).toContainText('2 markers selected');
    const was = (await docOf(page, id)).markers!.map((m) => m.at).sort((a, b) => a - b);
    for (let i = 0; i < 30; i++) await page.keyboard.press('Alt+ArrowRight');
    await saved(page);
    const moved = (await docOf(page, id)).markers!.map((m) => m.at).sort((a, b) => a - b);
    expect(moved[0] - was[0]).toBeCloseTo(1, 1);
    expect(moved[1] - was[1]).toBeCloseTo(1, 1);
    await page.keyboard.press('Delete');
    await expect(page.getByTestId('edit-marker')).toHaveCount(0);
    await undo(page);
    await expect(page.getByTestId('edit-marker')).toHaveCount(2);

    test.skip(length < 21, 'the take is too short for three chapters 10 s apart');
    // ---- Chapters: shown in edited time, C adds one (saved to the take), panel checks and copies.
    await expect(page.getByTestId('edit-chapter')).toHaveCount(2);
    await page.getByRole('tab', { name: 'Chapters' }).click();
    await expect(page.getByTestId('edit-youtube-checks')).toContainText('Add 1 more');
    // 10 s after the stored middle chapter: the server moves a start onto the word starting there when
    // that keeps the gaps (CI's take stored 10 as 10.025), and C refuses a chapter under 10 s from it.
    const middle = (await chaptersOf(page, takeId)).find((c) => c.title === 'E2E middle')?.start ?? third;
    await seek(page, Math.max(2 * third, middle + third + 0.05));
    await page.keyboard.press('c');
    await expect(page.getByTestId('edit-chapter')).toHaveCount(3);
    await expect.poll(async () => (await chaptersOf(page, takeId)).length).toBe(3);
    // The last chapter runs to the end: YouTube's 10 s rule holds only on a take of 30 s or more.
    if (length >= 30) await expect(page.getByTestId('edit-youtube-checks')).toContainText('Ready for a YouTube description');
    else await expect(page.getByTestId('edit-youtube-checks')).toContainText('YouTube needs every chapter to be 10 seconds or longer');
    await page.getByTestId('edit-copy-youtube').click();
    const text = await page.evaluate(() => navigator.clipboard.readText());
    expect(text.split('\n')[0]).toBe('0:00 E2E opening');
    expect(text.split('\n')).toHaveLength(3);
    // Too close to another chapter: refused with a plain reason, nothing saved.
    await seek(page, 2 * third + 2);
    await page.keyboard.press('c');
    await expect(page.getByText(/Chapters need 10 seconds between them/)).toBeVisible();
    expect((await chaptersOf(page, takeId)).length).toBe(3);

    // ---- Shortcuts: give M to "Start of the edit" (taken: moved there), the key works, reset all.
    await page.keyboard.press('?');
    const sheet = page.getByTestId('shortcut-sheet');
    await expect(sheet).toBeVisible();
    const row = sheet.locator('[data-action="go.start"]');
    await row.getByTestId('shortcut-record').click();
    await page.keyboard.press('m');
    await expect(row.getByRole('alert')).toContainText('is used by "Add a marker at the playhead"');
    await row.getByTestId('shortcut-steal').click();
    await expect(sheet.locator('[data-action="marker.add"]')).toContainText('Not set');
    await page.reload();
    await editorUp(page);
    await seek(page, length / 2 + 0.5);
    const markersBefore = await page.getByTestId('edit-marker').count();
    await page.keyboard.press('m');
    await expect.poll(() => playhead(page)).toBe(0);
    expect(await page.getByTestId('edit-marker').count()).toBe(markersBefore);
    await page.keyboard.press('?');
    await page.getByTestId('shortcut-sheet').getByRole('button', { name: /Reset all/ }).click();
    await page.keyboard.press('Escape');
    await seek(page, length / 2 + 0.5);
    await page.keyboard.press('m');
    await expect(page.getByTestId('edit-marker')).toHaveCount(markersBefore + 1);
  } finally {
    await api(page, 'DELETE', `/api/edits/${id}`);
    await api(page, 'PUT', `/api/recordings/${takeId}/chapters`, { chapters: before.map((c) => ({ id: c.id, start: c.start, title: c.title })) });
  }
});
