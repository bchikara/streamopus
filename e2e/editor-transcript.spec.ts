import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { E2E, mongo, signIn } from './support/helpers';

/**
 * Editing by transcript in the editor (components/tape/edit/transcript, the
 * "Transcript" side panel) on a take of real speech: select words by dragging
 * and delete them (struck through, the edit gets shorter, the cut edges sit
 * between words, never inside one); playback skips the cut; scrolling away
 * while it plays is not fought; restore gives back the exact clips; keyboard
 * select, undo and redo; search with next; Clean up: review a silence, play
 * it, remove and restore it, remove all as one undo step; filler words
 * reviewed the same way; everything is saved across a reload.
 *
 * The take is the spec's own: "E2E speech take" in the show "E2E speech", a
 * still picture with about two and a half minutes of macOS `say` speech and real pauses,
 * transcribed by the local transcription service. It is made on the first run
 * (a few minutes) and kept for the next ones. Before, the spec took the
 * account's take with the most words: on a seeded stack that is the camera
 * take with the made-up CI transcript (scripts/ci/e2e-takes.mjs), whose sound
 * is a tone with no pauses, so Clean up found no silence; a short take could
 * not scroll 1000 px; and a take whose files were gone never played.
 * Speech-to-text leaves filler words out, so two are added to the server's
 * answer for real words of the take.
 * Every edit made here is named "E2E transcript ..." and deleted at the end.
 */

const API = process.env.E2E_API_URL ?? 'https://localhost:8000';
const NAME = 'E2E transcript';
const SPEECH_SHOW = 'E2E speech';
const SPEECH_TAKE = 'E2E speech take';
/** Enough words for the list to scroll well past 1000 px. */
const MIN_WORDS = 300;

interface Word { start: number; end: number; text: string }
type Clip = { start: number; end: number };
type Body = { edit?: { id: string; doc: { clips: Clip[] } }; edits?: Array<{ id: string; name: string }>; transcript?: { words: Word[] }; show?: { id: string } } | null;

/** The spec's speech take when it exists with its transcript and every track ready, else "". */
function findSpeechTake(): string {
  return mongo(`
    const u=db.users.findOne({email:"${E2E.email}"})._id;
    const ps=db.projects.find({userId:u}).toArray().map(p=>p._id);
    let hit="";
    db.recordings.find({projectId:{$in:ps},name:"${SPEECH_TAKE}"}).sort({createdAt:-1}).forEach(r=>{
      if (hit) return;
      const t=db.transcripts.findOne({recordingId:r._id},{words:1});
      if (!t || t.words.length<${MIN_WORDS}) return;
      if (db.tracks.countDocuments({recordingId:r._id})===0 || db.tracks.countDocuments({recordingId:r._id,status:{$ne:"ready"}})>0) return;
      hit=r._id.toString();
    });
    print(hit)`);
}

/** About two and a half minutes of talk with pauses of 0.7-1.5 s, as a small video. */
function makeSpeechVideo(dir: string): string {
  const parts = Array.from({ length: 4 }, (_, i) => [
    `Part ${i + 1}. Welcome back to the studio, everyone. [[slnc 1200]] Today we are talking about recording a podcast at home, and why the room matters. [[slnc 900]]`,
    'Thanks for having me. Recording at home used to be hard, but the tools are much better now. [[slnc 1500]]',
    'What changed for you? Was it the microphone, the room, or the software you record with? [[slnc 800]]',
    'Mostly the room. A quiet room matters more than an expensive microphone, honestly. [[slnc 1100]]',
    'That is a great point. People spend money on gear before they fix the room they record in. [[slnc 1300]]',
    'So what would you tell someone starting today? [[slnc 700]] Start with what you have, find the quietest corner, and record a short test before every show. [[slnc 1000]]',
    'Listen back with headphones, fix one thing at a time, and keep going. [[slnc 900]]',
  ].join(' '));
  const text = path.join(dir, 'speech.txt');
  fs.writeFileSync(text, `${parts.join(' ')} Thank you so much for joining us today, and see you next week.`);
  const aiff = path.join(dir, 'speech.aiff');
  execFileSync('say', ['-r', '230', '-o', aiff, '-f', text]);
  const video = path.join(dir, 'E2E speech take.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x305080:s=320x240:r=15', '-i', aiff, '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ar', '48000', video]);
  return video;
}

