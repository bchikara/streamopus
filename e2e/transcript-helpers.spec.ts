import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { E2E, mongo, signIn } from './support/helpers';

/**
 * Transcript helpers (components/tape/edit/transcript: TextFixes, CorrectBar,
 * SpeakerEditor, useFillers; library/TakeTranscriptText; backend
 * PATCH /api/recordings/:id/transcript/speakers) on the test account's take
 * with the most words, in the editor and in the Library:
 * a double click opens Correct; Enter saves one word, the edit's clips and
 * length do not change (a correction never cuts), the transcript on the
 * server has it, and the panel's Undo puts it back; Correct all names the
 * count first and changes every word that says the same; Escape cancels.
 * A click on a speaker's name renames them (the stored label on the words is
 * untouched), "These are the same person" merges two, Undo puts the names
 * back. Show fillers marks Clean up's fillers and one click cuts one, which
 * the editor's own undo brings back. The Library take page does the same.
 * Every edit made here is named "E2E transcript helpers" and deleted at the
 * end; word fixes and speaker names left by a failure are put back in
 * `finally`.
 */

const API = process.env.E2E_API_URL ?? 'https://localhost:8000';
const NAME = 'E2E transcript helpers';

interface Word { start: number; end: number; text: string; speaker?: string }
interface Speaker { id: string; name?: string; sameAs?: string }
type Clip = { start: number; end: number };
type Body = { edit?: { id: string; doc: { clips: Clip[] } }; edits?: Array<{ id: string; name: string }>; transcript?: { words: Word[]; speakers?: Speaker[]; fillers?: Array<[number, number]> }; speakers?: Speaker[] } | null;

