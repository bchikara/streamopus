import { test, expect } from './support/test';
import { guestLeavesGreenRoom, mongo, signIn, SIGNED_OUT } from './support/helpers';

/**
 * Plain calls ("Just a call", tracker mtg-plain-call; design in docs/proposals/mtg-plain-call.md):
 *
 * 1. Home starts a meeting as just a call by default: the join page and green room say nothing is
 *    transcribed, and in the room there is no transcript chip, no join card, no Transcript or
 *    Assistant tab and no "Transcribed" switch. The host presses "Turn on notes": the guest gets the
 *    join card and the chip without reloading, the chat says who turned notes on, and the tabs appear.
 * 2. The booking form's "Notes: Off / On" row is saved on the session (off by default).
 *
 * Does not need the transcription service: no speech is checked here (meeting-mode.spec.ts does).
 * Server rules: backend services/__checks__/meeting-plain-call-db.check.ts.
 */

const NOTICE = 'Transcribing this meeting — no audio or video is saved';

function latestMeeting(): { id: string; token: string; notes: string | null } {
  return JSON.parse(mongo('const s=db.sessions.find({kind:"meeting"}).sort({createdAt:-1}).limit(1).toArray()[0]; print(JSON.stringify({id:String(s._id),token:s.shareToken,notes:s.meetingNotes||null}))')) as { id: string; token: string; notes: string | null };
}

let made: string[] = [];

test.afterEach(async () => {
  for (const id of made) mongo(`db.meetings.deleteMany({sessionId:ObjectId("${id}")}); db.chatmessages.deleteMany({sessionId:ObjectId("${id}")}); db.sessions.deleteOne({_id:ObjectId("${id}")})`);
  made = [];
});

test('just a call: nothing about AI until the host turns on notes, then everyone is told', async ({ page: host, browser }) => {
  test.setTimeout(300_000);
  await signIn(host);
  await host.addInitScript(() => { try { localStorage.removeItem('cue:meeting-notes'); } catch { /* first visit */ } });
  await host.goto('/dashboard');
  const pick = host.getByTestId('home-meeting');
  await expect(pick.getByRole('radio', { name: 'Just a call' })).toHaveAttribute('aria-checked', 'true');
  await expect(pick).toContainText('No transcript');
  await pick.getByRole('button', { name: /Start a meeting/ }).click();
  await host.waitForURL(/\/studio\//, { timeout: 60_000 });
  const m = latestMeeting();
  made.push(m.id);
  expect(m.notes).toBe('off');
  await expect(host.getByTestId('green-room-meeting')).toContainText('Just a call');
  await host.getByRole('button', { name: /Enter studio|Join now/i }).first().click({ timeout: 120_000 });
  await expect(host.getByRole('tab', { name: 'People' })).toBeVisible({ timeout: 120_000 });

  // A plain call: nothing about transcripts or AI.
  await expect(host.getByTestId('meeting-chip')).toHaveCount(0);
  await expect(host.getByTestId('meeting-join-notice')).toHaveCount(0);
  await expect(host.getByRole('tab', { name: 'Transcript' })).toHaveCount(0);
  await expect(host.getByRole('tab', { name: 'Assistant' })).toHaveCount(0);
  await expect(host.getByRole('button', { name: /Transcribed/ })).toHaveCount(0);
  await expect(host.getByTestId('meeting-notes-on')).toHaveText('Turn on notes');

  // A guest by the link is told it is just a call, and sees no notes control.
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 800 }, storageState: SIGNED_OUT, baseURL: test.info().project.use.baseURL });
  const guest = await ctx.newPage();
  await guest.goto(`/join/${m.token}`);
  await expect(guest.getByTestId('join-meeting-notice')).toContainText('Just a call — nothing is transcribed.', { timeout: 60_000 });
  await guest.getByLabel('Your name').fill('Plain Guest', { timeout: 120_000 });
  await guest.getByRole('button', { name: /Join now/i }).click();
  await guestLeavesGreenRoom(guest);
  await expect(guest.getByRole('tab', { name: 'People' })).toBeVisible({ timeout: 120_000 });
  await expect(guest.getByTestId('meeting-chip')).toHaveCount(0);
  await expect(guest.getByTestId('meeting-join-notice')).toHaveCount(0);
  await expect(guest.getByTestId('meeting-notes-on')).toHaveCount(0);

  // The host turns on notes: everyone gets the card and the chip, and the chat says who.
  await host.getByTestId('meeting-notes-on').click();
  await expect(guest.getByTestId('meeting-join-notice')).toContainText(NOTICE, { timeout: 30_000 });
  await expect(guest.getByTestId('meeting-chip')).toContainText(NOTICE);
  await expect(host.getByTestId('meeting-join-notice')).toContainText(NOTICE);
  await expect(host.getByTestId('meeting-notes-on')).toHaveCount(0);
  await expect(host.getByRole('button', { name: 'Pause transcription' })).toBeVisible();
  await expect(guest.getByRole('tab', { name: 'Transcript' })).toBeVisible();
  await guest.getByRole('button', { name: 'Got it' }).click();
  await guest.getByRole('tab', { name: 'Chat' }).click();
  await expect(guest.getByText(/turned on notes/)).toBeVisible({ timeout: 30_000 });
  await host.screenshot({ path: test.info().outputPath('plain-call-notes-on.png') });
  await ctx.close();
});

test('booking a meeting: Notes Off by default, On is saved', async ({ page }) => {
  test.setTimeout(120_000);
  await signIn(page);
  for (const choice of ['Off', 'On'] as const) {
    await page.goto('/dashboard/schedule?book=1');
    await page.getByLabel('What is it?').fill(`Plain call check ${choice}`);
    await page.getByRole('radiogroup', { name: 'Kind' }).getByRole('radio', { name: 'Meeting' }).click();
    const notes = page.getByTestId('booking-notes');
    await expect(notes.getByRole('radio', { name: 'Off' })).toHaveAttribute('aria-checked', 'true');
    if (choice === 'On') await notes.getByRole('radio', { name: 'On' }).click();
    await page.getByRole('button', { name: 'Book it' }).click();
    await expect.poll(() => latestMeeting().notes, { timeout: 30_000 }).toBe(choice === 'On' ? 'on' : 'off');
    made.push(latestMeeting().id);
  }
});
