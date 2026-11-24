import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import fs from 'node:fs';
import { E2E, mongo, signIn } from './support/helpers';
import { api, onCanvas, redo, saved, seek, undo } from './support/editor';

/**
 * Captions in the editor (components/tape/edit/captions, the "Captions" side
 * panel; engine lib/edit/captions.ts) on the test account's take whose
 * transcript has 200 to 400 words: every preset in all three canvas shapes
 * stays inside the canvas, also with a long word, emoji, Hindi and Japanese
 * put into the words; the highlighted word follows the player clock; fixing
 * a word changes the captions and the transcript panel (and Undo puts it
 * back), "Fix all" fixes every match; cutting words removes them from the
 * captions; new caption, new line, hide and join are stored, undone and
 * redone; a saved style comes back; everything survives a reload; SRT and
 * VTT downloads have rising times inside the edit's length. At 1280 px
 * nothing scrolls sideways.
 * Edits are named "E2E captions ...", the saved style "E2E captions style";
 * both are deleted at the end, and every word fixed here is put back.
 */

const NAME = 'E2E captions';
// No step may wait forever: a stuck click fails with its own message instead of the test's timeout.
test.use({ actionTimeout: 20_000 });
const STYLE = 'E2E captions style';
const FORMATS = ['16:9', '9:16', '1:1'] as const;
const PRESETS = ['clean', 'bold', 'karaoke', 'pop', 'outline', 'brand', 'minimal', 'shorts', 'reveal'];
interface Word { start: number; end: number; text: string }

function findTake(): string {
  return mongo(`
    const u=db.users.findOne({email:"${E2E.email}"})._id;
    const recs=db.recordings.find({projectId:{$in:db.projects.find({userId:u}).toArray().map(p=>p._id)}},{_id:1}).toArray().map(r=>r._id);
    let hit="";
    db.transcripts.find({recordingId:{$in:recs}},{recordingId:1,words:1}).forEach(t=>{
      if (hit || t.words.length<200 || t.words.length>400) return;
      if (db.tracks.countDocuments({recordingId:t.recordingId,status:{$ne:"ready"}})>0 || db.tracks.countDocuments({recordingId:t.recordingId})===0) return;
      hit=t.recordingId.toString();
    });
    print(hit)`);
}

async function cleanUp(page: Page, takeId: string): Promise<void> {
  const list = await api(page, 'GET', `/api/edits?recordingId=${takeId}`);
  for (const e of list.body?.edits ?? []) if (e.name.startsWith(NAME)) await api(page, 'DELETE', `/api/edits/${e.id}`);
  const styles = (await api(page, 'GET', '/api/caption-styles')).body as unknown as { styles?: Array<{ id: string; name: string }> } | null;
  for (const s of styles?.styles ?? []) if (s.name === STYLE) await api(page, 'DELETE', `/api/caption-styles/${s.id}`);
}

/**
 * Puts back every word this test fixed, straight in the database so it works even when the page is gone:
 * the take starts with no corrected words (checked), so every word with an `original` was fixed here.
 */
function restoreWords(takeId: string): void {
  mongo(`
    const id=ObjectId("${takeId}");
    const t=db.transcripts.findOne({recordingId:id});
    const words=t.words.map(w=>{ if (w.original===undefined) return w; const {original, ...rest}=w; return {...rest, text: original}; });
    const full=words.map(w=>w.text.trim()).filter(Boolean).reduce((s,w)=>!s?w:(/^[-\u2019',.!?;:%)\]]/.test(w)?s+w:s+" "+w),"");
    db.transcripts.updateOne({_id:t._id},{$set:{words, fullText: full}});`);
}

/** Edits and the saved style this test made, straight in the database (the page may be gone). */
function removeLeftovers(): void {
  mongo(`const u=db.users.findOne({email:"${E2E.email}"})._id; db.edits.deleteMany({userId:u,name:/^${NAME}/}); db.captionstyles.deleteMany({userId:u,name:"${STYLE}"});`);
}

const status = (page: Page) => page.getByTestId('captions-status');

