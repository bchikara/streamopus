import { execFileSync } from 'node:child_process';
import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { endCardSec, signIn } from './support/helpers';
import { api, editorUp, saved, selectRange } from './support/editor';

/**
 * A file made elsewhere, added in the Library, edited and exported
 * (backend services/media/prepare.ts, components/tape/library/AddRecordings.tsx):
 * - an HEVC phone-style video held upright (stored wide, turned 90 degrees on
 *   display; does not play in every browser, so a browser copy is made and
 *   editing waits for it) and a FLAC (same, audio);
 * - the upright video's edit starts in 9:16, the person filling the canvas;
 * - "Preparing for editing…" shows until the file is editable, then Edit;
 * - the Layout panel explains instead of offering layouts (one person, no screen);
 * - the transcript starts by itself;
 * - cut in the editor, export (720p MP4 / MP3) and check the file with ffprobe:
 *   the edited length (a video export adds the 2 s "Made with Cue" end card on
 *   Free, endCardSec(); an audio export never does), and for the video the
 *   picture size of the edit. The cut itself is pinned frame by frame in
 *   backend services/export/__checks__/export-upload-length.check.ts.
 * Everything goes into a new show "E2E upload ..." that is deleted at the end
 * (the show's deletion removes its recordings, browser copies and stored files).
 */

const SHOW = `E2E upload ${Date.now()}`;
const RENDER_MS = 480_000;
const CUT = { from: 2, to: 5 };

function makeFixtures(): { video: string; audio: string } {
  const video = test.info().outputPath('phone clip.mov');
  const stored = test.info().outputPath('stored wide.mov');
  const audio = test.info().outputPath('interview.flac');
  // Like an iPhone held upright: the picture is stored wide with a 90 degree display rotation.
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30', '-f', 'lavfi', '-i', 'sine=frequency=300:sample_rate=48000', '-t', '40',
    '-c:v', 'libx265', '-tag:v', 'hvc1', '-x265-params', 'log-level=error', '-pix_fmt', 'yuv420p', '-c:a', 'aac', stored]);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-display_rotation', '90', '-i', stored, '-c', 'copy', video]);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=500:sample_rate=48000', '-t', '30', '-c:a', 'flac', audio]);
  return { video, audio };
}

function probe(file: string): { duration: number; width: number; height: number; audio: boolean } {
  const out = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,width,height', '-of', 'json', file], { encoding: 'utf8' })) as { format: { duration: string }; streams: Array<{ codec_type: string; width?: number; height?: number }> };
  const v = out.streams.find((s) => s.codec_type === 'video');
  return { duration: Number(out.format.duration), width: v?.width ?? 0, height: v?.height ?? 0, audio: out.streams.some((s) => s.codec_type === 'audio') };
}

interface Item { key: string; name: string; showId: string; showName: string; takes: Array<{ id: string; prep?: { state: string; editable: boolean } }> }
const ofShow = async (page: Page): Promise<Item[]> => (((await api(page, 'GET', '/api/library')).body as unknown as { items?: Item[] }).items ?? []).filter((i) => i.showName === SHOW);

