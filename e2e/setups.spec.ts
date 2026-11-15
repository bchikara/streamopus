import { test, expect } from '@playwright/test';
import { E2E, mongo, signIn } from './support/helpers';

/** Setups made by these tests: deleted after each one. */
const cleanUp = (since: number) => mongo(`const u=db.users.findOne({email:"${E2E.email}"}); db.setups.deleteMany({userId:u._id,createdAt:{$gt:new Date(${since})}})`);

test('one click on a template opens the scene editor; the name is changed there', async ({ page }) => {
  const since = Date.now();
  try {
    await signIn(page);
    await page.goto('/dashboard/setups');
    await page.getByRole('button', { name: /New setup/ }).first().click({ timeout: 120_000 });
    const gallery = page.getByRole('dialog', { name: 'Start a setup' });
    await expect(gallery).toBeVisible();
    await page.screenshot({ path: test.info().outputPath('gallery.png') });
    await gallery.getByRole('button', { name: /Interview/ }).click();
    await page.waitForURL(/\/dashboard\/setups\/[a-f0-9]{24}\/scenes/, { timeout: 60_000 });
    await expect(page.getByRole('button', { name: /Go live/ })).toBeVisible({ timeout: 60_000 });
    await page.screenshot({ path: test.info().outputPath('editor.png') });
    await page.getByRole('button', { name: /Rename|Setup name/ }).first().click();
    await page.getByRole('textbox', { name: 'Setup name' }).fill('E2E Interview');
    await page.keyboard.press('Enter');
    await expect.poll(() => mongo(`const u=db.users.findOne({email:"${E2E.email}"}); print(db.setups.countDocuments({userId:u._id,name:"E2E Interview"}))`), { timeout: 15_000 }).toBe('1');
  } finally { cleanUp(since); }
});
