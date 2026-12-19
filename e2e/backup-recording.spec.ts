import { test, expect } from './support/test';
import { E2E, bringOn, guestJoins, hostEntersStudio, mongo, newPerson, resetSession } from './support/helpers';

/**
 * The server's backup copy of each person (tracker rec-backup-cloud; backend
 * services/backupCopy/, queues/backupCopyQueue.ts; Library BackupNote.tsx).
 *
 * A guest closes their tab in the middle of a take, so their own recording
 * never finishes uploading and they never declare the take complete. The take
 * still assembles: the guest's part comes from the backup LiveKit recorded on
 * the server, and the Library says "Used the backup copy for E2E Guest".
 *
 * Needs a LiveKit egress worker writing to the storage the backend uses, and
 * the backend started with REC_BACKUP_WAIT_MIN=0 (the wait for the guest's own
 * upload) so the test does not wait half an hour. Without egress the test is
 * skipped: the take must still save the host, and that is asserted first.
 *
 * Decision and timing math have checks without a browser:
 *   cd backend && npx tsx src/services/backupCopy/__checks__/backup-plan.check.ts
 *   cd backend && npx tsx src/services/backupCopy/__checks__/backup-egress.check.ts
 */

const latestTake = (since: number) => `db.recordings.find({sessionId:ObjectId("${E2E.sessionId}"),createdAt:{$gt:new Date(${since})}}).sort({createdAt:-1}).limit(1).toArray()[0]`;
const backupFiles = (since: number) => Number(mongo(`const r=${latestTake(since)}; print(r && r.backupCopy ? r.backupCopy.pieces.length : 0)`));
const backupUsedFor = (since: number) => mongo(`const r=${latestTake(since)}; print(r && r.backupCopy && r.backupCopy.used ? r.backupCopy.used.map(u=>u.name+":"+u.whole).join(",") : "")`);
const takeStatus = (since: number) => mongo(`const r=${latestTake(since)}; print(r ? r.status : "none")`);

test.beforeEach(() => { resetSession(); });
test.afterEach(() => { resetSession(); });

test('a guest closes the tab mid-take: the take assembles with their backup copy and says so', async ({ page: host, browser }) => {
  test.setTimeout(8 * 60_000);
  await host.addInitScript(() => { try { window.localStorage.setItem('cue:record-countdown-sec', '0'); } catch { /* fresh profile */ } });
  await hostEntersStudio(host);
  const { ctx, page: guest } = await newPerson(browser);
  await guestJoins(guest, 'E2E Guest');
  await bringOn(host, 'E2E Guest');

  const since = Date.now();
  await host.getByRole('button', { name: /^Record$/ }).click();
  await expect(host.getByText(/Recording · \d+:\d\d/)).toBeVisible({ timeout: 30_000 });
  await expect(guest.getByText('You’re being recorded').first()).toBeVisible({ timeout: 30_000 });
  await host.waitForTimeout(8_000);

  // The guest's browser goes away mid-take: no final upload, no "take complete".
  await guest.route('**/api/**', (route) => route.abort());
  await ctx.close();
  await host.waitForTimeout(6_000);
  await host.getByRole('button', { name: /^Stop/ }).first().click();

  // The host's own part always saves, backup or not.
  await expect.poll(() => takeStatus(since), { timeout: 150_000 }).toMatch(/ready|processing/);
  test.skip(backupFiles(since) === 0, 'No LiveKit egress on this machine: the backup copy is not recorded here.');

  await expect.poll(() => backupUsedFor(since), { timeout: 5 * 60_000, intervals: [5_000] }).toContain('E2E Guest:true');
  await expect.poll(() => takeStatus(since), { timeout: 120_000 }).toBe('ready');
  const guestTracks = Number(mongo(`const r=${latestTake(since)}; const g=db.users.findOne({name:"E2E Guest"},{_id:1},{sort:{createdAt:-1}}); print(db.tracks.countDocuments({recordingId:r._id,participantId:g._id,status:{$ne:"error"}}))`));
  expect(guestTracks).toBeGreaterThan(0);

  await host.goto(`/dashboard/library/${E2E.sessionId}`);
  await expect(host.getByText(/Used the backup copy for E2E Guest/).first()).toBeVisible({ timeout: 60_000 });
  await host.screenshot({ path: test.info().outputPath('library-backup-note.png') });
});
