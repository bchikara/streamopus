import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { test, expect } from './support/test';
import type { Locator, Page } from '@playwright/test';
import { signIn } from './support/helpers';
import { api, editorUp, removeEditsNamed, saved, selectRange, findVideoTake } from './support/editor';
import { timecode } from '../frontend/lib/edit/timeline';

/**
 * Chapters for a podcast export (components/tape/edit/marks/ChaptersPanel.tsx,
 * export/ExportRow.tsx, backend services/export/podcastChapters.ts):
 * - the Chapters panel: a start typed as "0:10" moves the chapter (saved to the
 *   take), Markers to chapters turns an editor marker into a chapter;
 * - a cut before a chapter moves it earlier in the edit;
 * - the Podcast preset (MP3) carries the chapters as ID3 CHAP frames at their
 *   edited times (ffprobe), with a CTOC table in the tag;
 * - the export row copies "0:00 Title" lines and downloads a Podcasting 2.0
 *   chapters file (version 1.2.0) with the same times as the MP3.
 * The edit is named "E2E chapters export" and deleted at the end; the take's
 * chapter list is put back as it was. The take is about 22 s long, so every
 * time below stays inside it with the 10 s gap chapters need.
 * When the take has a transcript, the server moves a chapter's start onto the
 * start of the nearest word within 1 s (backend chapterGenerator.ts
 * snapToWordStart), so the panel shows the stored start, e.g. 0:14 for a
 * chapter asked at 15 s whose first word starts at 14.97 s. The times below
 * are checked against what the server stored, and that it is such a word.
 */

const NAME = 'E2E chapters export';
const TAKE = process.env.E2E_VIDEO_TAKE ?? findVideoTake();
const RENDER_MS = 480_000;

