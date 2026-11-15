import { test, expect } from '@playwright/test';
import { mongo, signIn } from './support/helpers';

const NAME = 'E2E booking check';
const cleanUp = () => mongo(`db.sessions.find({name:"${NAME}"}).forEach(s=>{db.projects.deleteOne({_id:s.projectId}); db.sessions.deleteOne({_id:s._id})})`);

test.beforeEach(cleanUp);
test.afterEach(cleanUp);

test('book a session, get the guest link, then cancel it', async ({ page }) => {
  await signIn(page);
  await page.goto('/dashboard/schedule?book=1');
  await page.locator('#b-name').fill(NAME, { timeout: 120_000 });
  await page.locator('#b-guests').fill('sam@example.com');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Book it' }).click();
  const booked = page.getByRole('region', { name: 'Booked' });
  await expect(booked).toBeVisible({ timeout: 60_000 });
  await expect(booked.getByRole('link', { name: /Add to Google Calendar/ })).toHaveAttribute('href', /calendar\.google\.com.*join%2F/);
  const row = page.getByRole('listitem').filter({ hasText: 'sam@example.com' });
  await expect(row).toContainText(NAME);
  // Quick takes never show up here: they are in the Library.
  await expect(page.getByText(/^Recording – /)).toHaveCount(0);
  await row.getByRole('button', { name: `More for ${NAME}` }).click();
  await page.getByRole('menuitem', { name: 'Cancel booking' }).click();
  await page.getByRole('menuitem', { name: 'Yes, cancel it' }).click();
  await expect(row).toHaveCount(0, { timeout: 20_000 });
});