/** The speech take: found, or made, uploaded into its own show and transcribed (needs `say` and the transcription service). */
async function speechTake(page: Page): Promise<string> {
  const found = findSpeechTake();
  if (found) return found;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-e2e-speech-'));
  try {
    const video = makeSpeechVideo(dir);
    const show = (await api(page, 'POST', '/api/projects', { name: SPEECH_SHOW })).body?.show?.id;
    expect(show).toBeTruthy();
    const status = await page.evaluate(async ([data, name, showId, base]) => {
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      const form = new FormData();
      form.append('file', new Blob([bytes], { type: 'video/mp4' }), `${name}.mp4`);
      form.append('projectId', showId);
      form.append('name', name);
      const r = await fetch(`${base}/api/upload`, { method: 'POST', credentials: 'include', body: form });
      return r.status;
    }, [fs.readFileSync(video).toString('base64'), SPEECH_TAKE, show!, API] as const);
    expect(status).toBeLessThan(300);
    await expect.poll(findSpeechTake, { timeout: 600_000, intervals: [5000], message: `"${SPEECH_TAKE}" was not transcribed: is the transcription service running (TRANSCRIPTION_API_URL)?` }).not.toBe('');
    return findSpeechTake();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const api = (page: Page, method: string, path: string, body?: unknown): Promise<{ status: number; body: Body }> => page.evaluate(async ([m, p, b, base]) => {
  const r = await fetch(`${base}${p}`, { method: m as string, credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
}, [method, path, body, API] as const);

async function removeTestEdits(page: Page, takeId: string): Promise<void> {
  const list = await api(page, 'GET', `/api/edits?recordingId=${takeId}`);
  for (const e of list.body?.edits ?? []) if (e.name.startsWith(NAME)) await api(page, 'DELETE', `/api/edits/${e.id}`);
}

const seconds = (stamp: string) => stamp.split(':').reduce((sum, part) => sum * 60 + Number(part), 0);
const total = async (page: Page) => seconds(await page.getByTestId('edit-total').innerText());
const saved = (page: Page) => expect(page.locator('[data-testid="edit-save"][data-save="saved"]')).toBeVisible();
const word = (page: Page, i: number) => page.locator(`[data-testid="transcript-words"] [data-w="${i}"]`);
const status = (page: Page) => page.getByTestId('transcript-status');
const clipsOf = async (page: Page, id: string) => (await api(page, 'GET', `/api/edits/${id}`)).body!.edit!.doc.clips;

async function openTranscript(page: Page, id: string): Promise<void> {
  await page.goto(`/dashboard/edit/${id}`);
  await expect(page.getByRole('region', { name: 'Timeline' })).toBeVisible({ timeout: 120_000 });
  await page.getByRole('tab', { name: 'Transcript' }).click();
  await expect(page.getByTestId('transcript-turn').first()).toBeVisible({ timeout: 60_000 });
}

async function drag(page: Page, from: number, to: number): Promise<void> {
  const a = (await word(page, from).boundingBox())!;
  const b = (await word(page, to).boundingBox())!;
  await page.mouse.move(a.x + 3, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + 12, a.y + a.height / 2, { steps: 2 });
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 6 });
  await page.mouse.up();
}

interface Ctx { page: Page; id: string; words: Word[]; length: number }
type Probe = { time: number; probe(): Array<{ error: number }> };

/** Plays for `ms` and reports, every frame, the edit's clock, the take time each file is really at, and the state of the marked word. */
const watchPlayback = (page: Page, ms: number, cut: Clip) => page.evaluate(async ([wait, from, to]) => {
  const p = (window as unknown as { __cuePlayer: Probe }).__cuePlayer;
  const out: Array<{ t: number; media: number[]; state: string | null }> = [];
  const t0 = performance.now();
  while (performance.now() - t0 < wait) {
    const source = p.time < from ? p.time : p.time + (to - from);
    out.push({ t: p.time, media: p.probe().map((x) => source + x.error), state: document.querySelector('[data-testid="transcript-words"] [data-active]')?.getAttribute('data-state') ?? null });
    await new Promise((r) => requestAnimationFrame(r));
  }
  return out;
}, [ms, cut.start, cut.end] as const);

/** Drag across words 6..9 and delete; the cut sits between words; playback jumps over it. */
async function deleteAndPlay({ page, id, words }: Ctx): Promise<void> {
  const before = await total(page);
  await drag(page, 6, 9);
  await expect(status(page)).toContainText('4 words');
  await page.keyboard.press('Delete');
  for (const i of [6, 7, 8, 9]) await expect(word(page, i)).toHaveAttribute('data-state', 'removed');
  await expect(word(page, 5)).toHaveAttribute('data-state', 'kept');
  await expect(word(page, 10)).toHaveAttribute('data-state', 'kept');
  await expect(page.getByRole('button', { name: 'Undo Removed 4 words' })).toBeEnabled();
  expect(await total(page)).toBeLessThan(before);
  await saved(page);
  const clips = await clipsOf(page, id);
  expect(clips).toHaveLength(2);
  // The cut edges sit between words: not before the kept word ends, not after the next kept word starts.
  expect(clips[0].end).toBeGreaterThanOrEqual(words[5].end - 0.0005);
  expect(clips[0].end).toBeLessThanOrEqual(words[6].start + 0.0005);
  expect(clips[1].start).toBeGreaterThanOrEqual(words[9].end - 0.0005);
  expect(clips[1].start).toBeLessThanOrEqual(words[10].start + 0.0005);
  await page.screenshot({ path: test.info().outputPath('transcript-removed.png') });

  // Play across the cut: the clock runs on, the files jump from the cut's start to its end, and no removed word is ever marked.
  const cut = { start: clips[0].end, end: clips[1].start };
  await word(page, 3).click();
  await page.keyboard.press('Space');
  const seen = await watchPlayback(page, Math.round((cut.start - words[3].start + 1.5) * 1000), cut);
  await page.keyboard.press('Space');
  expect(seen[seen.length - 1].t).toBeGreaterThan(cut.start + 0.5);
  expect(seen.filter((s) => s.state === 'removed')).toHaveLength(0);
  expect(seen.filter((s) => s.media.some((m) => m > cut.start + 0.1 && m < cut.end - 0.1))).toHaveLength(0);
  const after = seen.find((s) => s.t > cut.start + 0.3)!;
  for (const m of after.media) expect(m).toBeGreaterThan(cut.end);
}

/** Scrolling away while it plays is respected: the view stays put and offers the way back. */
async function scrollAway(page: Page): Promise<void> {
  await page.keyboard.press('Space');
  const list = page.getByTestId('transcript-words');
  await list.hover();
  await page.mouse.wheel(0, 3000);
  await page.waitForTimeout(400);
  const at = await list.evaluate((el) => el.scrollTop);
  expect(at).toBeGreaterThan(1000);
  await page.waitForTimeout(1500);
  expect(await list.evaluate((el) => el.scrollTop)).toBe(at);
  await page.getByRole('button', { name: 'Back to the playhead' }).click();
  await expect(list.locator('[data-active]')).toBeVisible();
  await page.keyboard.press('Space');
  await list.evaluate((el) => { el.scrollTop = 0; });
}

/** Restore with R (the exact clips come back), keyboard selection, undo and redo, search. */
async function restoreKeysSearch({ page, id, words, length }: Ctx): Promise<void> {
  // A click on struck-through words picks the whole cut.
  await word(page, 7).click();
  await expect(status(page)).toContainText('4 words');
  await page.keyboard.press('r');
  await expect(word(page, 7)).toHaveAttribute('data-state', 'kept');
  await saved(page);
  const clips = await clipsOf(page, id);
  expect(clips).toHaveLength(1);
  expect(clips[0].start).toBe(0);
  expect(clips[0].end).toBeCloseTo(length, 2);

  await word(page, 12).click();
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('Shift+ArrowRight');
  await expect(status(page)).toContainText('3 words');
  await page.keyboard.press('Backspace');
  await expect(word(page, 14)).toHaveAttribute('data-state', 'removed');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(word(page, 14)).toHaveAttribute('data-state', 'kept');
  await page.keyboard.press('Shift+ControlOrMeta+z');
  await expect(word(page, 14)).toHaveAttribute('data-state', 'removed');
  await expect(page.getByRole('button', { name: 'Undo Removed 3 words' })).toBeEnabled();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(word(page, 12)).toHaveAttribute('data-state', 'kept');

  // Search: count, previous wraps to the last match, far down the take, and brings it into view.
  const target = words[words.length - 20].text.replace(/[^\p{L}\p{N}]/gu, '');
  await page.getByRole('searchbox', { name: 'Find in transcript' }).fill(target);
  await expect(page.getByTestId('transcript-match-count')).toContainText(/1 of \d+/);
  await page.keyboard.press('Shift+Enter');
  await expect(page.getByTestId('transcript-match-count')).toContainText(/(\d+) of \1/);
  await expect(word(page, words.length - 20)).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('transcript-search.png') });
  await page.getByRole('button', { name: 'Clear search' }).click();
}