type Chapter = { id: string; start: number; title: string };
interface ExportRow { id: string; status: string; chapters?: Array<{ start: number; title: string }>; durationSec?: number }
const chaptersOf = async (page: Page): Promise<Chapter[]> => ((await api(page, 'GET', `/api/recordings/${TAKE}/chapters`)).body as unknown as { chapters?: Chapter[] }).chapters ?? [];
const exportsOf = async (page: Page, editId: string): Promise<ExportRow[]> => ((await api(page, 'GET', `/api/edits/${editId}/exports`)).body as unknown as { exports: ExportRow[] }).exports;
const sheet = (page: Page) => page.getByRole('dialog', { name: 'Export' });
const ready = (row: Locator) => expect(row).toHaveAttribute('data-status', 'ready', { timeout: RENDER_MS });
/** Starts of the take's transcript words (none when it has no transcript). */
const wordStarts = async (page: Page): Promise<number[]> => ((await api(page, 'GET', `/api/recordings/${TAKE}/transcript`)).body as unknown as { transcript?: { words?: Array<{ start: number }> } } | null)?.transcript?.words?.map((w) => w.start) ?? [];
/** The stored start of a chapter asked at `asked`: the asked time, or a word's start at most 1 s from it (snapToWordStart). */
function expectSnapped(stored: number, asked: number, starts: number[]): void {
  expect(Math.abs(stored - asked)).toBeLessThanOrEqual(1.0005);
  if (Math.abs(stored - asked) > 0.0005) expect(starts.some((w) => Math.abs(w - stored) < 0.0015)).toBe(true);
}
const startOf = async (page: Page, title: string): Promise<number> => (await chaptersOf(page)).find((c) => c.title === title)?.start ?? -1;
const probeChapters = (file: string) => (JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_chapters', '-of', 'json', file], { encoding: 'utf8' })) as { chapters: Array<{ start_time: string; tags?: { title?: string } }> }).chapters;

async function download(page: Page, button: Locator, to: string): Promise<string> {
  const [got] = await Promise.all([page.waitForEvent('download', { timeout: 120_000 }), button.click()]);
  await got.saveAs(to);
  return to;
}

test('chapters export: edit starts in the panel, markers to chapters, MP3 with ID3 chapters, JSON and YouTube text', async ({ page, context }) => {
  test.setTimeout(700_000);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await signIn(page);
  const before = await chaptersOf(page);
  const made = await api(page, 'POST', '/api/edits', { recordingId: TAKE, name: NAME });
  expect(made.status).toBe(201);
  const editId = made.body!.edit!.id;
  try {
    const put = await api(page, 'PUT', `/api/recordings/${TAKE}/chapters`, { chapters: [{ start: 0, title: 'E2E opening' }, { start: 15, title: 'E2E middle' }] });
    test.skip(put.status >= 400, `chapters could not be set on the take (${put.status})`);
    const starts = await wordStarts(page);
    const middle = await startOf(page, 'E2E middle');
    expectSnapped(middle, 15, starts);
    await page.goto(`/dashboard/edit/${editId}`);
    await editorUp(page);

    // Typed start: "E2E middle" moves from about 0:15 to about 0:10 (saved to the take).
    await page.getByRole('tab', { name: 'Chapters' }).click();
    const start = page.getByLabel('Start of the chapter E2E middle');
    await expect(start).toHaveValue(timecode(middle));
    await start.fill('0:10');
    await start.press('Enter');
    await expect.poll(async () => Math.abs((await startOf(page, 'E2E middle')) - 10)).toBeLessThanOrEqual(1.0005);
    const moved = await startOf(page, 'E2E middle');
    expectSnapped(moved, 10, starts);
    await expect(start).toHaveValue(timecode(moved));
    await start.fill('nonsense');
    await start.press('Enter');
    await expect(page.getByText('Type a time like 1:05 or 1:02:03.')).toBeVisible();

    // An editor marker at 0:21 becomes a chapter named after it.
    await page.evaluate(() => (window as unknown as { __cuePlayer: { seek(t: number): void } }).__cuePlayer.seek(21));
    await page.getByTestId('edit-add-marker').click();
    await page.getByLabel(/Name of the marker at 0:21/).fill('E2E from a marker');
    await page.getByLabel(/Name of the marker at 0:21/).press('Enter');
    await page.getByTestId('edit-chapters-from-markers').click();
    await expect.poll(async () => (await chaptersOf(page)).map((c) => c.title)).toContain('E2E from a marker');

    // Cut 2-5 s: every later chapter lands 3 s earlier in the file.
    await selectRange(page, 2, 5);
    await page.keyboard.press('Delete');
    await saved(page);
    // Where the stored start lands after the cut as saved (the drag picks about 2-5 s, to the pixel).
    const { clips } = (await api(page, 'GET', `/api/edits/${editId}`)).body!.edit!.doc as unknown as { clips: Array<{ start: number; end: number }> };
    const edited = clips.filter((c) => c.start < moved).reduce((sum, c) => sum + Math.min(c.end, moved) - c.start, 0);
    expect(edited).toBeCloseTo(moved - 3, 0);
    await expect(page.getByLabel('Start of the chapter E2E middle')).toHaveValue(timecode(edited));

    // Podcast preset: MP3 with chapters.
    await page.getByTestId('export-open').click();
    await sheet(page).locator('[data-preset="podcast"]').click();
    await expect(sheet(page).getByTestId('export-chapters')).toBeChecked();
    await sheet(page).getByTestId('export-start').click();
    const row = sheet(page).getByTestId('export-row').first();
    await ready(row);
    const [done] = await exportsOf(page, editId);
    expect(done.chapters?.map((c) => c.title)).toEqual(['E2E opening', 'E2E middle', 'E2E from a marker']);

    const mp3 = await download(page, row.getByTestId('export-download'), test.info().outputPath('chapters.mp3'));
    const inFile = probeChapters(mp3);
    expect(inFile.map((c) => c.tags?.title)).toEqual(['E2E opening', 'E2E middle', 'E2E from a marker']);
    inFile.forEach((c, i) => expect(Number(c.start_time)).toBeCloseTo(done.chapters![i].start, 1));
    const tag = fs.readFileSync(mp3).subarray(0, 8192).toString('latin1');
    expect(tag.includes('CTOC') && tag.includes('CHAP')).toBe(true);

    // Podcasting 2.0 JSON: same times as the MP3.
    const jsonFile = await download(page, row.getByTestId('export-chapters-json'), test.info().outputPath('chapters.json'));
    const json = JSON.parse(fs.readFileSync(jsonFile, 'utf8')) as { version: string; chapters: Array<{ startTime: number; title: string }> };
    expect(json.version).toBe('1.2.0');
    expect(json.chapters.map((c) => c.title)).toEqual(['E2E opening', 'E2E middle', 'E2E from a marker']);
    json.chapters.forEach((c, i) => expect(c.startTime).toBeCloseTo(Number(inFile[i].start_time), 1));

    // YouTube text: first line 0:00, then the file's times.
    await row.getByTestId('export-copy-chapters').click();
    const text = await page.evaluate(() => navigator.clipboard.readText());
    expect(text.split('\n')[0]).toBe('0:00 E2E opening');
    expect(text.split('\n')).toHaveLength(3);
    await page.screenshot({ path: test.info().outputPath('chapters-export.png') });
  } finally {
    await api(page, 'PUT', `/api/recordings/${TAKE}/chapters`, { chapters: before.map((c) => ({ start: c.start, title: c.title })) });
    for (const e of await exportsOf(page, editId).catch(() => [])) await api(page, 'DELETE', `/api/exports/${e.id}`);
    await removeEditsNamed(page, TAKE, NAME);
  }
});
