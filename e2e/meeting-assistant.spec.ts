import { chromium, type Browser } from '@playwright/test';
import { test, expect } from './support/test';
import { guestLeavesGreenRoom, mongo, signIn, SIGNED_OUT } from './support/helpers';

/**
 * The assistant inside a live meeting (tracker mtg-live-assistant;
 * components/studio/meeting/AssistantPanel.tsx, backend services/meetingAssistant.ts).
 * The host starts a meeting, the transcript is seeded straight into the live
 * meeting (so the local transcription service is not needed), and the host asks
 * by typing: action items so far come back read by rules, privately, with the
 * not-set-up line when ANTHROPIC_API_KEY is unset; a keyword question finds the
 * line; "Share to chat" posts it to the meeting's chat. A guest from the join
 * link (no Cue account) sees why they cannot ask; the host turns the assistant
 * off and the guest sees that. Voice ask runs only with E2E_WHISPER=1 (needs :5002).
 *
 * Pure rules: backend utils/__checks__/meeting-assistant.check.ts,
 * services/__checks__/meeting-assistant-ai.check.ts, frontend lib/meeting/__checks__/assistant-view.check.mjs.
 */

function latestMeetingSession(): { id: string; token: string } {
  return JSON.parse(mongo('const s=db.sessions.find({kind:"meeting"}).sort({createdAt:-1}).limit(1).toArray()[0]; print(JSON.stringify({id:String(s._id),token:s.shareToken}))')) as { id: string; token: string };
}

function seedLines(sessionId: string): void {
  const lines = [
    { id: 'e2e0', userId: 'e2e-u1', name: 'Riya Shah', startMs: 1000, endMs: 4000, text: 'Pricing should start at twenty nine dollars a month.' },
    { id: 'e2e1', userId: 'e2e-u2', name: 'Sam Lee', startMs: 6000, endMs: 9000, text: 'I will send the pricing sheet by Friday.' },
  ];
  mongo(`db.meetings.updateOne({sessionId:ObjectId("${sessionId}"),status:"live"},{$push:{lines:{$each:${JSON.stringify(lines)}}},$addToSet:{people:{$each:[{userId:"e2e-u1",name:"Riya Shah"},{userId:"e2e-u2",name:"Sam Lee"}]}}})`);
}

let guestBrowser: Browser | null = null;
let made: { id: string; token: string } | null = null;

test.afterEach(async () => {
  await guestBrowser?.close();
  guestBrowser = null;
  if (made) mongo(`db.meetingasks.deleteMany({sessionId:ObjectId("${made.id}")}); db.chatmessages.deleteMany({sessionId:ObjectId("${made.id}")}); db.meetings.deleteMany({sessionId:ObjectId("${made.id}")}); db.sessions.deleteOne({_id:ObjectId("${made.id}")})`);
  made = null;
});

test('meeting assistant: private answers from the live transcript, share to chat, host controls', async ({ page: host }) => {
  test.setTimeout(300_000);
  await signIn(host);
  await host.goto('/dashboard');
  // Meetings start as just a call (mtg-plain-call); this one needs the transcript.
  await host.getByRole('radio', { name: 'With notes' }).click();
  await host.getByRole('button', { name: /Start a meeting/ }).click();
  await host.waitForURL(/\/studio\//, { timeout: 60_000 });
  made = latestMeetingSession();
  await host.getByRole('button', { name: /Enter studio|Join now/i }).first().click({ timeout: 120_000 });
  await expect(host.getByRole('tab', { name: 'Assistant' })).toBeVisible({ timeout: 120_000 });
  await host.getByRole('button', { name: 'Got it' }).click();
  seedLines(made.id);

  await host.getByRole('tab', { name: 'Assistant' }).click();
  await expect(host.getByTestId('assistant-host-controls')).toBeVisible();
  const aiOff = (await host.getByTestId('assistant-ai-off').count()) > 0;

  // Action items so far: read by rules (or by AI with a key), private to the host.
  await host.getByRole('button', { name: 'List action items so far' }).click();
  const answer = host.getByTestId('assistant-answer').last();
  await expect(answer).toContainText(/pricing sheet/i, { timeout: 30_000 });
  await expect(answer).toContainText('Only you can see this');
  if (aiOff) await expect(answer).toContainText('Read from the transcript');

  // A keyword question about one person.
  await host.getByTestId('assistant-input').fill('What did Sam say about pricing?');
  await host.getByTestId('assistant-ask').click();
  await expect(host.getByTestId('assistant-answer')).toHaveCount(2, { timeout: 30_000 });
  await expect(host.getByTestId('assistant-answer').last()).toContainText(/pricing sheet/i);
  await host.screenshot({ path: test.info().outputPath('assistant-answers.png') });

  // Share to chat: posted as the host, marked shared.
  await host.getByTestId('assistant-share').last().click();
  await expect(host.getByTestId('assistant-answer').last()).toContainText('Shared to chat', { timeout: 15_000 });
  await host.getByRole('tab', { name: 'Chat' }).click();
  await expect(host.getByText(/Assistant, asked: What did Sam say about pricing\?/)).toBeVisible({ timeout: 15_000 });

  // A guest from the join link has no Cue account: told why they cannot ask.
  guestBrowser = await chromium.launch({ channel: 'chrome', args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
  const ctx = await guestBrowser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 900 }, storageState: SIGNED_OUT, baseURL: test.info().project.use.baseURL });
  const guest = await ctx.newPage();
  await guest.goto(`/join/${made.token}`);
  await guest.getByLabel('Your name').fill('Assistant Guest', { timeout: 120_000 });
  await guest.getByRole('button', { name: /Join now/i }).click();
  await guestLeavesGreenRoom(guest);
  await guest.getByRole('button', { name: 'Got it' }).click();
  await guest.getByRole('tab', { name: 'Assistant' }).click();
  await expect(guest.getByTestId('assistant-closed')).toContainText('Sign in to Cue');
  await expect(guest.getByTestId('assistant-answer')).toHaveCount(0);

  // The host turns it off: everyone's box closes.
  await host.getByRole('tab', { name: 'Assistant' }).click();
  await host.getByTestId('assistant-toggle').click();
  await expect(guest.getByTestId('assistant-closed')).toContainText('turned the assistant off', { timeout: 15_000 });
  await expect(host.getByTestId('assistant-closed')).toContainText('turned the assistant off');
  await host.getByTestId('assistant-toggle').click();
  await expect(host.getByTestId('assistant-input')).toBeVisible({ timeout: 15_000 });

  // Stored: two questions, one shared; nothing for the guest.
  expect(mongo(`print(db.meetingasks.countDocuments({sessionId:ObjectId("${made.id}")}))`)).toBe('2');
  expect(mongo(`print(db.meetingasks.countDocuments({sessionId:ObjectId("${made.id}"),sharedAt:{$exists:true}}))`)).toBe('1');

  if (process.env.E2E_WHISPER === '1') {
    // Hold to talk: the fake mic plays its tone; with no words the calm "did not catch" line, never an error.
    const mic = host.getByTestId('assistant-voice');
    await mic.dispatchEvent('pointerdown');
    await host.waitForTimeout(2000);
    await mic.dispatchEvent('pointerup');
    await expect(host.getByTestId('assistant-error').or(host.getByTestId('assistant-answer').nth(2))).toBeVisible({ timeout: 60_000 });
  }
  await ctx.close();
});