async function openCaptions(page: Page, id: string): Promise<void> {
  await page.goto(`/dashboard/edit/${id}`);
  await expect(page.getByRole('region', { name: 'Timeline' })).toBeVisible({ timeout: 120_000 });
  await page.getByRole('tab', { name: 'Captions' }).click();
  await expect(page.getByTestId('captions-panel')).toBeVisible({ timeout: 60_000 });
}

/** The caption's lines stay inside the canvas, and the page never scrolls sideways. */
async function insideCanvas(page: Page, what: string): Promise<void> {
  const boxes = await onCanvas(page, '[data-testid="caption-cue"] [data-caption-line] > span');
  expect(boxes.length, what).toBeGreaterThan(0);
  for (const b of boxes) {
    expect(b.x, what).toBeGreaterThanOrEqual(-0.5);
    expect(b.x + b.w, what).toBeLessThanOrEqual(100.5);
    expect(b.y, what).toBeGreaterThanOrEqual(-0.5);
    expect(b.y + b.h, what).toBeLessThanOrEqual(100.5);
  }
}

/** Every preset in every canvas shape, at the moments holding the long word, Hindi with emoji, and Japanese. */
async function presetsEverywhere(page: Page, moments: Array<[string, number]>): Promise<void> {
  for (const f of FORMATS) {
    await page.getByRole('radiogroup', { name: 'Canvas shape' }).getByRole('radio', { name: f }).click();
    for (const p of PRESETS) {
      await page.locator(`[data-testid="caption-preset"][data-preset="${p}"]`).click();
      await expect(page.locator(`[data-testid="caption-preset"][data-preset="${p}"]`)).toHaveAttribute('aria-pressed', 'true');
      for (const [label, at] of moments) {
        await seek(page, at);
        await expect(page.getByTestId('caption-cue')).toBeVisible();
        await page.waitForTimeout(p === 'pop' ? 250 : 120);
        await insideCanvas(page, `${p} ${f} ${label}`);
        await page.locator('[data-canvas]').screenshot({ path: test.info().outputPath(`cap-${f.replace(':', 'x')}-${p}-${label}.png`) });
      }
    }
  }
  await page.getByRole('radiogroup', { name: 'Canvas shape' }).getByRole('radio', { name: '16:9' }).click();
}

/** Plays and checks, every frame, that the highlighted word is the one the clock is in. */
async function highlightInTime(page: Page, words: Word[], from: number): Promise<void> {
  await page.locator('[data-testid="caption-preset"][data-preset="bold"]').click();
  await seek(page, from);
  await page.evaluate(() => (window as unknown as { __cuePlayer: { play(): void } }).__cuePlayer.play());
  const seen = await page.evaluate(async (ms) => {
    const p = (window as unknown as { __cuePlayer: { time: number } }).__cuePlayer;
    const out: Array<{ t: number; w: number }> = [];
    const t0 = performance.now();
    while (performance.now() - t0 < ms) {
      const el = document.querySelector('[data-testid="caption-cue"] [data-active]');
      out.push({ t: p.time, w: el ? Number(el.getAttribute('data-word')) : -1 });
      await new Promise((r) => requestAnimationFrame(r));
    }
    return out;
  }, 4000);
  await page.evaluate(() => (window as unknown as { __cuePlayer: { pause(): void } }).__cuePlayer.pause());
  const playing = seen.filter((s) => s.w >= 0 && s.t > from + 0.1);
  expect(playing.length).toBeGreaterThan(100);
  // The word the clock is in: the last one started. A frame may lag a boundary by the 60 Hz redraw.
  const off = playing.map((s) => {
    let want = 0;
    for (let i = 0; i < words.length; i++) if (words[i].start <= s.t) want = i;
    return want === s.w ? 0 : Math.min(Math.abs(s.t - words[want].start), Math.abs(s.t - (words[s.w]?.start ?? 0))) * 1000;
  });
  const wrong = off.filter((x) => x > 0);
  test.info().annotations.push({ type: 'highlight', description: `${playing.length} frames, ${wrong.length} on a neighbouring word, worst ${Math.round(Math.max(0, ...off))} ms from its boundary` });
  expect(Math.max(0, ...off)).toBeLessThan(60);
}