/** Clean up: silences found, one played, removed and restored on its own; "Remove all" is one undo step. Returns the kept seconds. */
async function cleanSilences({ page, id }: Ctx): Promise<number> {
  await page.getByRole('button', { name: 'Clean up', exact: true }).click();
  const silences = page.getByTestId('cleanup-silences');
  await expect(silences).toBeVisible({ timeout: 120_000 });
  await silences.getByRole('slider', { name: 'Silences longer than' }).fill('0.5');
  await expect.poll(async () => Number(await silences.getByTestId('cleanup-count').innerText())).toBeGreaterThan(0);
  const found = Number(await silences.getByTestId('cleanup-count').innerText());
  await expect(silences.getByTestId('cleanup-totals')).toContainText(/Removes .+ in \d+ places?/);
  await silences.getByRole('button', { name: 'Review' }).click();
  const first = silences.getByTestId('cleanup-item').first();
  const full = await total(page);
  await first.getByRole('button', { name: /^Play/ }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __cuePlayer: { getState(): { playing: boolean } } }).__cuePlayer.getState().playing)).toBe(true);
  await page.keyboard.press('k');
  await first.getByRole('button', { name: 'Remove' }).click();
  await expect(first).toHaveAttribute('data-out', 'true');
  await expect(page.getByRole('button', { name: 'Undo Removed a silence' })).toBeEnabled();
  await first.getByRole('button', { name: 'Restore' }).click();
  await expect(first).not.toHaveAttribute('data-out', 'true');
  expect(await total(page)).toBe(full);
  await page.screenshot({ path: test.info().outputPath('transcript-cleanup.png') });
  await silences.getByRole('button', { name: /^Remove all/ }).click();
  await expect(page.getByRole('button', { name: new RegExp(`^Undo Removed (${found} silences|a silence)$`) })).toBeEnabled();
  await expect(silences.getByTestId('cleanup-totals')).toContainText('removed');
  expect(await total(page)).toBeLessThan(full);
  await saved(page);
  const clips = await clipsOf(page, id);
  expect(clips.length).toBeGreaterThanOrEqual(Math.min(2, found));
  return clips.reduce((sum, c) => sum + c.end - c.start, 0);
}

