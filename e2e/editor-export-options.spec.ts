import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { test, expect } from './support/test';
import type { Locator, Page } from '@playwright/test';
import { endCardSec, signIn } from './support/helpers';
import { api, editorUp, removeEditsNamed, saved, seek, selectRange, findVideoTake } from './support/editor';

/**
 * Export options (components/tape/edit/export/ExportOptions.tsx), rendered by
 * the real engine and checked with ffprobe:
 * - presets: Shorts/Reels/TikTok switches the canvas to 9:16 through the
 *   editor's own canvas change (one undo step) and says what it set;
 * - frame rate: 25 fps gives a 25/1 file of the edited length, 60 is not
 *   offered on a 30 fps take, and the sheet says why;
 * - a selection: the file is that part's length;
 * - a still frame at the playhead: a PNG at the canvas size;
 * - a GIF of a selection: the GIF's length and width, a sane size; more than
 *   15 s is refused before starting;
 * - chapters: embedded in the MP4 when the take has chapters (ffprobe).
 * Edits are named "E2E export options" and deleted at the end with their exports.
 */

const NAME = 'E2E export options';
const VIDEO_TAKE = process.env.E2E_VIDEO_TAKE ?? findVideoTake();
const RENDER_MS = 480_000;

interface ExportRow { id: string; status: string; kind: string; fps?: number; range?: { from: number; to: number }; durationSec?: number; chapters?: Array<{ start: number; title: string }>; files?: Array<{ name: string; sizeBytes: number }> }
const exportsOf = async (page: Page, editId: string): Promise<ExportRow[]> => ((await api(page, 'GET', `/api/edits/${editId}/exports`)).body as unknown as { exports: ExportRow[] }).exports;

async function newEdit(page: Page, name: string): Promise<{ id: string; rev: number; length: number; doc: Record<string, unknown> }> {
  const made = await api(page, 'POST', '/api/edits', { recordingId: VIDEO_TAKE, name });
  expect(made.status).toBe(201);
  const edit = made.body!.edit!;
  return { id: edit.id, rev: edit.rev, length: edit.doc.clips[0].end, doc: edit.doc as unknown as Record<string, unknown> };
}
async function cleanUp(page: Page, editId?: string): Promise<void> {
  if (editId) for (const e of await exportsOf(page, editId).catch(() => [])) await api(page, 'DELETE', `/api/exports/${e.id}`);
  await removeEditsNamed(page, VIDEO_TAKE, NAME);
}

const sheet = (page: Page) => page.getByRole('dialog', { name: 'Export' });
const rows = (page: Page) => sheet(page).getByTestId('export-row');
const openSheet = async (page: Page) => { await page.getByTestId('export-open').click(); await expect(sheet(page)).toBeVisible(); };
const closeSheet = async (page: Page) => { await page.keyboard.press('Escape'); await expect(sheet(page)).toHaveCount(0); };
const pick = (page: Page, group: string, name: string | RegExp) => sheet(page).getByRole('radiogroup', { name: group }).getByRole('radio', { name, exact: typeof name === 'string' }).click();
const start = (page: Page) => sheet(page).getByTestId('export-start').click();
const ready = (row: Locator) => expect(row).toHaveAttribute('data-status', 'ready', { timeout: RENDER_MS });

