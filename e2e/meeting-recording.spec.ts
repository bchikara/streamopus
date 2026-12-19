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
 * session page lists the take with its video track. A recorded plain call
 * ("Just a call") ends on its recording and is listed in Meetings; an
 * unrecorded one ends on Today and is not listed (that test needs no stub).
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

async function hostStartsMeeting(host: Page, notes = true): Promise<string> {
  await signIn(host);
  await host.goto('/dashboard');
  // The Library meeting page is a notes meeting's page; a plain call ("Just a call") lands on its recording.
  await host.getByRole('radio', { name: notes ? 'With notes' : 'Just a call' }).click();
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

async function recordAndStop(host: Page): Promise<void> {
  await host.getByRole('tab', { name: 'People' }).click();
  await host.getByRole('button', { name: /^Record$/ }).click();
  await expect(host.getByRole('button', { name: 'Stop recording' })).toBeVisible({ timeout: 30_000 });
  await host.waitForTimeout(2_000);
  await host.getByRole('button', { name: 'Stop recording' }).click();
  await expect(host.getByRole('button', { name: /^Record$/ })).toBeVisible({ timeout: 30_000 });
}

async function endMeeting(host: Page): Promise<void> {
  await host.getByTitle('Leave or end the meeting').click();
  await host.getByRole('menuitem', { name: /End meeting/ }).click();
  await host.getByRole('button', { name: 'End meeting' }).click();
}

const meetingOf = (sid: string): string => mongo(`print(String(db.meetings.findOne({sessionId:ObjectId("${sid}")})._id))`).trim();

/**
 * A plain call ("Just a call", the default) that was recorded: End lands on the recording itself
 * (lib/meeting/afterCall.ts; Zoom and Teams link a call's recording to its player), not on Today;
 * the Library's Meetings list shows the call and opens the recording; its meeting page (by address)
 * says "No notes for this call" and never "Transcript only".
 */
test('a recorded plain call ends on its recording and is listed in Meetings', async ({ page: host }) => {
  test.skip(!STUB, 'needs the API with EGRESS_STUB=1, R2_* on a local MinIO, and E2E_EGRESS_STUB=1');
  test.setTimeout(300_000);
  const sid = await hostStartsMeeting(host, false);
  await expect(host.getByTestId('meeting-notes-on')).toBeVisible({ timeout: 30_000 });
  await recordAndStop(host);
  await endMeeting(host);

  // The recording's Library page: its player, then Saved once the file is attached.
  await host.waitForURL(new RegExp(`/dashboard/library/${sid}`), { timeout: 60_000 });
  await expect.poll(async () => {
    if (await host.getByText('Saved', { exact: true }).isVisible().catch(() => false)) return true;
    await host.reload();
    return false;
  }, { timeout: 120_000, intervals: [3_000] }).toBe(true);
  await expect(host.locator('video').first()).toBeVisible({ timeout: 30_000 });
  await host.screenshot({ path: test.info().outputPath('plain-call-recording.png') });

  // Listed in Meetings, opening the recording.
  const mid = meetingOf(sid);
  await host.goto('/dashboard/library?tab=meetings');
  const row = host.locator(`a[href="/dashboard/library/${sid}"]`);
  await expect(row).toBeVisible({ timeout: 30_000 });
  await expect(row).toContainText('Call recording');
  await row.click();
  await host.waitForURL(new RegExp(`/dashboard/library/${sid}`), { timeout: 30_000 });

  // Its meeting page by address: no notes, recorded, never "Transcript only".
  await host.goto(`/dashboard/library/meeting/${mid}`);
  await expect(host.getByTestId('meeting-no-notes')).toBeVisible({ timeout: 30_000 });
  await expect(host.getByTestId('meeting-video-line')).toContainText('Recorded');
  await expect(host.getByText(/Transcript only/)).toHaveCount(0);
});

/** A plain call that was not recorded ends calmly on Today, as before, and is not listed in Meetings. */
test('an unrecorded plain call ends on Today and is not listed', async ({ page: host }) => {
  test.setTimeout(240_000);
  const sid = await hostStartsMeeting(host, false);
  await expect(host.getByTestId('meeting-notes-on')).toBeVisible({ timeout: 30_000 });
  await endMeeting(host);
  await host.waitForURL(/\/dashboard\/?$/, { timeout: 60_000 });
  const mid = meetingOf(sid);
  await host.goto('/dashboard/library?tab=meetings');
  await expect(host.getByTestId('meetings-view-meetings')).toBeVisible({ timeout: 30_000 });
  await expect(host.locator(`a[href="/dashboard/library/meeting/${mid}"]`)).toHaveCount(0);
  await expect(host.locator(`a[href="/dashboard/library/${sid}"]`)).toHaveCount(0);
});
