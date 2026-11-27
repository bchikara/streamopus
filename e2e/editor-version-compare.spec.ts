import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { signIn } from './support/helpers';
import { api, editorUp, findVideoTake, playhead, removeEditsNamed, saved, seek, selectRange, storedDoc, undo } from './support/editor';

/**
 * Compare in the Versions panel (components/tape/edit/versions/ComparePanel.tsx,
 * lib/edit/compareRanges.ts, compareWords.ts, compareSettings.ts) on a
 * two-person video take of the test account: a named version of the uncut
 * take, then a cut; Compare with now says "1 cut, 3.0 s shorter", marks the
 * cut on the before row of the strip, and shows struck words when the take
 * has a transcript.
 * A click on the cut puts the playhead at the cut; "Restore this part" brings
 * it back as one undo step, and Undo takes it out again. Two versions can be
 * compared with each other. The edit is named "E2E version compare" and
 * deleted at the end.
 */

const NAME = 'E2E version compare';
const tab = (page: Page) => page.getByRole('tab', { name: 'Versions' });
const rows = (page: Page) => page.getByTestId('edit-version');

test('editor version compare: summary, strip, change list, words, jump, restore a part and undo it, two versions', async ({ page }) => {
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
    await tab(page).click();

    // A named version of the whole take.
    await page.getByTestId('edit-version-name').fill('Uncut');
    await page.getByRole('button', { name: 'Save version' }).click();
    await expect(rows(page).filter({ hasText: 'Uncut' })).toBeVisible();

    // Cut 5 to 8 s.
    await selectRange(page, 5, 8);
    await page.keyboard.press('Delete');
    await saved(page);
    const cut = await storedDoc(page, id);
    expect(cut.clips.length).toBe(2);

    // Compare the named version with now.
    await rows(page).filter({ hasText: 'Uncut' }).click();
    await page.getByTestId('edit-version-compare-open').click();
    const panel = page.getByTestId('edit-version-compare');
    await expect(panel).toBeVisible();
    await expect(page.getByTestId('compare-summary')).toHaveText('1 cut, 3.0 s shorter');
    await expect(page.getByTestId('compare-strip-before').getByTestId('compare-mark-removed')).toHaveCount(1);
    await expect(page.getByTestId('compare-strip-after').getByTestId('compare-mark-removed')).toHaveCount(0);
    await expect(page.getByTestId('compare-part-removed')).toHaveCount(1);
    // Words: struck when the take has a transcript; otherwise the panel says there is none.
    const struck = page.getByTestId('compare-word-cut');
    if (await page.getByTestId('compare-transcript').count()) await expect(struck.first()).toBeVisible();
    else await expect(panel).toContainText(/no transcript|could not be loaded/);
    await page.screenshot({ path: test.info().outputPath('compare.png') });

    // Jump: the playhead goes to where the cut sits (5 s in the edit now).
    await seek(page, 0);
    await page.getByTestId('compare-part-removed').getByRole('button', { name: /^Cut/ }).click();
    await expect.poll(() => playhead(page)).toBeGreaterThan(4.8);
    expect(await playhead(page)).toBeLessThan(5.2);

    // Restore this part: one clip again, one undo step; the compare now says nothing changed in the cut.
    await page.getByTestId('compare-restore-part').click();
    await saved(page);
    await expect.poll(async () => (await storedDoc(page, id)).clips.length).toBe(1);
    await expect(page.getByTestId('compare-summary')).toHaveText('No changes to the cut');
    await undo(page);
    await saved(page);
    await expect.poll(async () => (await storedDoc(page, id)).clips.length).toBe(2);
    await expect(page.getByTestId('compare-summary')).toHaveText('1 cut, 3.0 s shorter');

    // Two versions: keep the cut edit as a version and compare it with "Uncut".
    await page.getByRole('button', { name: 'Versions' }).click();
    await page.getByTestId('edit-version-name').fill('Cut once');
    await page.getByRole('button', { name: 'Save version' }).click();
    await expect(rows(page).filter({ hasText: 'Cut once' })).toBeVisible();
    // "Uncut" is still open from the first compare; clicking it again would close it.
    if (!(await page.getByTestId('edit-version-compare-open').isVisible())) await rows(page).filter({ hasText: 'Uncut' }).click();
    await page.getByTestId('edit-version-compare-open').click();
    const cutOnce = (await page.getByTestId('compare-after').locator('option').filter({ hasText: 'Cut once' }).first().getAttribute('value'))!;
    await page.getByTestId('compare-after').selectOption(cutOnce);
    await expect(page.getByTestId('compare-summary')).toHaveText('1 cut, 3.0 s shorter');
    await page.getByRole('button', { name: 'Swap the two sides' }).click();
    await expect(page.getByTestId('compare-summary')).toHaveText('1 restored, 3.0 s longer');
    // Only the side that is not the edit now can be restored whole.
    await expect(page.getByTestId('compare-restore-version')).toHaveCount(1);
    await expect(page.getByTestId('compare-restore-version')).toContainText('Uncut');
  } finally {
    await api(page, 'DELETE', `/api/edits/${id}`);
  }
});
