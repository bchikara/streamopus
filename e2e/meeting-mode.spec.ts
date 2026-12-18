import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium, type Browser, type Page } from '@playwright/test';
import { test, expect } from './support/test';
import { guestLeavesGreenRoom, mongo, signIn, SIGNED_OUT } from './support/helpers';

/**
 * Meeting mode end to end (components/studio/meeting, backend services/meetingLive.ts):
 * the host starts a meeting from Today, a guest joins by the link, both are told
 * "Transcribing this meeting — no audio or video is saved" on arrival and in a
 * lasting chip, there is no Record button and no scenes, the guest's speech
 * (Chrome's fake mic playing a spoken WAV made with macOS `say`) appears in the
 * live transcript under their name, the host pauses and resumes for everyone,
 * the guest opts out and back in, and after End the host lands on the meeting's
 * page in the Library with the saved transcript.
 *
 * Needs the local transcription service on :5002 (it is not started here).
 * The pure rules have their own checks: backend utils/__checks__/meeting-*.check.ts,
 * frontend lib/meeting/__checks__/.
 */

const NOTICE = 'Transcribing this meeting — no audio or video is saved';
const SPEECH = 'Good morning team. The launch plan is ready and the budget review moves to Thursday. Please send your notes before Friday.';

function speechWav(dir: string): string {
  const file = path.join(dir, 'meeting-speech.wav');
  if (!fs.existsSync(file)) {
    fs.mkdirSync(dir, { recursive: true });
    // Repeated so the fake mic (which loops the file) keeps talking through several windows.
    execFileSync('say', ['-o', file, '--data-format=LEI16@48000', `${SPEECH} ${SPEECH} ${SPEECH}`]);
  }
  return file;
}

function latestMeetingSession(): { id: string; token: string } {
  return JSON.parse(mongo('const s=db.sessions.find({kind:"meeting"}).sort({createdAt:-1}).limit(1).toArray()[0]; print(JSON.stringify({id:String(s._id),token:s.shareToken}))')) as { id: string; token: string };
}

/**
 * The host's "Enter studio". When it does not come (seen intermittently on CI-like stacks, never
 * reproduced locally), the failure carries what the green room showed: its buttons and their state,
 * the page's text, the console and failed requests, and a screenshot, so the next failure explains itself.
 */
async function enterStudio(host: Page, log: string[]): Promise<void> {
  try {
    await host.getByRole('button', { name: /Enter studio|Join now/i }).first().click({ timeout: 120_000 });
  } catch (err) {
    const state = await host.evaluate(() => ({
      url: location.href,
      buttons: [...document.querySelectorAll('button')].map((b) => `${(b.textContent ?? '').trim().slice(0, 60)}${b.disabled ? ' [disabled]' : ''}`).filter(Boolean),
      text: (document.querySelector('main') ?? document.body).innerText.slice(0, 2000),
    })).catch((e: unknown) => ({ url: host.url(), buttons: [] as string[], text: `page not readable: ${String(e)}` }));
    await host.screenshot({ path: test.info().outputPath('enter-studio-missing.png') }).catch(() => undefined);
    const report = [`url: ${state.url}`, `buttons: ${state.buttons.join(' | ')}`, `text:\n${state.text}`, `console and network:\n${log.slice(-60).join('\n')}`].join('\n');
    await test.info().attach('enter-studio-missing.txt', { body: report, contentType: 'text/plain' });
    throw new Error(`"Enter studio" did not come within 120 s.\n${report}\n${String(err)}`);
  }
}

let guestBrowser: Browser | null = null;
let made: { id: string; token: string } | null = null;

test.afterEach(async () => {
  await guestBrowser?.close();
  guestBrowser = null;
  if (made) mongo(`db.meetings.deleteMany({sessionId:ObjectId("${made.id}")}); db.sessions.deleteOne({_id:ObjectId("${made.id}")})`);
  made = null;
});

