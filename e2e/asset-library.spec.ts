import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from './support/test';
import { E2E, mongo, signIn } from './support/helpers';
import { sceneMedia, type SceneMedia } from './support/sceneMedia';
import { addSource, dropSetups, layersOf, makeSetup, openEditor, pick, props, saved } from './support/scenes';

/**
 * The asset library (Library > Assets, backend /api/assets): a picture uploaded there is tagged and found by
 * its tag, picked in a scene's Image source through "From your library", the library then says where it is
 * used with a link to that setup, and deleting it asks "Used in 1 place ... Remove anyway?" first. Runs on
 * the test account only; every row and file it makes is removed at the end.
 */

test.use({ actionTimeout: 20_000 });

let media: SceneMedia;
test.beforeAll(() => { media = sceneMedia(); });
test.afterAll(() => { if (media) fs.rmSync(media.dir, { recursive: true, force: true }); });

const userExpr = `db.users.findOne({email:"${E2E.email}"})`;
const dropAssets = (since: number) => mongo(`const u=${userExpr}; db.assets.deleteMany({userId:u._id,createdAt:{$gt:new Date(${since})}}); db.assetfolders.deleteMany({userId:u._id,createdAt:{$gt:new Date(${since})}})`);
const assetRow = (name: string) => JSON.parse(mongo(`const u=${userExpr}; print(JSON.stringify(db.assets.findOne({userId:u._id,name:"${name}"})))`)) as { src: string; tags: string[] } | null;

test('Asset library: upload, tag, search, use in a scene, usage shown, delete asks first', async ({ page }) => {
  test.setTimeout(300_000);
  const since = Date.now();
  const name = `E2E library logo ${since}`;
  try {
    await signIn(page);
    await page.goto('/dashboard/library?tab=assets');
    await expect(page.getByTestId('assets-view')).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId('asset-storage')).toContainText(/Everything you store: .* of .* on /);

    // Upload straight into the library.
    const png = { name: `${name}.png`, mimeType: 'image/png', buffer: fs.readFileSync(media.png) };
    await page.getByTestId('asset-file-input').setInputFiles(png);
    const detail = page.getByTestId('asset-detail');
    await expect(detail.getByTestId('asset-name')).toHaveValue(name, { timeout: 60_000 });
    await expect(detail.getByTestId('asset-usages')).toHaveCount(0);
    await expect(detail).toContainText('Not used anywhere yet.');

    // Tag it, then find it by the tag (and not by an unrelated word).
    await detail.getByTestId('asset-tags').fill('e2e-brand, Logo');
    await detail.getByTestId('asset-tags').press('Enter');
    await expect.poll(() => assetRow(name)?.tags ?? []).toEqual(['e2e-brand', 'logo']);
    await page.getByTestId('asset-search').fill('#e2e-brand');
    await expect(page.locator(`[data-testid="asset-item"][data-asset-name="${name}"]`)).toBeVisible();
    await page.getByTestId('asset-search').fill('zebra-not-a-file');
    await expect(page.getByText('Nothing matches that.')).toBeVisible();
    await page.getByTestId('asset-search').fill('');

    // Use it in a scene's Image source through the picker.
    const setupId = await makeSetup(page, `E2E library setup ${since}`, [{ id: 's1', name: 'Main', layers: [] }]);
    await openEditor(page, setupId);
    await addSource(page, 'Image', 'E2E library image');
    await pick(page, 'E2E library image');
    await props(page).getByTestId('from-library').first().click();
    const picker = page.getByTestId('library-picker');
    await expect(picker).toBeVisible();
    await picker.getByTestId('asset-search').fill('#e2e-brand');
    await picker.locator(`[data-testid="asset-item"][data-asset-name="${name}"]`).click();
    await picker.getByTestId('picker-use').click();
    await expect(picker).toBeHidden();
    await saved(page);
    const src = assetRow(name)?.src;
    expect(src).toMatch(/^\/api\/setups\/assets\/[0-9a-f-]{36}\.png$/);
    expect(layersOf(setupId, 's1').find((l) => l.name === 'E2E library image')?.props.src).toBe(src);

    // The library now says where it is used, with a link to the setup.
    await page.goto('/dashboard/library?tab=assets');
    await page.getByTestId('asset-search').fill(name);
    await page.locator(`[data-testid="asset-item"][data-asset-name="${name}"]`).click();
    const usages = page.getByTestId('asset-detail').getByTestId('asset-usages');
    await expect(usages).toContainText(`E2E library setup ${since}`, { timeout: 90_000 });
    await expect(usages.getByRole('link', { name: `E2E library setup ${since}` })).toHaveAttribute('href', `/dashboard/setups/${setupId}/scenes`);

    // Delete warns first; keeping it changes nothing; "Remove anyway" removes it.
    await page.getByTestId('asset-detail').getByTestId('asset-delete').click();
    const confirm = page.getByTestId('asset-delete-confirm');
    await expect(confirm).toContainText('Used in 1 place');
    await expect(confirm).toContainText('Remove anyway?');
    await confirm.getByRole('button', { name: 'Keep it' }).click();
    expect(assetRow(name)).not.toBeNull();
    await page.getByTestId('asset-detail').getByTestId('asset-delete').click();
    await page.getByTestId('asset-delete-yes').click();
    await expect(page.locator(`[data-testid="asset-item"][data-asset-name="${name}"]`)).toHaveCount(0);
    expect(assetRow(name)).toBeNull();
    await page.screenshot({ path: test.info().outputPath(path.join('asset-library-after-delete.png')) });
  } finally {
    dropSetups(since);
    dropAssets(since);
  }
});
