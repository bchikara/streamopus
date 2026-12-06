import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from './support/test';
import { API_URL, mongo, signIn } from './support/helpers';

/**
 * Repeating bookings (backend services/series/, frontend components/tape/schedule/):
 * book a weekly series from Bookings, see its next 4 dates each with the repeat chip,
 * change one date only, change "this and following", cancel one date (the window makes
 * the next), and check the guest's calendar file and the series .ics carry an RRULE.
 * The backend runs with EMAIL_MODE=outbox (e2e/README.md).
 */

const NAME = 'E2E weekly series';
const GUEST = 'series-guest@example.test';
const OUTBOX = process.env.E2E_OUTBOX_DIR ?? path.resolve(__dirname, '../backend/.outbox');

interface Mail { to: string; subject: string; icalEvent?: { method: string; content: string } }
const mailsTo = (to: string): Mail[] => (fs.existsSync(OUTBOX) ? fs.readdirSync(OUTBOX).filter((f) => f.endsWith('.json')).sort()
  .map((f) => JSON.parse(fs.readFileSync(path.join(OUTBOX, f), 'utf8')) as Mail).filter((m) => m.to === to) : []);
const unfold = (s: string) => s.replace(/\r\n /g, '');

const cleanUp = () => mongo(`db.sessionseries.find({name:"${NAME}"}).forEach(s=>{db.projects.deleteOne({_id:s.projectId}); db.sessions.deleteMany({seriesId:s._id}); db.sessionseries.deleteOne({_id:s._id})}); db.sessions.deleteMany({name:"${NAME}"})`);

test.beforeEach(cleanUp);
test.afterEach(cleanUp);

test('book a weekly series, change one date, change following, cancel one; the invite has an RRULE', async ({ page }) => {
  await signIn(page);
  const before = mailsTo(GUEST).length;
  await page.goto('/dashboard/schedule?book=1');
  await page.locator('#b-name').fill(NAME, { timeout: 120_000 });
  await page.locator('#b-time').fill('10:00');
  await page.locator('#b-repeat').selectOption('weekly');
  await page.getByLabel('How many times').fill('10');
  await page.locator('#b-guests').fill(GUEST);
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Book it' }).click();
  await expect(page.getByRole('region', { name: 'Booked' })).toBeVisible({ timeout: 60_000 });

  // The next 4 dates are real bookings, each with the repeat chip.
  const rows = page.getByRole('listitem').filter({ hasText: NAME });
  await expect(rows).toHaveCount(4, { timeout: 30_000 });
  await expect(rows.first().getByTestId('series-chip')).toContainText(/Weekly on/);
  await page.screenshot({ path: test.info().outputPath('series-booked.png'), fullPage: true });

  // One invite with the series calendar event.
  await expect.poll(() => mailsTo(GUEST).length, { timeout: 30_000 }).toBeGreaterThan(before);
  const invite = mailsTo(GUEST).at(-1);
  expect(unfold(invite?.icalEvent?.content ?? '')).toMatch(/RRULE:FREQ=WEEKLY;INTERVAL=1;BYDAY=[A-Z]{2};COUNT=10/);
  expect(unfold(invite?.icalEvent?.content ?? '')).toContain('BEGIN:VTIMEZONE');

  // The host's own .ics for the series carries the RRULE too.
  const seriesId = mongo(`print(String(db.sessionseries.findOne({name:"${NAME}"})._id))`);
  const ics = await page.request.get(`${API_URL}/api/series/${seriesId}/ics`);
  expect(ics.ok()).toBeTruthy();
  expect(unfold(await ics.text())).toMatch(/RRULE:FREQ=WEEKLY/);

  // Change only the second date: 12:00.
  await rows.nth(1).getByRole('button', { name: `More for ${NAME}` }).click();
  await page.getByRole('menuitem', { name: 'Edit this date' }).click();
  await page.locator('#b-time').fill('12:00');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(rows.nth(1).getByTestId('series-chip')).toContainText('this date changed', { timeout: 30_000 });
  await expect.poll(() => unfold(mailsTo(GUEST).at(-1)?.icalEvent?.content ?? ''), { timeout: 30_000 }).toMatch(/RECURRENCE-ID/);

  // This and following from the third date: 15:00.
  await rows.nth(2).getByRole('button', { name: `More for ${NAME}` }).click();
  await page.getByRole('menuitem', { name: 'Edit this date' }).click();
  await page.getByRole('radio', { name: 'This and following' }).click();
  await page.locator('#b-time').fill('15:00');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect.poll(() => mongo(`print(db.sessionseries.countDocuments({name:"${NAME}"}))`), { timeout: 30_000 }).toBe('2');
  await expect.poll(() => mongo(`const s=db.sessionseries.findOne({name:"${NAME}",splitFrom:{$exists:true}}); print(db.sessions.find({seriesId:s._id,status:"scheduled"}).toArray().map(x=>x.startTime).join(","))`), { timeout: 30_000 }).toMatch(/^15:00(,15:00)+$/);
  await page.screenshot({ path: test.info().outputPath('series-after-following.png'), fullPage: true });

  // The old series keeps its first 2 dates; the new one has its next 4: 6 bookings.
  await page.reload();
  await expect(rows).toHaveCount(6, { timeout: 30_000 });

  // Cancel one date of the new series: it leaves the list and the window makes the next one (still 6).
  await rows.nth(2).getByRole('button', { name: `More for ${NAME}` }).click();
  await page.getByRole('menuitem', { name: 'Cancel booking' }).click();
  await page.getByRole('menuitem', { name: 'Cancel this date' }).click();
  await expect.poll(() => mongo(`print(db.sessionseries.findOne({name:"${NAME}",splitFrom:{$exists:true}}).exdates.length)`), { timeout: 30_000 }).toBe('1');
  await expect.poll(() => unfold(mailsTo(GUEST).at(-1)?.icalEvent?.content ?? ''), { timeout: 30_000 }).toMatch(/METHOD:CANCEL[\s\S]*RECURRENCE-ID/);
  await page.reload();
  await expect(rows).toHaveCount(6, { timeout: 30_000 });
  await page.screenshot({ path: test.info().outputPath('series-after-cancel.png'), fullPage: true });
});