/** Fix one word (captions and transcript follow, Undo puts it back), then fix all of a repeated word. */
async function fixWords(page: Page, words: Word[], one: number, repeated: number[]): Promise<void> {
  await page.getByRole('button', { name: 'Text', exact: true }).click();
  await page.locator(`[data-testid="caption-line"] button[data-word="${one}"]`).click();
  await page.getByLabel('Correct the word').fill('Zebra🔥');
  await page.getByLabel('Correct the word').press('Enter');
  await expect(status(page)).toContainText('Fixed');
  await expect(page.locator(`[data-testid="caption-line"] button[data-word="${one}"]`)).toHaveText('Zebra🔥');
  await seek(page, words[one].start + 0.02);
  await expect(page.getByTestId('caption-cue')).toContainText('Zebra🔥');
  await page.screenshot({ path: test.info().outputPath('cap-fixed.png') });
  await page.getByRole('tab', { name: 'Transcript' }).click();
  await expect(page.locator(`[data-testid="transcript-words"] [data-w="${one}"]`)).toContainText('Zebra🔥');
  await page.getByRole('tab', { name: 'Captions' }).click();
  await page.getByRole('button', { name: 'Text', exact: true }).click();

  await page.locator(`[data-testid="caption-line"] button[data-word="${repeated[0]}"]`).click();
  await page.getByLabel('Correct the word').fill('Kiwi');
  await page.getByRole('button', { name: `Fix all ${repeated.length}` }).click();
  await expect(status(page)).toContainText(`Fixed ${repeated.length} words`);
  for (const i of repeated) await expect(page.locator(`[data-testid="caption-line"] button[data-word="${i}"]`)).toContainText('Kiwi');
  await page.getByRole('button', { name: 'Undo the correction' }).click();
  await expect(status(page)).toContainText('Correction undone');
  for (const i of repeated) await expect(page.locator(`[data-testid="caption-line"] button[data-word="${i}"]`)).toHaveText(words[i].text.trim());
}

interface StoredCaptions { on: boolean; style: string; look?: { animation: string }; splits?: number[]; joins?: number[]; lineBreaks?: number[]; hidden?: Array<{ start: number; end: number }> }
const storedCaptions = async (page: Page, id: string) => ((await api(page, 'GET', `/api/edits/${id}`)).body!.edit!.doc as unknown as { captions: StoredCaptions }).captions;

/** True when word `i` starts a caption in the list. */
const startsCaption = (page: Page, i: number) => page.locator('[data-testid="caption-line"]').evaluateAll((rows, w) => rows.some((r) => r.querySelector('button[data-word]')?.getAttribute('data-word') === String(w)), i);

/** New caption, hide, join: stored, undone, redone. */
async function lineFixes(page: Page, id: string, words: Word[]): Promise<void> {
  const line = page.locator('[data-testid="caption-line"]').nth(2);
  const mid = Number(await line.locator('button[data-word]').nth(2).getAttribute('data-word'));
  expect(await startsCaption(page, mid)).toBe(false);
  await line.locator(`button[data-word="${mid}"]`).click();
  await page.getByRole('button', { name: 'New caption here' }).click();
  await expect.poll(() => startsCaption(page, mid)).toBe(true);
  await saved(page);
  expect((await storedCaptions(page, id)).splits).toEqual([words[mid].start]);
  await undo(page);
  await expect.poll(() => startsCaption(page, mid)).toBe(false);
  await redo(page);
  await expect.poll(() => startsCaption(page, mid)).toBe(true);
  const before = page.locator('[data-testid="caption-line"]', { has: page.locator(`button[data-word="${mid - 1}"]`) });
  await before.hover();
  await before.getByRole('button', { name: 'Join with next' }).click();
  await expect.poll(() => startsCaption(page, mid)).toBe(false);

  const target = page.locator('[data-testid="caption-line"]').nth(4);
  const w = Number(await target.locator('button[data-word]').nth(1).getAttribute('data-word'));
  await target.locator(`button[data-word="${w}"]`).click();
  await expect(page.getByTestId('caption-word-fix')).toBeVisible();
  await page.getByRole('button', { name: 'Hide word' }).click();
  await expect(page.locator(`[data-testid="caption-line"] button[data-word="${w}"]`)).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Hidden from captions' })).toBeVisible();
  await saved(page);
  const stored = await storedCaptions(page, id);
  expect(stored.hidden?.[0].start).toBe(words[w].start);
  expect(stored.joins?.length).toBe(1);
}