/** Filler words: each can be removed and restored alone; "Remove all" is one step and undo brings them all back. */
async function cleanFillers({ page }: Ctx): Promise<void> {
  const fillers = page.getByTestId('cleanup-filler-words');
  await expect(fillers.getByTestId('cleanup-count')).toHaveText('2');
  await fillers.getByRole('button', { name: 'Review' }).click();
  const first = fillers.getByTestId('cleanup-item').first();
  await first.getByRole('button', { name: 'Remove' }).click();
  await expect(first).toHaveAttribute('data-out', 'true');
  await expect(page.getByRole('button', { name: 'Undo Removed a filler word' })).toBeEnabled();
  await first.getByRole('button', { name: 'Restore' }).click();
  await expect(first).not.toHaveAttribute('data-out', 'true');
  const full = await total(page);
  await fillers.getByRole('button', { name: /^Remove all/ }).click();
  await expect(page.getByRole('button', { name: 'Undo Removed 2 filler words' })).toBeEnabled();
  expect(await total(page)).toBeLessThan(full);
  await page.getByRole('button', { name: 'Transcript', exact: true }).click();
  await expect(word(page, FILLER_WORDS[0])).toHaveAttribute('data-state', 'removed');
  await expect(word(page, FILLER_WORDS[1])).toHaveAttribute('data-state', 'removed');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(word(page, FILLER_WORDS[0])).toHaveAttribute('data-state', 'kept');
  expect(await total(page)).toBe(full);
}

/** Words of the take offered as filler words (see the note at the top). */
const FILLER_WORDS = [20, 30];

test('editor transcript: delete words by text, play across, restore, search, clean up, saved', async ({ page }) => {
  test.setTimeout(900_000);
  await signIn(page);
  const takeId = await speechTake(page);
  await removeTestEdits(page, takeId);
  const made = await api(page, 'POST', '/api/edits', { recordingId: takeId, name: NAME });
  expect(made.status).toBe(201);
  const id = made.body!.edit!.id;
  const words = (await api(page, 'GET', `/api/recordings/${takeId}/transcript`)).body!.transcript!.words;
  expect(words.length).toBeGreaterThan(40);
  await page.route('**/api/edits/*/cleanup*', async (route) => {
    const answer = await route.fetch();
    const fillers = FILLER_WORDS.map((i) => ({ id: `f-${i}`, kind: 'filler', text: words[i].text, start: words[i].start, end: words[i].end, wordIndex: i, wordCount: 1 }));
    await route.fulfill({ status: answer.status(), json: { ...(await answer.json() as object), ...(answer.status() === 200 ? { fillers } : {}) } });
  });
  const ctx: Ctx = { page, id, words, length: made.body!.edit!.doc.clips[0].end };
  try {
    await openTranscript(page, id);
    await deleteAndPlay(ctx);
    await scrollAway(page);
    await restoreKeysSearch(ctx);
    const kept = await cleanSilences(ctx);
    await cleanFillers(ctx);
    await saved(page);

    // Reload: the cuts are still there.
    await openTranscript(page, id);
    expect(await total(page)).toBeCloseTo(kept, 0);
    await page.screenshot({ path: test.info().outputPath('transcript-reloaded.png') });
  } finally {
    await removeTestEdits(page, takeId);
  }
});