test('meeting: notice for everyone, no Record, live transcript with speakers, pause, opt-out, saved page', async ({ page: host }) => {
  test.setTimeout(420_000);
  const hostLog: string[] = [];
  host.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') hostLog.push(`${m.type()}: ${m.text().slice(0, 400)}`); });
  host.on('pageerror', (e) => hostLog.push(`pageerror: ${e.message.slice(0, 400)}`));
  host.on('requestfailed', (r) => hostLog.push(`requestfailed: ${r.method()} ${r.url().slice(0, 200)} ${r.failure()?.errorText ?? ''}`));
  host.on('response', (r) => { if (r.status() >= 400 && r.url().includes('/api/')) hostLog.push(`http ${r.status()}: ${r.request().method()} ${r.url().slice(0, 200)}`); });
  await signIn(host);
  await host.goto('/dashboard');
  await host.getByRole('button', { name: /Start a meeting/ }).click();
  await host.waitForURL(/\/studio\//, { timeout: 60_000 });
  made = latestMeetingSession();
  await expect(host.getByTestId('green-room-meeting')).toContainText(NOTICE);
  await enterStudio(host, hostLog);
  await expect(host.getByRole('tab', { name: 'People' })).toBeVisible({ timeout: 120_000 });

  // The notice on arrival and the lasting chip. Nothing that records or composes a show.
  await expect(host.getByTestId('meeting-join-notice')).toContainText(NOTICE);
  await host.getByRole('button', { name: 'Got it' }).click();
  await expect(host.getByTestId('meeting-chip')).toContainText(NOTICE);
  await expect(host.getByRole('button', { name: /^Record$/ })).toHaveCount(0);
  await expect(host.getByRole('button', { name: /Go live/ })).toHaveCount(0);
  await expect(host.getByText('Scenes', { exact: true })).toHaveCount(0);

  // The guest: a separate Chrome whose fake mic speaks. It needs the fake audio output too (as in
  // playwright.config.ts): without it Chrome's audio clock can stall, the mic level meter reads 0
  // and lib/meeting/recorder.ts drops every window as silence, so nothing is ever sent.
  guestBrowser = await chromium.launch({
    channel: 'chrome',
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${speechWav(test.info().outputDir)}`, '--autoplay-policy=no-user-gesture-required', '--disable-audio-output'],
  });
  const ctx = await guestBrowser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 900 }, storageState: SIGNED_OUT, baseURL: test.info().project.use.baseURL });
  const guest = await ctx.newPage();
  await guest.goto(`/join/${made.token}`);
  await expect(guest.getByText(NOTICE).first()).toBeVisible({ timeout: 60_000 });
  await guest.getByLabel('Your name').fill('Meeting Guest', { timeout: 120_000 });
  await guest.getByRole('button', { name: /Join now/i }).click();
  await guestLeavesGreenRoom(guest);
  await expect(guest.getByTestId('meeting-join-notice')).toContainText(NOTICE);
  await guest.getByRole('button', { name: 'Got it' }).click();
  await expect(guest.getByTestId('meeting-chip')).toContainText(NOTICE);
  await expect(guest.getByRole('button', { name: /^Record$/ })).toHaveCount(0);

  // Guests join a meeting muted with the camera off (live-large-meetings, docs/LARGE_MEETINGS.md),
  // and a muted mic is never sent to the transcript (lib/meeting/capture.ts shouldTranscribe). The
  // guest unmutes to talk, as in any meeting. Each person's own mic goes to the transcriber
  // (components/studio/meeting/useMeetingCapture.ts), so who is transcribed never depends on what
  // anyone's gallery page or voice slots receive.
  await expect(guest.getByTitle(/^Unmute your mic/)).toBeVisible({ timeout: 30_000 });
  await guest.getByTitle(/^Unmute your mic/).click();
  await expect(guest.getByTitle(/^Mute your mic/)).toBeVisible({ timeout: 30_000 });

  // Live lines under the guest's name, on both screens.
  const hostPanel = host.getByTestId('meeting-transcript');
  await expect(hostPanel.getByText('Meeting Guest').first()).toBeVisible({ timeout: 90_000 });
  await expect(hostPanel).toContainText(/launch|budget|morning|team/i, { timeout: 60_000 });
  await expect(guest.getByTestId('meeting-transcript').getByText('Meeting Guest').first()).toBeVisible({ timeout: 30_000 });
  await host.screenshot({ path: test.info().outputPath('meeting-live.png') });

  // The host pauses for everyone, then resumes.
  await host.getByRole('button', { name: 'Pause transcription' }).click();
  await expect(guest.getByTestId('meeting-chip')).toContainText('Transcription paused by the host');
  await expect(host.getByTestId('meeting-chip')).toContainText('Transcription paused by the host');
  await host.getByRole('button', { name: 'Resume transcription' }).click();
  await expect(guest.getByTestId('meeting-chip')).toContainText(NOTICE);

  // The guest opts out: the host sees it on their tile and in the panel; then back in.
  // The dock toggle (MeetingDock): its name starts with the visible caption (WCAG 2.5.3), then says what a press does.
  await guest.getByRole('button', { name: 'Transcribed, stop transcribing my mic' }).click();
  const optIn = guest.getByRole('button', { name: 'Not transcribed, transcribe my mic again' });
  await expect(optIn).toHaveAttribute('aria-pressed', 'false');
  await expect(guest.getByText('Not transcribed', { exact: true }).first()).toBeVisible();
  await expect(host.getByText('Not transcribed', { exact: true }).first()).toBeVisible({ timeout: 20_000 });
  await expect(host.getByText(/Not transcribed:\s*Meeting Guest/)).toBeVisible();
  await optIn.click();
  await expect(guest.getByRole('button', { name: 'Transcribed, stop transcribing my mic' })).toHaveAttribute('aria-pressed', 'true');
  await expect(host.getByText(/Not transcribed:/)).toHaveCount(0, { timeout: 20_000 });

  // End: the host lands on the meeting's page in the Library.
  await host.getByTitle('Leave or end the meeting').click();
  await host.getByRole('menuitem', { name: /End meeting/ }).click();
  await host.getByRole('button', { name: 'End meeting' }).click();
  await host.waitForURL(/\/dashboard\/library\/meeting\/[0-9a-f]{24}/, { timeout: 60_000 });
  const page = host.getByTestId('meeting-page-transcript');
  await expect(page.getByText('Meeting Guest').first()).toBeVisible({ timeout: 30_000 });
  await expect(page).toContainText(/launch|budget|morning|team/i);
  await expect(host.getByText('Transcript only. No audio or video was saved.')).toBeVisible();
  await expect(host.getByTestId('meeting-notes-summary')).toBeVisible();
  await host.getByLabel('Search the transcript').fill('budget');
  await expect(host.getByText(/\d+ matching line/)).toBeVisible();
  const srt = host.waitForEvent('download');
  await host.getByRole('button', { name: 'SRT' }).click();
  expect((await srt).suggestedFilename()).toMatch(/Transcript\.srt$/);
  await host.screenshot({ path: test.info().outputPath('meeting-page.png') });

  // Nothing was recorded: no takes in the meeting's session, no media for it.
  expect(mongo(`print(db.recordings.countDocuments({sessionId:ObjectId("${made.id}")}))`)).toBe('0');
  await ctx.close();
});
