import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { E2E, mongo, signIn } from './support/helpers';

/**
 * Advanced text editing in the editor's transcript (components/tape/edit/
 * transcript: FindBar, RemoveReview, useMoveWords; lib/edit/textFind.ts and
 * textMove.ts) on the test account's take with the most words:
 * Cmd/Ctrl+F from anywhere in the editor focuses the find box; Match case and
 * Whole words change the count; Replace fixes one word of the transcript and
 * Undo puts it back (checked on the server); Remove all opens a review list,
 * a match left unticked is kept, the rest are cut in one undo step; a
 * sentence selected with Shift+Cmd+arrow is dragged before an earlier word
 * and the edit's clips reorder (same length, a "plays at" tag in the text);
 * Cut and Paste move words the same way; undo brings back the single clip.
 * Every edit made here is named "E2E text edit ..." and deleted at the end;
 * any word fix left behind by a failure is put back in `finally`.
 */

const API = process.env.E2E_API_URL ?? 'https://localhost:8000';
const NAME = 'E2E text edit';

interface Word { start: number; end: number; text: string }
type Clip = { start: number; end: number };
type Body = { edit?: { id: string; doc: { clips: Clip[] } }; edits?: Array<{ id: string; name: string }>; transcript?: { words: Word[] } } | null;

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
const findBox = (page: Page) => page.getByRole('searchbox', { name: 'Find in transcript' });
const count = (page: Page) => page.getByTestId('transcript-match-count');
const clipsOf = async (page: Page, id: string) => (await api(page, 'GET', `/api/edits/${id}`)).body!.edit!.doc.clips;
const core = (t: string) => t.replace(/[^\p{L}\p{N}']/gu, '');

async function openTranscript(page: Page, id: string): Promise<void> {
  await page.goto(`/dashboard/edit/${id}`);
  await expect(page.getByRole('region', { name: 'Timeline' })).toBeVisible({ timeout: 120_000 });
  await page.getByRole('tab', { name: 'Transcript' }).click();
  await expect(page.getByTestId('transcript-turn').first()).toBeVisible({ timeout: 60_000 });
}

/** A word (by its letters) said at least twice in the take, with no other word containing it, and the indices where it is said. */
function repeatedWord(words: Word[]): { text: string; at: number[] } {
  const seen = new Map<string, number[]>();
  words.forEach((w, i) => { const c = core(w.text).toLowerCase(); if (c.length >= 5) seen.set(c, [...(seen.get(c) ?? []), i]); });
  for (const [text, at] of seen) {
    const inside = words.filter((w) => core(w.text).toLowerCase().includes(text)).length;
    if (at.length >= 3 && inside === at.length) return { text, at };
  }
  throw new Error('no word is said three times');
}

interface Ctx { page: Page; id: string; takeId: string; words: Word[] }

/** Cmd/Ctrl+F from the timeline, options change the count, Replace fixes one word and Undo puts it back. */
async function findAndReplace({ page, takeId, words }: Ctx): Promise<void> {
  const rep = repeatedWord(words);
  await page.getByRole('region', { name: 'Timeline' }).click({ position: { x: 40, y: 10 } });
  await page.keyboard.press('ControlOrMeta+f');
  await expect(findBox(page)).toBeFocused();
  await findBox(page).fill(rep.text.toUpperCase());
  await expect(count(page)).toHaveText(`1 of ${rep.at.length}`);
  await page.getByRole('button', { name: 'Match case' }).click();
  await expect(count(page)).toHaveText('No matches');
  await page.getByRole('button', { name: 'Match case' }).click();
  await page.getByRole('button', { name: 'Whole words' }).click();
  await expect(count(page)).toHaveText(`1 of ${rep.at.length}`);
  await page.getByRole('button', { name: 'Whole words' }).click();

  await page.getByRole('button', { name: 'Show replace' }).click();
  await page.getByRole('textbox', { name: 'Replace with' }).fill('Zzcuefix');
  await page.getByRole('button', { name: 'Replace', exact: true }).click();
  await expect(status(page)).toContainText('Replaced one match');
  await expect(count(page)).toHaveText(`1 of ${rep.at.length - 1}`);
  const fixed = (await api(page, 'GET', `/api/recordings/${takeId}/transcript`)).body!.transcript!.words;
  expect(fixed.filter((w) => w.text.includes('Zzcuefix'))).toHaveLength(1);
  await page.screenshot({ path: test.info().outputPath('text-edit-replace.png') });
  await page.getByTestId('transcript-undo').click();
  await expect(count(page)).toHaveText(new RegExp(`of ${rep.at.length}$`));
  const back = (await api(page, 'GET', `/api/recordings/${takeId}/transcript`)).body!.transcript!.words;
  expect(back.filter((w) => w.text.includes('Zzcuefix'))).toHaveLength(0);
  await page.getByRole('button', { name: 'Hide replace' }).click();
}

/** Remove all: review list, one kept, the rest cut as one undo step, undo brings them back. */
async function removeAll({ page, words }: Ctx): Promise<void> {
  const rep = repeatedWord(words);
  await findBox(page).fill(rep.text);
  await page.getByRole('button', { name: 'Show replace' }).click();
  const full = await total(page);
  await page.getByTestId('transcript-remove-all').click();
  const review = page.getByTestId('transcript-remove-review');
  await expect(review.getByTestId('transcript-remove-item')).toHaveCount(rep.at.length);
  await review.getByRole('checkbox').first().uncheck();
  await expect(page.getByTestId('transcript-remove-confirm')).toHaveText(`Remove ${rep.at.length - 1}`);
  await page.screenshot({ path: test.info().outputPath('text-edit-review.png') });
  await page.getByTestId('transcript-remove-confirm').click();
  await expect(page.getByRole('button', { name: `Undo Removed ${rep.at.length - 1} matches of “${rep.text}”` })).toBeEnabled();
  await expect(word(page, rep.at[0])).toHaveAttribute('data-state', 'kept');
  await expect(word(page, rep.at[1])).toHaveAttribute('data-state', 'removed');
  expect(await total(page)).toBeLessThan(full);
  await word(page, rep.at[0]).click();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(word(page, rep.at[1])).toHaveAttribute('data-state', 'kept');
  expect(await total(page)).toBe(full);
  await page.getByRole('button', { name: 'Clear search' }).click();
  await page.getByRole('button', { name: 'Hide replace' }).click();
}

/** Drag a sentence picked with the keyboard before an earlier word: clips reorder, the length stays, a "plays at" tag shows; undo puts it back. */
async function dragSentence({ page, id, words }: Ctx): Promise<void> {
  const from = 30;
  await word(page, from).click();
  await page.keyboard.press('Shift+ControlOrMeta+ArrowRight');
  // The status line shows the previous step's message for a few seconds first.
  await expect(status(page)).toHaveText(/^\d+ words?/, { timeout: 15_000 });
  const picked = Number((await status(page).innerText()).match(/^(\d+) words?/)?.[1] ?? 0);
  expect(picked).toBeGreaterThan(0);
  const full = await total(page);
  // Drop before a word a few back, on screen (an early word may be scrolled out of the transcript's view).
  const target = word(page, from - 8);
  await target.scrollIntoViewIfNeeded();
  const a = (await word(page, from).boundingBox())!;
  const b = (await target.boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + 10, a.y + a.height / 2, { steps: 2 });
  await page.mouse.move(b.x + 2, b.y + b.height / 2, { steps: 8 });
  await page.screenshot({ path: test.info().outputPath('text-edit-drag.png') });
  await page.mouse.up();
  await expect(page.getByRole('button', { name: `Undo Moved ${picked} words` })).toBeEnabled();
  await expect(page.getByTestId('transcript-jump').first()).toBeVisible();
  expect(await total(page)).toBe(full);
  await saved(page);
  const clips = await clipsOf(page, id);
  expect(clips.length).toBeGreaterThanOrEqual(3);
  // The moved words play right after the clip that ends before the drop word.
  expect(clips[0].end).toBeLessThanOrEqual(words[from - 8].start + 0.0005);
  expect(clips[1].start).toBeGreaterThanOrEqual(words[from - 1].end - 0.0005);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.getByTestId('transcript-jump')).toHaveCount(0);
  await saved(page);
  expect(await clipsOf(page, id)).toHaveLength(1);
}

/** Cut and paste: the words leave, then play before the clicked word. */
async function cutPaste({ page, id }: Ctx): Promise<void> {
  await word(page, 40).click();
  for (let k = 0; k < 4; k++) await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('ControlOrMeta+x');
  await expect(status(page)).toContainText('Cut 5 words');
  await expect(word(page, 42)).toHaveAttribute('data-state', 'removed');
  await word(page, 10).click();
  await page.keyboard.press('ControlOrMeta+v');
  await expect(status(page)).toContainText('Pasted 5 words');
  await expect(word(page, 42)).toHaveAttribute('data-state', 'kept');
  await saved(page);
  const clips = await clipsOf(page, id);
  expect(clips.some((c, i) => i > 0 && c.start < clips[i - 1].start)).toBe(true);
  await page.keyboard.press('ControlOrMeta+z');
  await page.keyboard.press('ControlOrMeta+z');
  await saved(page);
  expect(await clipsOf(page, id)).toHaveLength(1);
}

test('editor text editing: find, replace, remove all, move by drag and by cut and paste', async ({ page }) => {
  await signIn(page);
  const takeId = findTake();
  test.skip(!takeId, 'the test account has no take with a transcript');
  await removeTestEdits(page, takeId);
  const made = await api(page, 'POST', '/api/edits', { recordingId: takeId, name: NAME });
  expect(made.status).toBe(201);
  const id = made.body!.edit!.id;
  const words = (await api(page, 'GET', `/api/recordings/${takeId}/transcript`)).body!.transcript!.words;
  expect(words.length).toBeGreaterThan(60);
  const ctx: Ctx = { page, id, takeId, words };
  try {
    await openTranscript(page, id);
    await findAndReplace(ctx);
    await removeAll(ctx);
    await dragSentence(ctx);
    await cutPaste(ctx);
  } finally {
    const now = (await api(page, 'GET', `/api/recordings/${takeId}/transcript`)).body?.transcript?.words ?? [];
    const changes = now.map((w, i) => ({ i, from: w.text, to: words[i]?.text ?? w.text })).filter((c) => c.from !== c.to);
    if (changes.length) await api(page, 'PATCH', `/api/recordings/${takeId}/transcript/words`, { changes });
    await removeTestEdits(page, takeId);
  }
});
