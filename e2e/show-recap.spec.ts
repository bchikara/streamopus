import { test, expect } from './support/test';
import { E2E, bringOn, guestJoins, hostEntersStudio, mongo, newPerson, resetSession } from './support/helpers';

/**
 * After a show (P1-1, roles audit #22): the host's End lands on the recap
 * (components/tape/recap/RecapPage.tsx) with each person's upload status and
 * the clips; the guest gets the thank-you screen with what happens next and
 * the dismissible "Make your own show with Cue" line
 * (components/studio/ShowEndScreen.tsx). Clips need the transcription
 * service, which this stack does not run, so the test adds the detector's
 * output for the take and checks the recap links to it.
 */

const since = { at: 0 };
test.beforeEach(() => { resetSession(); since.at = Date.now(); });
test.afterEach(() => {
  mongo(`db.recordings.find({sessionId:ObjectId("${E2E.sessionId}"),createdAt:{$gt:new Date(${since.at})}}).forEach(r=>db.clips.deleteMany({recordingId:r._id}))`);
  mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{status:"scheduled"},$unset:{endedAt:1,startedAt:1}})`);
  resetSession();
});

test('end the show: host sees the recap with uploads and a clips link; the guest sees the thank-you', async ({ page: host, browser }) => {
  await hostEntersStudio(host);
  const { ctx, page: guest } = await newPerson(browser);
  await guestJoins(guest, 'E2E Guest');
  await bringOn(host, 'E2E Guest');

  await host.getByRole('button', { name: /^Record$/ }).click();
  await expect(host.getByText(/Recording (· )?\d+:\d\d/)).toBeVisible({ timeout: 30_000 });
  await host.waitForTimeout(6_000);
  await host.getByRole('button', { name: /^Stop/ }).first().click();

  // End for everyone right away: the host lands on the recap, not Today.
  await host.getByTitle('Leave or end the session').click();
  await host.getByRole('menuitem', { name: /End for everyone/ }).click();
  await host.getByRole('button', { name: /^End session$/ }).click();
  await host.waitForURL((u) => u.pathname === `/dashboard/recap/${E2E.sessionId}`, { timeout: 60_000 });
  await expect(host.getByText("That's a wrap")).toBeVisible({ timeout: 60_000 });

  // Who joined, each with an upload status, then every recording safe.
  const people = host.getByTestId('recap-person');
  await expect(people.filter({ hasText: 'E2E Guest' })).toBeVisible({ timeout: 60_000 });
  await expect(people.filter({ hasText: 'E2E Guest' })).toHaveAttribute('data-state', /uploading|finishing|saved/);
  await host.screenshot({ path: test.info().outputPath('recap-while-uploading.png'), fullPage: true });
  await expect(host.getByTestId('recap-safety')).toHaveText('Every recording is safe.', { timeout: 180_000 });
  await expect(people.filter({ hasText: 'E2E Guest' })).toHaveAttribute('data-state', 'saved');

  // The guest: thank-you with what happens next, and the growth line they can hide.
  await expect(guest.getByRole('heading', { name: 'Thanks for joining' })).toBeVisible({ timeout: 60_000 });
  await expect(guest.getByRole('list', { name: 'What happens next' })).toBeVisible();
  const growth = guest.getByTestId('end-growth');
  await expect(growth.getByRole('button', { name: /^(Sign up as E2E|Make your own show with Cue)$/ })).toBeVisible({ timeout: 180_000 }); // shown once their upload is safe
  await guest.screenshot({ path: test.info().outputPath('guest-thank-you.png') });
  await growth.getByRole('button', { name: 'Hide this' }).click();
  await expect(growth).toHaveCount(0);

  // Clips: the detector's output for this take shows as a link on the recap.
  const rid = mongo(`const r=db.recordings.find({sessionId:ObjectId("${E2E.sessionId}"),createdAt:{$gt:new Date(${since.at})}}).sort({createdAt:-1}).limit(1).toArray()[0]; print(r ? String(r._id) : "")`);
  expect(rid).not.toBe('');
  mongo(`const r=db.recordings.findOne({_id:ObjectId("${rid}")}); db.clips.insertMany([1,2,3].map(i=>({recordingId:r._id,projectId:r.projectId,userId:db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}).userId,startSec:i,endSec:i+3,score:70,createdAt:new Date()})))`);
  await host.reload();
  const link = host.getByTestId('recap-clips-link');
  await expect(link).toHaveText('See 3 clips', { timeout: 60_000 });
  await expect(link).toHaveAttribute('href', `/dashboard/library/${E2E.sessionId}?tab=moments`);
  await expect(host.getByRole('link', { name: /Schedule the next one/ })).toHaveAttribute('href', `/dashboard/schedule?next=${E2E.sessionId}`);
  await host.screenshot({ path: test.info().outputPath('recap-settled.png'), fullPage: true });
  await ctx.close();
});