function findTake(): string {
  return mongo(`
    const u=db.users.findOne({email:"${E2E.email}"})._id;
    const ps=db.projects.find({userId:u}).toArray().map(p=>p._id);
    const recs=db.recordings.find({projectId:{$in:ps}},{_id:1}).toArray().map(r=>r._id);
    let best="",n=0;
    db.transcripts.find({recordingId:{$in:recs}},{recordingId:1,words:1}).forEach(t=>{
      if (t.words.length<=n || db.tracks.countDocuments({recordingId:t.recordingId,status:{$ne:"ready"}})>0 || db.tracks.countDocuments({recordingId:t.recordingId})===0) return;
      n=t.words.length; best=t.recordingId.toString();
    });
    print(best)`);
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
const transcript = async (page: Page, takeId: string) => (await api(page, 'GET', `/api/recordings/${takeId}/transcript`)).body!.transcript!;
const clipsOf = async (page: Page, id: string) => (await api(page, 'GET', `/api/edits/${id}`)).body!.edit!.doc.clips;
const core = (t: string) => t.replace(/[^\p{L}\p{N}']/gu, '').toLowerCase();

/** A word (by its letters) said at least three times, and where. */
function repeatedWord(words: Word[]): { text: string; at: number[] } {
  const seen = new Map<string, number[]>();
  words.forEach((w, i) => { const c = core(w.text); if (c.length >= 5) seen.set(c, [...(seen.get(c) ?? []), i]); });
  for (const [text, at] of seen) if (at.length >= 3) return { text, at };
  throw new Error('no word is said three times');
}

interface Ctx { page: Page; id: string; takeId: string; words: Word[] }

async function openTranscript(page: Page, id: string): Promise<void> {
  await page.goto(`/dashboard/edit/${id}`);
  await expect(page.getByRole('region', { name: 'Timeline' })).toBeVisible({ timeout: 120_000 });
  await page.getByRole('tab', { name: 'Transcript' }).click();
  await expect(page.getByTestId('transcript-turn').first()).toBeVisible({ timeout: 60_000 });
}

/** Double click, type, Enter: one word fixed on the server, the edit untouched; Undo puts it back; Escape cancels. */
async function correctOne({ page, id, takeId, words }: Ctx): Promise<void> {
  const i = 12;
  const full = await total(page);
  await word(page, i).dblclick();
  await expect(page.getByTestId('correct-bar')).toBeVisible();
  await page.getByTestId('correct-input').fill('Zzcuefix');
  await page.keyboard.press('Enter');
  await expect(status(page)).toContainText('Corrected');
  await expect(word(page, i)).toContainText('Zzcuefix');
  expect((await transcript(page, takeId)).words[i].text).toBe('Zzcuefix');
  expect((await transcript(page, takeId)).words[i].start).toBe(words[i].start);
  expect(await total(page)).toBe(full);
  expect(await clipsOf(page, id)).toHaveLength(1);
  await page.screenshot({ path: test.info().outputPath('helpers-correct.png') });
  await page.getByTestId('transcript-undo').click();
  await expect(word(page, i)).toContainText(words[i].text.trim());
  expect((await transcript(page, takeId)).words[i].text).toBe(words[i].text);
  // Escape cancels without saving.
  await word(page, i).dblclick();
  await page.getByTestId('correct-input').fill('Nothingsaved');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('correct-bar')).toHaveCount(0);
  expect((await transcript(page, takeId)).words[i].text).toBe(words[i].text);
}

/** Correct all names the count before it changes anything, then fixes every one; Undo puts them all back. */
async function correctAll({ page, takeId, words }: Ctx): Promise<void> {
  const rep = repeatedWord(words);
  await word(page, rep.at[0]).scrollIntoViewIfNeeded();
  await word(page, rep.at[0]).click();
  await page.getByTestId('transcript-correct').click();
  await page.getByTestId('correct-input').fill('Zzcueall');
  const all = page.getByTestId('correct-all');
  await expect(all).toContainText(new RegExp(`Correct all ${rep.at.length} `));
  await all.click();
  await expect(status(page)).toContainText(`Corrected ${rep.at.length}`);
  const fixed = (await transcript(page, takeId)).words;
  expect(fixed.filter((w) => w.text.includes('Zzcueall'))).toHaveLength(rep.at.length);
  expect(fixed.every((w, k) => w.start === words[k].start && w.end === words[k].end)).toBe(true);
  await page.getByTestId('transcript-undo').click();
  await expect.poll(async () => (await transcript(page, takeId)).words.filter((w) => w.text.includes('Zzcueall')).length).toBe(0);
}

/** Rename a speaker from their name, merge two when there are two; the words keep their labels; Undo puts names back. */
async function speakers({ page, takeId, words }: Ctx): Promise<void> {
  const labels = [...new Set(words.map((w) => w.speaker).filter(Boolean))];
  if (labels.length === 0) { test.info().annotations.push({ type: 'note', description: 'no speaker labels: rename not exercised' }); return; }
  await page.getByTestId('transcript-speaker').first().click();
  await page.getByTestId('speaker-name').fill('E2E Host');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('transcript-speaker').first()).toHaveText('E2E Host');
  const t = await transcript(page, takeId);
  expect(t.speakers?.some((s) => s.name === 'E2E Host')).toBe(true);
  expect(t.words.map((w) => w.speaker)).toEqual(words.map((w) => w.speaker));
  await page.screenshot({ path: test.info().outputPath('helpers-rename.png') });
  if (labels.length > 1) {
    const other = page.getByTestId('transcript-speaker').filter({ hasNotText: 'E2E Host' }).first();
    await other.click();
    await page.getByTestId('speaker-merge').first().click();
    await expect(status(page)).toContainText('are now one speaker');
    await page.getByTestId('transcript-undo').click();
    await expect.poll(async () => (await transcript(page, takeId)).speakers?.some((s) => s.sameAs) ?? false).toBe(false);
  }
}

/** Show fillers: marked in the text; the small x cuts one as an edit step; Ctrl+Z brings it back. */
async function fillers({ page, takeId }: Ctx): Promise<void> {
  const found = (await transcript(page, takeId)).fillers ?? [];
  if (found.length === 0) { test.info().annotations.push({ type: 'note', description: 'no filler words: fillers not exercised' }); return; }
  await page.getByTestId('show-fillers').check();
  const first = found[0][0];
  await word(page, first).scrollIntoViewIfNeeded();
  await expect(word(page, first)).toHaveAttribute('data-filler', 'true');
  const full = await total(page);
  await page.locator(`[data-filler-x="${first}"]`).click();
  await expect(word(page, first)).toHaveAttribute('data-state', 'removed');
  expect(await total(page)).toBeLessThan(full);
  await word(page, first).click();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(word(page, first)).toHaveAttribute('data-state', 'kept');
  await saved(page);
}

/** The Library take page: double click corrects, the speaker's name renames, fillers show. */
async function library({ page, takeId, words }: Ctx): Promise<void> {
  await page.goto(`/dashboard/library/rec-${takeId}`);
  await page.getByRole('tab', { name: 'Transcript' }).click();
  const text = page.getByTestId('take-transcript');
  await expect(text).toBeVisible({ timeout: 60_000 });
  await text.locator('[data-w="5"]').dblclick();
  await page.getByTestId('correct-input').fill('Zzlibfix');
  await page.keyboard.press('Enter');
  await expect(text.locator('[data-w="5"]')).toContainText('Zzlibfix');
  expect((await transcript(page, takeId)).words[5].text).toBe('Zzlibfix');
  await page.getByTestId('transcript-undo').click();
  await expect.poll(async () => (await transcript(page, takeId)).words[5].text).toBe(words[5].text);
  if (words.some((w) => w.speaker)) {
    await page.getByTestId('transcript-speaker').first().click();
    await page.getByTestId('speaker-name').fill('E2E Library Host');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('transcript-speaker').first()).toHaveText('E2E Library Host');
  }
  await page.screenshot({ path: test.info().outputPath('helpers-library.png') });
}

test('transcript helpers: correct words, rename and merge speakers, fillers inline, editor and Library', async ({ page }) => {
  await signIn(page);
  const takeId = findTake();
  test.skip(!takeId, 'the test account has no take with a transcript');
  await removeTestEdits(page, takeId);
  const made = await api(page, 'POST', '/api/edits', { recordingId: takeId, name: NAME });
  expect(made.status).toBe(201);
  const id = made.body!.edit!.id;
  const start = await transcript(page, takeId);
  const words = start.words;
  expect(words.length).toBeGreaterThan(60);
  const ctx: Ctx = { page, id, takeId, words };
  try {
    await openTranscript(page, id);
    await correctOne(ctx);
    await correctAll(ctx);
    await fillers(ctx);
    await speakers(ctx);
    await library(ctx);
  } finally {
    const now = (await api(page, 'GET', `/api/recordings/${takeId}/transcript`)).body?.transcript?.words ?? [];
    const changes = now.map((w, i) => ({ i, from: w.text, to: words[i]?.text ?? w.text })).filter((c) => c.from !== c.to);
    if (changes.length) await api(page, 'PATCH', `/api/recordings/${takeId}/transcript/words`, { changes });
    await api(page, 'PATCH', `/api/recordings/${takeId}/transcript/speakers`, { speakers: start.speakers ?? [] });
    await removeTestEdits(page, takeId);
  }
});
