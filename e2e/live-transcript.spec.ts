import http from 'node:http';
import { test, expect } from './support/test';
import { E2E, bringOn, guestJoins, hostEntersStudio, mongo, newPerson, resetSession } from './support/helpers';

/**
 * The studio's live transcript for the host and producers (tracker ai-live-transcript-tools;
 * frontend components/studio/liveTranscript, backend services/liveTranscript/): the host turns
 * it on from More > Live transcript, records a take, lines arrive under the speaker's name,
 * search lights the matches with "n of m", a highlighted line becomes a mark on the take
 * (with the line's words, at the line's end) that the Library and the Clipper read, and a
 * guest in the same take sees nothing new (no Live transcript in their More menu).
 *
 * Speech: a stub speech service on E2E_SPEECH_STUB_PORT stands in for Whisper (the API must
 * be started with TRANSCRIBE_PROVIDER=local and TRANSCRIPTION_API_URL pointing at that port);
 * it answers every window with one short sentence. Skipped when the port is not set.
 */

const STUB_PORT = Number(process.env.E2E_SPEECH_STUB_PORT || 0);
const SENTENCE = 'The launch moves to Thursday after the budget review.';
let stub: http.Server | null = null;

test.beforeAll(async () => {
  if (!STUB_PORT) return;
  stub = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      const words = SENTENCE.split(' ').map((text, i) => ({ start: 0.5 + i * 0.4, end: 0.85 + i * 0.4, text }));
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ success: true, transcript: { language: 'en', duration: 8, words } }));
    });
  });
  await new Promise<void>((resolve) => stub?.listen(STUB_PORT, '127.0.0.1', resolve));
});
test.afterAll(async () => { await new Promise<void>((resolve) => (stub ? stub.close(() => resolve()) : resolve())); });

test.beforeEach(() => {
  resetSession();
  mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$unset:{liveTranscript:1}})`);
});

test('live transcript: on, lines, search, highlight to a take mark; guests see nothing new', async ({ page: host, browser }) => {
  test.skip(!STUB_PORT, 'needs E2E_SPEECH_STUB_PORT and an API pointed at it');
  test.setTimeout(300_000);
  await hostEntersStudio(host);
  const guest = await newPerson(browser);
  await guestJoins(guest.page, 'Riley');
  await bringOn(host, 'Riley');

  await host.getByRole('tab', { name: 'More panels' }).click();
  await host.getByRole('menuitem', { name: 'Live transcript' }).click();
  const panel = host.getByRole('dialog', { name: 'Live transcript' }).or(host.locator('aside, section').filter({ has: host.getByRole('heading', { name: 'Live transcript' }) })).first();
  await expect(host.getByTestId('live-state')).toContainText('Guests see nothing new');
  await host.getByRole('switch', { name: 'Live transcript' }).click();
  await expect(host.getByRole('switch', { name: 'Live transcript' })).toHaveAttribute('aria-checked', 'true');
  await expect(host.getByTestId('live-state')).toContainText('while you record');

  // The guest's More menu has no Live transcript.
  const guestMore = guest.page.getByRole('tab', { name: 'More panels' });
  if (await guestMore.count()) {
    await guestMore.click();
    await expect(guest.page.getByRole('menuitem', { name: 'Live transcript' })).toHaveCount(0);
    await guest.page.keyboard.press('Escape');
  }

  await host.getByRole('button', { name: /^Record$/ }).click();
  await expect(host.getByText(/Recording (· )?\d+:\d\d/)).toBeVisible({ timeout: 30_000 });
  const lines = host.getByTestId('live-line');
  await expect(lines.first()).toContainText('launch moves to Thursday', { timeout: 90_000 });
  // Both people on stage are transcribed (each browser sends its own mic).
  await expect.poll(() => mongo(`const s=db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}); print(db.livetranscriptlines.distinct("speakerId",{takeId:String(s.activeRecordingId)}).length)`), { timeout: 90_000 }).toBe('2');
  await expect(lines.filter({ hasText: 'Riley' }).first()).toBeVisible({ timeout: 30_000 });
  // Lines flowing: no state line above them.
  await expect(host.getByTestId('live-state')).toHaveCount(0);

  await host.getByTestId('live-search').fill('thursday budget');
  await expect(host.getByTestId('live-match-count')).toHaveText(/^\d+ of \d+$/);
  await expect(panel.locator('mark').first()).toBeVisible();
  await host.getByTestId('live-search').fill('nothing like this');
  await expect(host.getByTestId('live-match-count')).toHaveText('No matches');
  await host.getByTestId('live-search').fill('');

  const highlights = () => mongo(`const s=db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}); print(db.markers.countDocuments({takeId:String(s.activeRecordingId),lineId:{$exists:true}}))`);
  const first = lines.first();
  await first.hover();
  await first.getByRole('button', { name: /^Highlight for clips/ }).click();
  await expect(first).toHaveAttribute('data-marked', '1');
  await expect(first).toContainText('Highlighted for clips');
  const mark = JSON.parse(mongo(`const s=db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}); const m=db.markers.findOne({takeId:String(s.activeRecordingId),lineId:{$exists:true}}); const l=db.livetranscriptlines.findOne({lineId:m.lineId}); print(JSON.stringify({label:m.label,at:m.atMs,end:l.endMs}))`)) as { label: string; at: number; end: number };
  expect(mark.label).toContain('launch moves to Thursday');
  expect(mark.at).toBe(mark.end);
  await host.screenshot({ path: test.info().outputPath('live-transcript.png') });

  // Taking it back removes the mark.
  await first.getByRole('button', { name: /^Remove highlight/ }).click();
  await expect(first).not.toHaveAttribute('data-marked', '1');
  await expect.poll(() => highlights()).toBe('0');
  await first.getByRole('button', { name: /^Highlight for clips/ }).click();
  await expect.poll(() => highlights()).toBe('1');

  // The guest's API answer carries nothing but on/off.
  const guestView = await guest.page.evaluate(async ({ api, id }) => {
    const r = await fetch(`${api}/api/sessions/${id}/live-transcript`, { credentials: 'include' });
    return (await r.json()) as Record<string, unknown>;
  }, { api: process.env.E2E_API_URL ?? 'https://localhost:8000', id: E2E.sessionId });
  expect(Object.keys(guestView).sort()).toEqual(['on', 'success']);

  await host.getByRole('button', { name: /^Stop/ }).first().click();
  await guest.ctx.close();
});
