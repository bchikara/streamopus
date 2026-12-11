import { test, expect, type Browser, type Page } from './support/test';
import { E2E_PRODUCER, SIGNED_OUT, ensureProducerAccount, mongo, signIn } from './support/helpers';
import { api } from './support/editor';

/**
 * What's new (components/tape/app/WhatsNew.tsx, backend services/whatsNew/):
 * staff write an entry in Admin > What's new (audited), the host sees the
 * lime dot on the app bar's gift button, opening the panel shows the entry
 * and clears the dot (also after a reload), closing the entry removes it for
 * the host only; staff remove it for everyone. A link that is not a Cue path
 * or https is refused.
 * Staff = the producer test account (E2E_PRODUCER), whose id must be in the
 * backend's SUPPORT_STAFF_IDS; without it the spec stops with that message.
 */

async function staffPage(browser: Browser): Promise<Page> {
  ensureProducerAccount();
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, storageState: SIGNED_OUT });
  const p = await ctx.newPage();
  await p.goto('/signin');
  await p.getByPlaceholder('you@example.com').fill(E2E_PRODUCER.email);
  await p.getByPlaceholder('Enter your password').fill(E2E_PRODUCER.password);
  await p.getByPlaceholder('Enter your password').press('Enter');
  await p.waitForURL((u) => !u.pathname.startsWith('/signin'), { timeout: 120_000 });
  const me = await api(p, 'GET', '/api/admin/me');
  if (me.status !== 200) throw new Error(`The staff test account is not staff (GET /api/admin/me ${me.status}). Start the backend with SUPPORT_STAFF_IDS=<id of ${E2E_PRODUCER.email}>.`);
  return p;
}

test('staff post a What\'s new entry; the host sees the dot, reads it and closes it', async ({ page, browser }) => {
  test.setTimeout(240_000);
  const stamp = Date.now();
  const title = `E2E new thing ${stamp}`;
  // Start from nothing unread for the host.
  mongo('db.whatsnewentries.updateMany({removedAt:null},{$set:{removedAt:new Date(),purgeAt:new Date()}})');
  const staff = await staffPage(browser);

  await staff.goto('/admin?tab=whats-new');
  await expect(staff.getByTestId('whats-new-form')).toBeVisible();
  await staff.getByTestId('whats-new-title').fill(title);
  await staff.getByTestId('whats-new-body').fill('Rebind any editor key in Settings.\nIt follows you to every computer.');
  await staff.getByTestId('whats-new-link').fill('javascript:alert(1)');
  await staff.getByTestId('whats-new-post').click();
  await expect(staff.getByTestId('whats-new-form').getByRole('alert')).toContainText('Cue path');
  await staff.getByTestId('whats-new-link').fill('/dashboard/settings?s=shortcuts');
  await staff.getByTestId('whats-new-post').click();
  await expect(staff.getByTestId('staff-whats-new-row').filter({ hasText: title })).toBeVisible();
  const entryId = mongo(`print(db.whatsnewentries.findOne({title:"${title}"})._id.toString())`);
  expect(mongo(`print(db.staffaudits.countDocuments({action:"whats-new.add","ref.id":"${entryId}"}))`)).toBe('1');

  // The host: the dot, then the panel, then no dot (and still none after a reload).
  await signIn(page);
  await page.goto('/dashboard');
  await expect(page.getByTestId('whats-new-dot')).toBeVisible();
  await page.getByTestId('whats-new-button').click();
  const entry = page.getByTestId('whats-new-entry').filter({ hasText: title });
  await expect(entry).toBeVisible();
  await expect(entry).toContainText('It follows you to every computer.');
  await expect(entry.getByRole('link', { name: 'Take a look' })).toHaveAttribute('href', '/dashboard/settings?s=shortcuts');
  await expect(page.getByTestId('whats-new-dot')).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId('whats-new-button')).toBeVisible();
  await expect(page.getByTestId('whats-new-dot')).toHaveCount(0);

  // Close it: gone for the host (after a reload too), still listed for staff.
  await page.getByTestId('whats-new-button').click();
  await page.getByTestId('whats-new-entry').filter({ hasText: title }).getByTestId('whats-new-dismiss').click();
  await expect(page.getByTestId('whats-new-entry').filter({ hasText: title })).toHaveCount(0);
  await page.reload();
  const view = (await api(page, 'GET', '/api/whats-new')).body as unknown as { entries: Array<{ id: string }> };
  expect(view.entries.some((e) => e.id === entryId)).toBe(false);
  await staff.reload();
  await expect(staff.getByTestId('staff-whats-new-row').filter({ hasText: title })).toBeVisible();

  // Staff remove it for everyone (audited).
  await staff.getByTestId('staff-whats-new-row').filter({ hasText: title }).getByRole('button', { name: 'Remove' }).click();
  await expect(staff.getByTestId('staff-whats-new-row').filter({ hasText: title })).toHaveCount(0);
  expect(mongo(`print(db.staffaudits.countDocuments({action:"whats-new.remove","ref.id":"${entryId}"}))`)).toBe('1');
  await staff.context().close();
});