async function addFiles(page: Page, files: string[]): Promise<void> {
  await page.goto('/dashboard/library');
  await page.getByRole('button', { name: 'Add recordings' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add recordings' });
  await expect(dialog.getByText(/up to 10 GB each/)).toBeVisible();
  await dialog.getByLabel('Show').selectOption({ label: 'New show…' });
  await dialog.getByLabel('Name of the new show').fill(SHOW);
  await dialog.locator('input[type=file]').setInputFiles(files);
  await dialog.getByRole('button', { name: /^Add 2 files/ }).click();
  await expect(dialog.getByRole('button', { name: 'Done' })).toBeVisible({ timeout: 180_000 });
  await expect(dialog).toContainText('being prepared for editing');
  await page.screenshot({ path: test.info().outputPath('added.png') });
  await dialog.getByRole('button', { name: 'Done' }).click();
}

/** Whether the local transcription service (Whisper, :5002) answers; CI has none. */
async function transcriberUp(): Promise<boolean> {
  try { return (await fetch('http://localhost:5002/health', { signal: AbortSignal.timeout(3000) })).ok; } catch { return false; }
}

/** The take's page: "Preparing for editing…" until the file can play, then Edit; the transcript starts by itself. */
async function openWhenEditable(page: Page, item: Item): Promise<void> {
  await page.goto(`/dashboard/library/${item.key}`);
  const edit = page.getByRole('button', { name: /^(Edit|Continue editing)$/ });
  await expect(page.getByText(/Preparing for editing/).or(edit).first()).toBeVisible({ timeout: 60_000 });
  await expect(edit).toBeVisible({ timeout: 300_000 });
  await page.screenshot({ path: test.info().outputPath(`${item.name}-editable.png`) });
  // Started by itself: never 'none'. Without the transcription service (CI) the job runs and ends in
  // 'error' ("cannot reach the transcription service"); with it, it is under way or done.
  const transcriber = await transcriberUp();
  if (!transcriber) test.info().annotations.push({ type: 'note', description: 'no transcription service on :5002: checked that the transcript started, not that it finished' });
  await expect.poll(async () => ((await api(page, 'GET', `/api/recordings/${item.takes[0].id}/transcript`)).body as unknown as { status: string }).status, { timeout: 120_000 })
    .toMatch(transcriber ? /queued|processing|ready/ : /queued|processing|ready|error/);
  await edit.click();
  await page.waitForURL(/\/dashboard\/edit\//, { timeout: 60_000 });
  await editorUp(page);
}

async function cutAndExport(page: Page, kind: 'video' | 'audio'): Promise<{ file: string; length: number }> {
  const editId = /\/dashboard\/edit\/([a-f0-9]+)/.exec(page.url())![1];
  await selectRange(page, CUT.from, CUT.to);
  await page.keyboard.press('Delete');
  await saved(page);
  const doc = (await api(page, 'GET', `/api/edits/${editId}`)).body!.edit!.doc;
  const length = doc.clips.reduce((sum, c) => sum + (c.end - c.start), 0);
  const sheet = page.getByRole('dialog', { name: 'Export' });
  await page.getByTestId('export-open').click();
  await expect(sheet).toBeVisible();
  if (kind === 'video') {
    await sheet.getByRole('radiogroup', { name: 'Resolution' }).getByRole('radio', { name: '720p', exact: true }).click();
  } else {
    await expect(sheet.getByRole('radio', { name: /Video/ })).toHaveCount(0);
    await sheet.getByRole('radiogroup', { name: 'File type' }).getByRole('radio', { name: 'MP3', exact: true }).click();
  }
  await sheet.getByTestId('export-start').click();
  const row = sheet.getByTestId('export-row').first();
  await expect(row).toHaveAttribute('data-status', 'ready', { timeout: RENDER_MS });
  const [got] = await Promise.all([page.waitForEvent('download', { timeout: 120_000 }), row.getByTestId('export-download').click()]);
  const file = test.info().outputPath(kind === 'video' ? 'edited.mp4' : 'edited.mp3');
  await got.saveAs(file);
  return { file, length };
}

test('upload: a video and an audio file are prepared, editable, transcribed by themselves, cut and exported', async ({ page }) => {
  test.setTimeout(1_500_000);
  await signIn(page);
  const files = makeFixtures();
  let showId = '';
  try {
    await addFiles(page, [files.video, files.audio]);
    const items = await ofShow(page);
    expect(items).toHaveLength(2);
    showId = items[0].showId;
    const video = items.find((i) => i.name.endsWith('.mov'))!;
    const audio = items.find((i) => i.name.endsWith('.flac'))!;

    await openWhenEditable(page, video);
    // Upright video: the edit starts in 9:16 and the person fills the canvas.
    const editId = /\/dashboard\/edit\/([a-f0-9]+)/.exec(page.url())![1];
    expect((await api(page, 'GET', `/api/edits/${editId}`)).body!.edit!.doc.format).toBe('portrait');
    await expect(page.getByRole('radio', { name: '9:16' })).toHaveAttribute('aria-checked', 'true');
    const canvas = (await page.locator('[data-canvas]').boundingBox())!;
    const seat = (await page.locator('[data-seat]').first().boundingBox())!;
    expect(canvas.height / canvas.width).toBeGreaterThan(1.7);
    expect(seat.width / canvas.width).toBeGreaterThan(0.97);
    expect(seat.height / canvas.height).toBeGreaterThan(0.97);
    await page.locator('[data-canvas]').screenshot({ path: test.info().outputPath('upright-canvas.png') });
    // One person and no shared screen: no layouts to choose between, the panel says why.
    await page.getByRole('tab', { name: 'Layout' }).click();
    await expect(page.getByTestId('edit-layout-single')).toBeVisible();
    await expect(page.getByRole('radiogroup', { name: 'Layout' })).toHaveCount(0);
    const v = await cutAndExport(page, 'video');
    const pv = probe(v.file);
    const card = endCardSec();
    process.stdout.write(`\n[video] edited ${v.length.toFixed(3)} s, end card ${card} s, file ${pv.duration.toFixed(3)} s, ${pv.width}x${pv.height}\n`);
    expect(Math.abs(pv.duration - v.length - card)).toBeLessThan(0.15);
    expect(Math.abs(v.length - (40 - (CUT.to - CUT.from)))).toBeLessThan(0.5);
    expect([pv.width, pv.height]).toEqual([720, 1280]);
    expect(pv.audio).toBe(true);

    await openWhenEditable(page, audio);
    const a = await cutAndExport(page, 'audio');
    const pa = probe(a.file);
    process.stdout.write(`[audio] edited ${a.length.toFixed(3)} s, file ${pa.duration.toFixed(3)} s\n`);
    expect(Math.abs(pa.duration - a.length)).toBeLessThan(0.15);
    expect(Math.abs(a.length - (30 - (CUT.to - CUT.from)))).toBeLessThan(0.5);
  } finally {
    if (!showId) showId = (await ofShow(page))[0]?.showId ?? '';
    if (showId) expect((await api(page, 'DELETE', `/api/projects/${showId}`)).status).toBe(200);
  }
});
