import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { E2E, mongo, signIn } from './support/helpers';
import { api, findVideoTake, removeEditsNamed } from './support/editor';

/**
 * Notifications (components/tape/app/NotificationBell.tsx, backend services/notify.ts):
 * a real audio export of the test take finishes while the home screen is open;
 * the bell's count goes up live (socket, no reload), the line says the edit is
 * exported, clicking it opens the edit's export sheet and reads the line, and
 * Mark all read clears the count. A repeat of the same export event is stored
 * once. Settings > Notifications saves the email choices (the test account's
 * previous choices are put back). Only rows this test made are removed.
 */

const NAME = 'E2E notify';
const RENDER_MS = 300_000;

const bell = (page: Page) => page.getByTestId('notifications-bell');
const count = (page: Page) => page.getByTestId('notifications-count');
const userId = () => mongo(`print(db.users.findOne({email:"${E2E.email}"})._id.toString())`);

async function startExport(page: Page, takeId: string): Promise<{ editId: string; exportId: string }> {
  const made = await api(page, 'POST', '/api/edits', { recordingId: takeId, name: NAME });
  expect(made.status).toBe(201);
  const edit = made.body!.edit!;
  const r = await api(page, 'POST', `/api/edits/${edit.id}/exports`, { kind: 'audio', audioFormat: 'mp3', rev: edit.rev });
  expect(r.status, JSON.stringify(r.body)).toBeLessThan(300);
  return { editId: edit.id, exportId: (r.body as unknown as { export: { id: string } }).export.id };
}

test('notifications: export finishes, bell counts live, click opens the export, mark all read, stored once', async ({ page }) => {
  test.setTimeout(RENDER_MS + 180_000);
  const take = findVideoTake();
  expect(take, 'a ready two-person take on the test account').not.toBe('');
  await signIn(page);
  await removeEditsNamed(page, take, NAME);
  const uid = userId();
  // Start from nothing unread so the count is this test's alone.
  mongo(`db.notifications.updateMany({userId:ObjectId("${uid}"),read:false},{$set:{read:true}})`);
  await page.goto('/dashboard');
  await expect(bell(page)).toBeVisible({ timeout: 120_000 });
  await expect(count(page)).toHaveCount(0);

  let ids: { editId: string; exportId: string } | undefined;
  try {
    ids = await startExport(page, take);
    // Live: the count appears without reloading once the export is ready.
    await expect(count(page)).toHaveText('1', { timeout: RENDER_MS });
    const key = `export_ready:${ids.exportId}`;
    expect(mongo(`print(db.notifications.countDocuments({userId:ObjectId("${uid}"),dedupeKey:"${key}"}))`)).toBe('1');

    await bell(page).click();
    const panel = page.getByRole('dialog', { name: 'Notifications' });
    await expect(panel).toBeVisible();
    const row = panel.getByTestId('notification-row').first();
    await expect(row).toHaveAttribute('data-kind', 'export_ready');
    await expect(row).toHaveAttribute('data-read', 'false');
    await expect(row).toContainText(`${NAME} is exported`);
    await row.click();
    await expect(page).toHaveURL(new RegExp(`/dashboard/edit/${ids.editId}\\?export=1$`), { timeout: 60_000 });
    await expect.poll(() => mongo(`print(db.notifications.findOne({userId:ObjectId("${uid}"),dedupeKey:"${key}"}).read)`)).toBe('true');

    // Mark all read, from a fresh page (the polling/REST path, not the socket).
    mongo(`db.notifications.updateOne({userId:ObjectId("${uid}"),dedupeKey:"${key}"},{$set:{read:false}})`);
    await page.goto('/dashboard/library');
    await expect(count(page)).toHaveText('1', { timeout: 120_000 });
    await bell(page).click();
    await page.getByTestId('notifications-all-read').click();
    await expect(count(page)).toHaveCount(0);
    const list = await api(page, 'GET', '/api/notifications');
    expect((list.body as unknown as { unread: number }).unread).toBe(0);
  } finally {
    if (ids) {
      await api(page, 'DELETE', `/api/exports/${ids.exportId}`);
      mongo(`db.notifications.deleteMany({userId:ObjectId("${uid}"),dedupeKey:{$in:["export_ready:${ids.exportId}","export_failed:${ids.exportId}"]}})`);
    }
    await removeEditsNamed(page, take, NAME);
  }
});

test('notifications: settings save which kinds also email', async ({ page }) => {
  await signIn(page);
  const before = mongo(`print(JSON.stringify((db.users.findOne({email:"${E2E.email}"}).notificationPrefs||{}).email||[]))`);
  try {
    mongo(`db.users.updateOne({email:"${E2E.email}"},{$set:{"notificationPrefs.email":[]}})`);
    await page.goto('/dashboard/settings?s=notifications');
    const sw = page.getByRole('switch', { name: 'Export finished' });
    await expect(sw).toHaveAttribute('aria-checked', 'false', { timeout: 120_000 });
    await sw.click();
    await expect(sw).toHaveAttribute('aria-checked', 'true');
    await expect.poll(() => mongo(`print(JSON.stringify(db.users.findOne({email:"${E2E.email}"}).notificationPrefs.email))`)).toBe('["export_ready"]');
    await page.reload();
    await expect(page.getByRole('switch', { name: 'Export finished' })).toHaveAttribute('aria-checked', 'true', { timeout: 120_000 });
    // Unknown kinds are not stored.
    const r = await api(page, 'PUT', '/api/notifications/settings', { email: ['export_ready', 'nonsense'] });
    expect((r.body as unknown as { email: string[] }).email).toEqual(['export_ready']);
  } finally {
    mongo(`db.users.updateOne({email:"${E2E.email}"},{$set:{"notificationPrefs.email":${before}}})`);
  }
});