async function download(page: Page, button: Locator, to: string): Promise<string> {
  const [got] = await Promise.all([page.waitForEvent('download', { timeout: 120_000 }), button.click()]);
  await got.saveAs(to);
  return to;
}
function probe(file: string): { duration: number; width: number; height: number; rate: string; frames: number; codec: string } {
  const out = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-show_entries', 'format=duration:stream=codec_type,codec_name,width,height,r_frame_rate,nb_read_frames', '-of', 'json', file], { encoding: 'utf8' })) as { format: { duration?: string }; streams: Array<{ codec_type: string; codec_name: string; width?: number; height?: number; r_frame_rate?: string; nb_read_frames?: string }> };
  const v = out.streams.find((s) => s.codec_type === 'video');
  return { duration: Number(out.format.duration ?? 0), width: v?.width ?? 0, height: v?.height ?? 0, rate: v?.r_frame_rate ?? '', frames: Number(v?.nb_read_frames ?? 0), codec: v?.codec_name ?? '' };
}
const chaptersIn = (file: string) => (JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_chapters', '-of', 'json', file], { encoding: 'utf8' })) as { chapters: Array<{ start_time: string; tags?: { title?: string } }> }).chapters;

test('export options: preset, 25 fps, a selection, a still frame and a GIF', async ({ page }) => {
  test.setTimeout(1_200_000);
  await signIn(page);
  await cleanUp(page);
  const edit = await newEdit(page, NAME);
  try {
    await page.goto(`/dashboard/edit/${edit.id}`);
    await editorUp(page);

    // Preset: vertical switches the canvas through the editor's canvas change, says what it set, and one undo puts it back.
    await openSheet(page);
    await sheet(page).locator('[data-preset="vertical"]').click();
    await expect(sheet(page).locator('[data-preset="vertical"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(sheet(page).getByTestId('export-preset-hint')).toContainText('portrait 9:16 canvas, 1080p, 30 fps');
    await expect(sheet(page).getByTestId('export-summary')).toContainText('1080 × 1920');
    await saved(page);
    expect(((await api(page, 'GET', `/api/edits/${edit.id}`)).body!.edit!.doc as unknown as { format: string }).format).toBe('portrait');
    await page.screenshot({ path: test.info().outputPath('options-preset.png') });
    await closeSheet(page);
    await page.keyboard.press('ControlOrMeta+z');
    await saved(page);
    expect(((await api(page, 'GET', `/api/edits/${edit.id}`)).body!.edit!.doc as unknown as { format: string }).format).toBe('landscape');

    // Frame rate: 60 is not offered on a take recorded at 30, and the sheet says why; 25 makes a 25/1 file of the edit's length.
    await openSheet(page);
    await expect(sheet(page).getByRole('radiogroup', { name: 'Frame rate' }).getByRole('radio', { name: '60', exact: true })).toHaveCount(0);
    await expect(sheet(page).getByTestId('export-rate-hint')).toContainText('60 is not offered');
    await pick(page, 'Resolution', '720p');
    await pick(page, 'Frame rate', '25');
    await start(page);
    const r25 = rows(page).first();
    await expect(r25).toContainText('Video · 720p · 25 fps · MP4');
    await ready(r25);
    const f25 = probe(await download(page, r25.getByTestId('export-download'), test.info().outputPath('video25.mp4')));
    process.stdout.write(`\n[25 fps] ${f25.rate}, ${f25.frames} frames, ${f25.duration.toFixed(3)} s of ${edit.length.toFixed(3)} s\n`);
    expect(f25.rate).toBe('25/1');
    expect(Math.abs(f25.duration - edit.length - endCardSec())).toBeLessThan(0.1);
    expect(Math.abs(f25.frames - Math.round((edit.length + endCardSec()) * 25))).toBeLessThanOrEqual(1);
    await closeSheet(page);

    // A selection: the file is exactly that part.
    await selectRange(page, 2, 6);
    await openSheet(page);
    await pick(page, 'Part', /^Selection/);
    await pick(page, 'Resolution', '720p');
    await pick(page, 'Frame rate', '30');
    const before = await rows(page).count();
    await start(page);
    // The 25 fps row above is ready already; wait for the new row before reading it.
    await expect(rows(page)).toHaveCount(before + 1);
    const part = rows(page).first();
    await ready(part);
    const [partRow] = await exportsOf(page, edit.id);
    const partLen = partRow.range!.to - partRow.range!.from;
    const fp = probe(await download(page, part.getByTestId('export-download'), test.info().outputPath('part.mp4')));
    process.stdout.write(`[part] ${partRow.range!.from.toFixed(2)}-${partRow.range!.to.toFixed(2)}, file ${fp.duration.toFixed(3)} s\n`);
    expect(partLen).toBeGreaterThan(3.5);
    expect(Math.abs(fp.duration - partLen - endCardSec())).toBeLessThan(0.1);

    // A GIF of the selection: its length, 480 wide, a sane size.
    await pick(page, 'What to make', /^GIF/);
    await expect(sheet(page).getByTestId('export-gif-problem')).toHaveCount(0);
    await pick(page, 'Part', /^Selection/);
    await start(page);
    const gif = rows(page).first();
    await expect(gif).toHaveAttribute('data-kind', 'gif');
    await ready(gif);
    const gp = probe(await download(page, gif.getByTestId('export-download'), test.info().outputPath('part.gif')));
    const gifBytes = fs.statSync(test.info().outputPath('part.gif')).size;
    process.stdout.write(`[gif] ${gp.width}x${gp.height}, ${gp.frames} frames, ${gp.duration.toFixed(2)} s, ${gifBytes} bytes\n`);
    expect(gp.codec).toBe('gif');
    expect(gp.width).toBe(480);
    expect(Math.abs(gp.duration - partLen)).toBeLessThan(0.2);
    expect(gifBytes).toBeLessThan(15_000_000);
    await closeSheet(page);

    // A GIF of the whole edit (longer than 15 s) is refused before starting, with how to fix it.
    await page.keyboard.press('Escape');
    await openSheet(page);
    if (edit.length > 15) {
      await pick(page, 'What to make', /^GIF/);
      await expect(sheet(page).getByTestId('export-gif-problem')).toContainText('up to 15 seconds');
      await expect(sheet(page).getByTestId('export-start')).toHaveAttribute('aria-disabled', 'true');
    }
    await closeSheet(page);

    // A still frame at the playhead: a PNG at the canvas size.
    await seek(page, 3.2);
    await openSheet(page);
    await pick(page, 'What to make', /^Still frame/);
    await expect(sheet(page).getByTestId('export-still-hint')).toContainText('0:03.2');
    await pick(page, 'Resolution', '720p');
    await start(page);
    const still = rows(page).first();
    await expect(still).toContainText('Still frame · 720p · PNG · at 0:03.2');
    await ready(still);
    const sp = probe(await download(page, still.getByTestId('export-download'), test.info().outputPath('still.png')));
    expect(sp.codec).toBe('png');
    expect([sp.width, sp.height]).toEqual([1280, 720]);
    await page.screenshot({ path: test.info().outputPath('options-rows.png') });
  } finally {
    await cleanUp(page, edit.id);
  }
});

test('export options: chapters are embedded in the MP4 at edited times', async ({ page }) => {
  test.setTimeout(700_000);
  await signIn(page);
  const edit = await newEdit(page, `${NAME} chapters`);
  const before = (await api(page, 'GET', `/api/recordings/${VIDEO_TAKE}/chapters`)).body as unknown as { chapters?: Array<{ id: string; start: number; title: string }> };
  try {
    // Two chapters on the take for this test (the take's own list is put back afterwards).
    const put = await api(page, 'PUT', `/api/recordings/${VIDEO_TAKE}/chapters`, { chapters: [{ start: 0, title: 'E2E start' }, { start: 12, title: 'E2E later' }] });
    test.skip(put.status >= 400, `chapters could not be set on the take (${put.status})`);
    await page.goto(`/dashboard/edit/${edit.id}`);
    await editorUp(page);
    // Cut 2-5 s: the second chapter lands 3 s earlier in the file.
    await selectRange(page, 2, 5);
    await page.keyboard.press('Delete');
    await saved(page);
    await openSheet(page);
    await expect(sheet(page).getByTestId('export-chapters')).toBeChecked();
    await pick(page, 'Resolution', '720p');
    await start(page);
    const row = rows(page).first();
    await ready(row);
    await expect(row.getByTestId('export-copy-chapters')).toBeVisible();
    const [done] = await exportsOf(page, edit.id);
    const file = await download(page, row.getByTestId('export-download'), test.info().outputPath('chapters.mp4'));
    const chapters = chaptersIn(file);
    process.stdout.write(`\n[chapters] ${JSON.stringify(chapters.map((c) => [Number(c.start_time).toFixed(2), c.tags?.title]))}\n`);
    expect(chapters.map((c) => c.tags?.title)).toEqual(['E2E start', 'E2E later']);
    expect(Number(chapters[1].start_time)).toBeCloseTo(done.chapters![1].start, 1);
    // The take's second chapter starts near 12 s (snapped to a word); 3 s are cut before it.
    const stored = ((await api(page, 'GET', `/api/recordings/${VIDEO_TAKE}/chapters`)).body as unknown as { chapters: Array<{ start: number }> }).chapters;
    expect(Math.abs(Number(chapters[1].start_time) - (stored[1].start - 3))).toBeLessThan(0.4);
  } finally {
    if (before?.chapters) await api(page, 'PUT', `/api/recordings/${VIDEO_TAKE}/chapters`, { chapters: before.chapters.map((c) => ({ start: c.start, title: c.title })) });
    await cleanUp(page, edit.id);
  }
});

test('export options: HEVC, ProRes and WebM files in their containers; a GIF refuses a codec', async ({ page }) => {
  test.setTimeout(1_500_000);
  await signIn(page);
  const edit = await newEdit(page, `${NAME} codecs`);
  try {
    // The server refuses a codec on anything but a video, and an unknown one.
    expect((await api(page, 'POST', `/api/edits/${edit.id}/exports`, { kind: 'gif', codec: 'prores' })).status).toBe(400);
    expect((await api(page, 'POST', `/api/edits/${edit.id}/exports`, { kind: 'video', codec: 'av1' })).status).toBe(400);
    await page.goto(`/dashboard/edit/${edit.id}`);
    await editorUp(page);
    await selectRange(page, 1, 4);
    const cases = [
      { label: 'HEVC', quality: 'Smaller file', ext: 'mp4', codec: 'hevc', words: 'MP4 · HEVC · Smaller file' },
      { label: 'ProRes', quality: 'Standard', ext: 'mov', codec: 'prores', words: 'MOV · ProRes' },
      { label: 'WebM', quality: 'High', ext: 'webm', codec: 'vp9', words: 'WEBM · WebM · High' },
    ];
    for (const c of cases) {
      await openSheet(page);
      await pick(page, 'Part', /^Selection/);
      await pick(page, 'Resolution', '720p');
      await pick(page, 'Format', c.label);
      await pick(page, 'Quality', c.quality);
      await expect(sheet(page).getByTestId('export-size-estimate')).toContainText(/about [\d.]+ (MB|GB) to/);
      await expect(sheet(page).getByTestId('export-summary')).toContainText(c.ext.toUpperCase());
      await start(page);
      const row = rows(page).first();
      await expect(row).toContainText(c.words);
      await ready(row);
      const file = await download(page, row.getByTestId('export-download'), test.info().outputPath(`codec.${c.ext}`));
      const f = probe(file);
      process.stdout.write(`\n[${c.codec}] ${f.codec}, ${f.width}x${f.height}, ${f.duration.toFixed(3)} s, ${fs.statSync(file).size} bytes\n`);
      expect(f.codec).toBe(c.codec);
      expect(f.height).toBe(720);
      expect(f.duration).toBeGreaterThan(2.5);
      await closeSheet(page);
    }
    // A platform preset is an MP4 (H.264) again.
    await openSheet(page);
    await sheet(page).locator('[data-preset="youtube"]').click();
    await expect(sheet(page).getByRole('radiogroup', { name: 'Format' }).getByRole('radio', { name: 'H.264', exact: true })).toHaveAttribute('aria-checked', 'true');
    await closeSheet(page);
  } finally {
    await cleanUp(page, edit.id);
  }
});