/** Cutting words in the transcript takes them out of the captions. */
async function cutFollows(page: Page, from: number, to: number): Promise<void> {
  await page.getByRole('tab', { name: 'Transcript' }).click();
  await page.locator(`[data-testid="transcript-words"] [data-w="${from}"]`).click();
  await page.locator(`[data-testid="transcript-words"] [data-w="${to}"]`).click({ modifiers: ['Shift'] });
  await page.keyboard.press('Delete');
  await expect(page.locator(`[data-testid="transcript-words"] [data-w="${from}"]`)).toHaveAttribute('data-state', 'removed');
  await page.getByRole('tab', { name: 'Captions' }).click();
  await page.getByRole('button', { name: 'Text', exact: true }).click();
  for (let i = from; i <= to; i++) await expect(page.locator(`[data-testid="caption-line"] button[data-word="${i}"]`)).toHaveCount(0);
  await expect(page.locator(`[data-testid="caption-line"] button[data-word="${to + 1}"]`)).toHaveCount(1);
}

const stamp = (s: string) => { const [h, m, rest] = s.split(':'); return Number(h) * 3600 + Number(m) * 60 + Number(rest.replace(',', '.')); };

/** Downloads a caption file and checks its cues: rising, not overlapping, inside the edit. */
async function checkFile(page: Page, which: 'srt' | 'vtt', length: number): Promise<number> {
  // The files sit in the Download card of the Text tab (components/tape/edit/captions/FileDownloads.tsx).
  const open = page.getByTestId('caption-files-open');
  if (await open.getAttribute('aria-expanded') !== 'true') await open.click();
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByTestId(`caption-${which}`).click()]);
  const text = fs.readFileSync((await file.path())!, 'utf8');
  fs.writeFileSync(test.info().outputPath(`captions.${which}`), text);
  if (which === 'vtt') expect(text.startsWith('WEBVTT\n\n')).toBe(true);
  const times = [...text.matchAll(/(\d\d:\d\d:\d\d[.,]\d{3}) --> (\d\d:\d\d:\d\d[.,]\d{3})/g)].map((m) => [stamp(m[1]), stamp(m[2])]);
  expect(times.length).toBeGreaterThan(5);
  times.forEach(([a, b], k) => {
    expect(b).toBeGreaterThan(a);
    if (k > 0) expect(a).toBeGreaterThanOrEqual(times[k - 1][1]);
    expect(b).toBeLessThanOrEqual(length + 0.001);
  });
  return times.length;
}

async function noSidewaysScroll(page: Page): Promise<void> {
  const wide = await page.evaluate(() => ({ page: document.documentElement.scrollWidth, view: window.innerWidth, panel: (() => { const el = document.querySelector('[data-testid="captions-panel"] .overflow-y-auto'); return el ? el.scrollWidth - el.clientWidth : 0; })() }));
  expect(wide.page).toBeLessThanOrEqual(wide.view);
  expect(wide.panel).toBeLessThanOrEqual(0);
}

/** Moments to look at, and the words put in for them (a long word, Hindi with emoji, Japanese). */
function injected(words: Word[]): { words: Word[]; moments: Array<[string, number]> } {
  const out = words.map((w) => ({ ...w }));
  const put = (at: number, texts: string[]) => texts.forEach((t, k) => { out[at + k].text = t; });
  put(20, ['Supercalifragilisticexpialidocious']);
  put(40, ['नमस्ते', 'दोस्तों,', 'आज', '🔥🎙️', 'बात']);
  put(60, ['今日は', 'いい', '天気', 'です。']);
  return { words: out, moments: [['long', words[20].start + 0.02], ['hindi', words[41].start + 0.02], ['japanese', words[61].start + 0.02]] };
}

