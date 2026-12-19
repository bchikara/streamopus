import type { Page } from '@playwright/test';
import { test, expect } from './support/test';
import { mongo, signIn } from './support/helpers';

/**
 * Recording a meeting -> the Library shows it (tracker mtg-recording-fixes;
 * backend services/meetingRecording.ts, frontend
 * components/tape/library/meetings/MeetingPage.tsx).
 *
 * The host starts a meeting, presses Record in People, stops, ends the
 * meeting and lands on its Library page, which says it was recorded (not
 * "No audio or video was saved") and links to the recording; the Library
 * session page lists the take with its video track.
 *
 * Needs the API with EGRESS_STUB=1 (the egress stand-in writes a short test
 * video at the recording's key at stop) and R2_* pointing at a local MinIO,
 * so the program-recording queue can attach the file. Set E2E_EGRESS_STUB=1
 * for this spec to run; skipped otherwise. Never a real LiveKit egress.
 */

const STUB = process.env.E2E_EGRESS_STUB === '1';
let made: string | null = null;

test.afterEach(async () => {
  if (!made) return;
  mongo(`const r=db.recordings.find({sessionId:ObjectId("${made}")}).toArray().map(x=>x._id); db.tracks.deleteMany({recordingId:{$in:r}}); db.recordings.deleteMany({_id:{$in:r}}); db.chatmessages.deleteMany({sessionId:ObjectId("${made}")}); db.meetings.deleteMany({sessionId:ObjectId("${made}")}); db.sessions.deleteOne({_id:ObjectId("${made}")})`);
  made = null;
});

function latestMeeting(): string {
  return mongo('const s=db.sessions.find({kind:"meeting"}).sort({createdAt:-1}).limit(1).toArray()[0]; print(String(s._id))').trim();
}

async function hostStartsMeeting(host: Page): Promise<string> {
  await signIn(host);
  await host.goto('/dashboard');
  // The Library meeting page is a notes meeting's page (a plain call keeps no transcript page): pick With notes.
  await host.getByRole('radio', { name: 'With notes' }).click();
  await host.getByRole('button', { name: /Start a meeting/ }).click();
  await host.waitForURL(/\/studio\//, { timeout: 60_000 });
  made = latestMeeting();
  await host.getByRole('button', { name: /Enter studio|Join now/i }).first().click({ timeout: 120_000 });
  await expect(host.getByTestId('meeting-gallery')).toBeVisible({ timeout: 120_000 });
  const gotIt = host.getByRole('button', { name: 'Got it' });
  if (await gotIt.isVisible().catch(() => false)) await gotIt.click();
  return made;
}

test('a recorded meeting shows its recording in the Library', async ({ page: host }) => {
  test.skip(!STUB, 'needs the API with EGRESS_STUB=1, R2_* on a local MinIO, and E2E_EGRESS_STUB=1');
  test.setTimeout(300_000);
  const sid = await hostStartsMeeting(host);

  // Record and stop from People (the host's room controls).
  await host.getByRole('tab', { name: 'People' }).click();
  await host.getByRole('button', { name: /^Record$/ }).click();
  await expect(host.getByRole('button', { name: 'Stop recording' })).toBeVisible({ timeout: 30_000 });
  expect(mongo(`print(db.recordings.countDocuments({sessionId:ObjectId("${sid}")}))`).trim()).toBe('1');
  await host.waitForTimeout(2_000);
  await host.getByRole('button', { name: 'Stop recording' }).click();
  await expect(host.getByRole('button', { name: /^Record$/ })).toBeVisible({ timeout: 30_000 });

  // End: the meeting's Library page says it was recorded and links to it once the file is attached.
  await host.getByTitle('Leave or end the meeting').click();
  await host.getByRole('menuitem', { name: /End meeting/ }).click();
  await host.getByRole('button', { name: 'End meeting' }).click();
  await host.waitForURL(/\/dashboard\/library\/meeting\/[0-9a-f]{24}/, { timeout: 60_000 });
  const line = host.getByTestId('meeting-video-line');
  await expect(line).toContainText('Recorded', { timeout: 30_000 });
  await expect(host.getByText('Transcript only. No audio or video was saved.')).toHaveCount(0);
  await expect.poll(async () => {
    await host.reload();
    return (await line.textContent({ timeout: 30_000 })) ?? '';
  }, { timeout: 120_000, intervals: [3_000] }).toContain('The video is in the Library');
  await host.screenshot({ path: test.info().outputPath('meeting-recorded.png') });

  // The link opens the session in the Library, with the recording and its video track.
  await line.getByRole('link', { name: 'Watch the recording' }).click();
  await host.waitForURL(new RegExp(`/dashboard/library/${sid}`), { timeout: 30_000 });
  // A session with one take opens straight on that take: its player, files saved (no take list to name it).
  await expect(host.locator('video').first()).toBeVisible({ timeout: 30_000 });
  await expect(host.getByText('Saved', { exact: true })).toBeVisible({ timeout: 30_000 });
  expect(mongo(`const r=db.recordings.findOne({sessionId:ObjectId("${sid}")}); print(r.status+":"+db.tracks.countDocuments({recordingId:r._id,sourceId:"program"}))`).trim()).toBe('ready:1');
});
