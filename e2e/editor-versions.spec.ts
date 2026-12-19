import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { signIn } from './support/helpers';
import { api, editorUp, findVideoTake, removeEditsNamed, saved, seek, selectRange, storedDoc, undo } from './support/editor';

/**
 * Named versions of an edit (components/tape/edit/versions, backend
 * controllers/editVersionController.ts) on a two-person video take of the
 * test account: the first change keeps the original automatically; a named
 * version; what a version would change, in words, before restoring; restore
 * (which keeps the current edit as a version first) and undoing the restore;
 * rename, delete with its inline question; reload; and the versions go with
 * the edit. The edit is named "E2E versions" and deleted at the end.
 */

const NAME = 'E2E versions';
const tab = (page: Page) => page.getByRole('tab', { name: 'Versions' });
const rows = (page: Page) => page.getByTestId('edit-version');
type Version = { id: string; name: string; auto: boolean; current: boolean };
const versions = async (page: Page, id: string) => ((await api(page, 'GET', `/api/edits/${id}/versions`)).body as unknown as { versions: Version[] }).versions;

test('editor versions: automatic and named, what differs, restore and undo it, rename, delete, reload', async ({ page }) => {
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
    await expect(page.getByText('No versions yet.')).toBeVisible();

    // The first change keeps the edit as it was.
    await seek(page, 3);
    await page.keyboard.press('s');
    await saved(page);
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page).first()).toContainText('Saved automatically');

    // A named version of the edit as it is now (two parts).
    await page.getByTestId('edit-version-name').fill('Two parts');
    await page.getByRole('button', { name: 'Save version' }).click();
    await expect(rows(page).filter({ hasText: 'Two parts' })).toBeVisible();
    await expect(rows(page).filter({ hasText: 'Two parts' })).toContainText('Now');

    // Cut 5 to 8 s, then look at the original: it says what it would change, in words.
    await selectRange(page, 5, 8);
    await page.keyboard.press('Delete');
    await saved(page);
    await rows(page).filter({ hasText: 'Saved automatically' }).click();
    await expect(page.getByTestId('edit-version-diff')).toContainText('3.0 s longer, 1 cut fewer');
    await page.screenshot({ path: test.info().outputPath('version-preview.png') });

    // Restore it: the edit becomes the original, the state before is kept as a version, and Undo brings it back.
    const before = await storedDoc(page, id);
    expect(before.clips.length).toBe(3);
    await page.getByTestId('edit-version-restore').click();
    await saved(page);
    await expect.poll(async () => (await storedDoc(page, id)).clips.length).toBe(1);
    let list = await versions(page, id);
    expect(list.some((v) => v.auto && v.name.startsWith('Before restoring'))).toBe(true);
    expect(list.find((v) => v.name === '' && v.auto)?.current).toBe(true);
    await undo(page);
    await saved(page);
    await expect.poll(async () => (await storedDoc(page, id)).clips.map((c) => `${c.start}-${c.end}`).join(' ')).toBe(before.clips.map((c) => `${c.start}-${c.end}`).join(' '));

    // Rename the automatic "before restoring" version (it becomes named) and delete "Two parts" after its question.
    await page.reload();
    await editorUp(page);
    await tab(page).click();
    await rows(page).filter({ hasText: 'Before restoring' }).click();
    await page.getByRole('button', { name: 'Name it' }).click();
    await page.getByLabel('Version name').fill('Kept before restore');
    await page.getByLabel('Version name').press('Enter');
    await expect(rows(page).filter({ hasText: 'Kept before restore' })).toBeVisible();
    await rows(page).filter({ hasText: 'Two parts' }).click();
    await page.getByTestId('edit-version-open').getByRole('button', { name: 'Delete' }).click();
    await expect(page.getByText('Delete this version? It cannot be brought back.')).toBeVisible();
    await page.getByTestId('edit-version-delete-yes').click();
    await expect(rows(page).filter({ hasText: 'Two parts' })).toHaveCount(0);
    list = await versions(page, id);
    expect(list.find((v) => v.name === 'Kept before restore')?.auto).toBe(false);
    expect(list.some((v) => v.name === 'Two parts')).toBe(false);

    // Persisted: a reload shows the same list.
    const count = list.length;
    await page.reload();
    await editorUp(page);
    await tab(page).click();
    await expect(rows(page)).toHaveCount(count);
    await page.screenshot({ path: test.info().outputPath('versions-list.png') });
  } finally {
    await api(page, 'DELETE', `/api/edits/${id}`);
  }
  expect((await api(page, 'GET', `/api/edits/${id}/versions`)).status).toBe(404);
});