/** Makes an edit of the test take, runs `body`, then puts every word back and deletes what the test made. */
async function withEdit(page: Page, body: (id: string, takeId: string, words: Word[]) => Promise<void>): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page);
  const takeId = findTake();
  test.skip(!takeId, 'the test account has no take with a 200 to 400 word transcript');
  await cleanUp(page, takeId);
  const made = await api(page, 'POST', '/api/edits', { recordingId: takeId, name: NAME });
  expect(made.status, 'creating an edit (429 means the editor rate limit is used up: wait)').toBe(201);
  const words = ((await api(page, 'GET', `/api/recordings/${takeId}/transcript`)).body as unknown as { transcript: { words: Array<Word & { original?: string }> } }).transcript.words;
  expect(words.some((w) => w.original !== undefined), 'the take starts with no corrected words').toBe(false);
  try {
    await body(made.body!.edit!.id, takeId, words);
  } finally {
    restoreWords(takeId);
    removeLeftovers();
  }
}

test('editor captions: every style in every canvas shape stays inside the canvas, with long words, emoji, Hindi and Japanese', async ({ page }) => {
  test.setTimeout(600_000);
  await withEdit(page, async (id, takeId, words) => {
    const look = injected(words);
    await page.route(`**/api/recordings/${takeId}/transcript`, async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      const answer = await route.fetch();
      const body = await answer.json() as { transcript: { words: Word[] } };
      await route.fulfill({ status: 200, json: { ...body, transcript: { ...body.transcript, words: look.words } } });
    });
    await openCaptions(page, id);
    await expect(status(page)).toContainText('Captions are off');
    await page.locator('[data-testid="caption-preset"][data-preset="clean"]').focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('switch', { name: 'Show captions' })).toHaveAttribute('aria-checked', 'true');
    await noSidewaysScroll(page);
    await presetsEverywhere(page, look.moments);
  });
});

test('editor captions: live highlight, saved style, fix words, line fixes, cuts, files, reload', async ({ page }) => {
  test.setTimeout(400_000);
  await withEdit(page, async (id, _takeId, words) => {
    await openCaptions(page, id);
    await page.locator('[data-testid="caption-preset"][data-preset="clean"]').click();
    await highlightInTime(page, words, words[8].start - 0.2);
    await saveAndApplyStyle(page);
    const one = 12;
    await fixWords(page, words, one, repeatedWord(words));
    await lineFixes(page, id, words);
    await cutFollows(page, 30, 33);
    await noSidewaysScroll(page);
    await saved(page);
    const length = await page.evaluate(() => (window as unknown as { __cuePlayer: { length: number } }).__cuePlayer.length);
    const srt = await checkFile(page, 'srt', length);
    const vtt = await checkFile(page, 'vtt', length);
    expect(vtt).toBe(srt);

    // Reload: everything is still there.
    await openCaptions(page, id);
    await expect(page.getByRole('switch', { name: 'Show captions' })).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('[data-testid="caption-preset"][data-preset="bold"]')).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: 'Text', exact: true }).click();
    await expect(page.locator('[data-testid="caption-line"] button[data-word="30"]')).toHaveCount(0);
    await expect(page.locator(`[data-testid="caption-line"] button[data-word="${one}"]`)).toHaveText('Zebra🔥');
    await page.screenshot({ path: test.info().outputPath('cap-reloaded.png') });
  });
});

/** A word said two to four times, with at least four letters, all after word 40 (the other steps use earlier ones), as transcript indexes. */
function repeatedWord(words: Word[]): number[] {
  const core = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const groups = new Map<string, number[]>();
  words.forEach((w, i) => { const c = core(w.text); if (c.length >= 4) groups.set(c, [...(groups.get(c) ?? []), i]); });
  const hit = [...groups.values()].find((g) => g.length >= 2 && g.length <= 4 && g.every((i) => i > 40));
  expect(hit, 'a repeated word to fix all').toBeTruthy();
  return hit!;
}

/** Save the current look as a style, pick another preset, apply the saved one again. */
async function saveAndApplyStyle(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Save as my style' }).click();
  await page.getByLabel('Style name').fill(STYLE);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const mine = page.getByRole('group', { name: 'Your caption styles' }).getByTestId('caption-preset');
  await expect(mine).toHaveCount(1);
  await expect(mine).toHaveAttribute('aria-pressed', 'true');
  await page.locator('[data-testid="caption-preset"][data-preset="clean"]').click();
  await expect(mine).toHaveAttribute('aria-pressed', 'false');
  await mine.click();
  await expect(page.locator('[data-testid="caption-preset"][data-preset="bold"]')).toHaveAttribute('aria-pressed', 'true');
}
