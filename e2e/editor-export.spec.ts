import { execFileSync, spawnSync } from 'node:child_process';
import { test, expect } from './support/test';
import type { Locator, Page } from '@playwright/test';
import { endCardSec, signIn } from './support/helpers';
import { api, editorUp, removeEditsNamed, saved, selectRange, findVideoTake, findAudioTake } from './support/editor';

/**
 * Exporting an edit (components/tape/edit/export) on real takes of the test
 * account, rendered by the real engine and checked with ffprobe / ffmpeg:
 * - a two-person video take: cut, export 720p, real progress, reload while it
 *   renders, download (length equals the edited length, 1280 x 720), the
 *   "earlier version" notice after another cut, Export again, Cancel;
 * - what is not in exported files yet (an added source, captions) is said
 *   before starting and on the finished file;
 * - a sound-only take: no Video, MP3 at -16 LUFS (the shown loudness equals
 *   what ffmpeg measures on the file), separate tracks per person.
 * Edits are named "E2E export ..." and deleted at the end with their exports.
 * The servers may restart under a render (other work saving files); the
 * engine picks the export up again, so the waits here are long.
 */

const NAME = 'E2E export';
const VIDEO_TAKE = process.env.E2E_VIDEO_TAKE ?? findVideoTake();
const AUDIO_TAKE = process.env.E2E_AUDIO_TAKE ?? findAudioTake();
const RENDER_MS = 480_000;

interface ExportRow { id: string; status: string; kind: string; rev: number; durationSec?: number; skipped?: string[]; loudness?: { integrated: number; reached?: boolean }; files?: Array<{ name: string; sizeBytes: number }> }
const exportsOf = async (page: Page, editId: string): Promise<ExportRow[]> => ((await api(page, 'GET', `/api/edits/${editId}/exports`)).body as unknown as { exports: ExportRow[] }).exports;

async function newEdit(page: Page, takeId: string, name: string): Promise<{ id: string; rev: number; length: number; doc: Record<string, unknown> }> {
  const made = await api(page, 'POST', '/api/edits', { recordingId: takeId, name });
  expect(made.status).toBe(201);
  const edit = made.body!.edit!;
  return { id: edit.id, rev: edit.rev, length: edit.doc.clips[0].end, doc: edit.doc as unknown as Record<string, unknown> };
}

async function cleanUp(page: Page, takeId: string, editId?: string): Promise<void> {
  if (editId) for (const e of await exportsOf(page, editId).catch(() => [])) await api(page, 'DELETE', `/api/exports/${e.id}`);
  await removeEditsNamed(page, takeId, NAME);
}

const sheet = (page: Page) => page.getByRole('dialog', { name: 'Export' });
const rows = (page: Page) => sheet(page).getByTestId('export-row');
const openSheet = async (page: Page) => { await page.getByTestId('export-open').click(); await expect(sheet(page)).toBeVisible(); };
const pick = (page: Page, group: string, name: string | RegExp) => sheet(page).getByRole('radiogroup', { name: group }).getByRole('radio', { name, exact: true }).click();
const start = (page: Page) => sheet(page).getByTestId('export-start').click();
const ready = (row: Locator) => expect(row).toHaveAttribute('data-status', 'ready', { timeout: RENDER_MS });

/** Clicks the row's Download and saves the file the browser receives. */
async function download(page: Page, button: Locator, to: string): Promise<{ path: string; name: string }> {
  const [got] = await Promise.all([page.waitForEvent('download', { timeout: 120_000 }), button.click()]);
  await got.saveAs(to);
  return { path: to, name: got.suggestedFilename() };
}

function probe(file: string): { duration: number; width: number; height: number; audio: boolean } {
  const out = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,width,height', '-of', 'json', file], { encoding: 'utf8' })) as { format: { duration: string }; streams: Array<{ codec_type: string; width?: number; height?: number }> };
  const v = out.streams.find((s) => s.codec_type === 'video');
  return { duration: Number(out.format.duration), width: v?.width ?? 0, height: v?.height ?? 0, audio: out.streams.some((s) => s.codec_type === 'audio') };
}

/** Integrated loudness of a file, by ffmpeg's EBU R128 meter. */
function measuredLufs(file: string): number {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-af', 'ebur128', '-f', 'null', '-'], { encoding: 'utf8' });
  const summary = r.stderr.slice(r.stderr.lastIndexOf('Summary:'));
  return Number(/I:\s+(-?[\d.]+) LUFS/.exec(summary)?.[1]);
}

test('export: cut, video 720p with real progress, reload mid-render, download, earlier version, cancel', async ({ page }) => {
  test.setTimeout(900_000);
  await signIn(page);
  await cleanUp(page, VIDEO_TAKE);
  const edit = await newEdit(page, VIDEO_TAKE, NAME);
  try {
    await page.goto(`/dashboard/edit/${edit.id}`);
    await editorUp(page);
    await selectRange(page, 2, 5);
    await page.keyboard.press('Delete');
    await saved(page);
    const stored = (await api(page, 'GET', `/api/edits/${edit.id}`)).body!.edit!;
    const length = stored.doc.clips.reduce((sum, c) => sum + (c.end - c.start), 0);
    expect(length).toBeGreaterThan(edit.length - 3.3);
    expect(length).toBeLessThan(edit.length - 2.7);

    // The sheet: six kinds (video, audio, separate tracks, still frame, GIF, timeline), what the file will be, nothing left out on a plain edit.
    await openSheet(page);
    await expect(sheet(page).getByRole('radiogroup', { name: 'What to make' }).getByRole('radio')).toHaveCount(6);
    await expect(sheet(page).getByTestId('export-empty')).toBeVisible();
    await expect(sheet(page).getByTestId('export-skipped')).toHaveCount(0);
    await pick(page, 'Resolution', '720p');
    await expect(sheet(page).getByTestId('export-summary')).toContainText('1280 × 720');
    await expect(sheet(page).getByTestId('export-length')).toHaveText(`0:${String(Math.round(length)).padStart(2, '0')}`);
    await expect(sheet(page).getByRole('radio', { name: '4K' })).toHaveCount(0); // 720p cameras: the server would refuse 4K
    await page.screenshot({ path: test.info().outputPath('export-sheet.png') });

    // Start: a row appears, the bar moves with the server's numbers, the top bar carries it with the sheet closed.
    await start(page);
    const row = rows(page).first();
    await expect(row).toContainText('Video · 720p · MP4');
    await expect(row.getByTestId('export-status')).toHaveText(/Waiting|Rendering \d+%/);
    const seen = new Set<number>();
    // The bar moves: three different numbers, or two when a fast machine finishes this short take between reads.
    // Reads are bounded: the bar goes away once the row is Ready, and an unbounded read waits for it until the test times out.
    await expect.poll(async () => {
      const v = await row.getByTestId('export-bar').getAttribute('aria-valuenow', { timeout: 1000 }).catch(() => null);
      if (v) seen.add(Number(v));
      const finished = (await row.getAttribute('data-status', { timeout: 1000 }).catch(() => null)) === 'ready';
      return seen.size >= 3 || (finished && seen.size >= 2);
    }, { timeout: RENDER_MS, intervals: [200] }).toBe(true);
    await page.screenshot({ path: test.info().outputPath('export-rendering.png') });
    await page.keyboard.press('Escape');
    await expect(sheet(page)).toHaveCount(0);
    await expect(page.getByTestId('export-open')).toHaveAttribute('data-badge', /^(working|done|)$/); // a render that finished with the sheet open counts as seen

    // Reload while it renders: still there, still moving, then Ready.
    await page.reload();
    await editorUp(page);
    await expect(page.getByTestId('export-open')).toHaveAttribute('data-badge', /^(working|done|)$/, { timeout: 30_000 });
    await openSheet(page);
    await ready(rows(page).first());
    await expect(rows(page).first().getByTestId('export-status')).toContainText(/^Ready · 0:\d\d · [\d.]+ (KB|MB)/);
    await page.screenshot({ path: test.info().outputPath('export-ready.png') });
    const [done] = await exportsOf(page, edit.id);
    expect(done.status).toBe('ready');

    // The file: the edited length, the size asked for, with sound, and the size the row shows.
    const file = await download(page, rows(page).first().getByTestId('export-download'), test.info().outputPath('video.mp4'));
    expect(file.name).toBe(done.files![0].name);
    const p = probe(file.path);
    process.stdout.write(`\n[video] edited ${length.toFixed(3)} s, file ${p.duration.toFixed(3)} s, ${p.width}x${p.height}, ${done.files![0].sizeBytes} bytes\n`);
    expect(Math.abs(p.duration - length - endCardSec())).toBeLessThan(0.12);
    expect([p.width, p.height]).toEqual([1280, 720]);
    expect(p.audio).toBe(true);

    // Change the edit: the finished export says it is from an earlier version and offers to make it again.
    await page.keyboard.press('Escape');
    await selectRange(page, 8, 10);
    await page.keyboard.press('Delete');
    await saved(page);
    await openSheet(page);
    await expect(rows(page).first().getByTestId('export-stale')).toContainText('Made from an earlier version of this edit.');
    await page.screenshot({ path: test.info().outputPath('export-earlier-version.png') });
    await rows(page).first().getByTestId('export-stale').getByRole('button', { name: 'Export again' }).click();
    await expect(rows(page)).toHaveCount(2);
    const again = rows(page).first();
    await expect(again.getByTestId('export-stale')).toHaveCount(0);

    // Cancel while it is in progress.
    await again.getByRole('button', { name: 'Cancel' }).click();
    await expect(again).toHaveAttribute('data-status', 'cancelled');
    await expect(again.getByTestId('export-status')).toHaveText('Cancelled');
    expect((await exportsOf(page, edit.id))[0].status).toBe('cancelled');

    // Delete asks first, then the row and its files go.
    await again.getByRole('button', { name: /^Delete the/ }).click();
    await sheet(page).getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
    await expect(rows(page)).toHaveCount(1);
    // The confirm row is not an export-row, so the count above drops before the delete lands: wait for the server.
    await expect.poll(async () => (await exportsOf(page, edit.id)).length).toBe(1);
  } finally {
    await cleanUp(page, VIDEO_TAKE, edit.id);
  }
});

test('export: an added source and captions are put into the file, so nothing is said to be left out', async ({ page }) => {
  test.setTimeout(700_000);
  await signIn(page);
  const edit = await newEdit(page, VIDEO_TAKE, `${NAME} notice`);
  try {
    const layer = { id: 'e2etext', type: 'text', name: 'E2E title', x: 10, y: 10, w: 40, h: 12, rotation: 0, crop: { t: 0, r: 0, b: 0, l: 0 }, opacity: 1, radius: 0, visible: true, locked: false, props: { text: 'Hello' } };
    const put = await api(page, 'PUT', `/api/edits/${edit.id}`, { rev: edit.rev, doc: { ...edit.doc, clips: [{ id: 'k0', start: 0, end: 6 }], overlays: [{ id: 'e2eov', start: 1, end: 4, layer }], captions: { on: true, style: 'default' } } });
    expect(put.status).toBe(200);
    const doc = (await api(page, 'GET', `/api/edits/${edit.id}`)).body!.edit!.doc as unknown as { overlays: unknown[]; captions: { on: boolean } };
    expect(doc.overlays).toHaveLength(1);
    expect(doc.captions.on).toBe(true);

    await page.goto(`/dashboard/edit/${edit.id}?export=1`); // the Library's link opens the sheet
    await editorUp(page);
    await expect(sheet(page)).toBeVisible();
    await expect(sheet(page).getByTestId('export-skipped')).toHaveCount(0);
    await pick(page, 'What to make', /Video/);
    await pick(page, 'Resolution', '720p');
    await start(page);
    await ready(rows(page).first());
    await expect(rows(page).first().getByTestId('export-made-without')).toHaveCount(0);
    expect((await exportsOf(page, edit.id))[0].skipped ?? []).toEqual([]);
    await page.screenshot({ path: test.info().outputPath('export-with-overlay-and-captions.png') });
  } finally {
    await cleanUp(page, VIDEO_TAKE, edit.id);
  }
});

test('export: a sound-only take has no Video; MP3 at -16 LUFS measures what it says; separate tracks per person', async ({ page }) => {
  test.setTimeout(700_000);
  await signIn(page);
  await cleanUp(page, AUDIO_TAKE);
  const edit = await newEdit(page, AUDIO_TAKE, NAME);
  try {
    await page.goto(`/dashboard/edit/${edit.id}`);
    await editorUp(page);
    await openSheet(page);
    // Audio, separate tracks and timeline (each voice its own track in another editor); nothing with a picture.
    await expect(sheet(page).getByRole('radiogroup', { name: 'What to make' }).getByRole('radio')).toHaveCount(3);
    await expect(sheet(page).getByRole('radio', { name: /Video/ })).toHaveCount(0);
    await expect(sheet(page).getByRole('radio', { name: /Timeline/ })).toHaveCount(1);
    await expect(sheet(page).getByTestId('export-no-video')).toHaveText('This take has sound only, so there is no video to export.');

    // Loudness is part of the edit: one named undo step, saved before the export starts.
    await pick(page, 'Loudness', '-14 LUFS');
    await pick(page, 'Loudness', '-16 LUFS');
    await expect(sheet(page).getByTestId('export-loudness-hint')).toContainText('podcast apps');
    await pick(page, 'File type', 'MP3');
    await page.screenshot({ path: test.info().outputPath('export-audio-only.png') });
    await start(page);
    const row = rows(page).first();
    await expect(row).toContainText('Audio · MP3');
    await ready(row);
    expect(((await api(page, 'GET', `/api/edits/${edit.id}`)).body!.edit!.doc as unknown as { audio: { loudness: string } }).audio.loudness).toBe('-16');
    const [done] = await exportsOf(page, edit.id);
    // A recording whose peaks stop it short of -16 says so in the note under the row (with the level it reached)
    // instead of on the status line; which one depends on the take, so read whichever Cue shows.
    const reached = done.loudness!.reached !== false;
    const said = reached ? await row.getByTestId('export-status').innerText() : await row.getByTestId('export-loudness-note').innerText();
    const shown = Number(/(-\d+\.\d) LUFS/.exec(said)?.[1]);
    expect(shown).toBeCloseTo(done.loudness!.integrated, 1);
    const file = await download(page, row.getByTestId('export-download'), test.info().outputPath('audio.mp3'));
    expect(file.name).toMatch(/\.mp3$/);
    const lufs = measuredLufs(file.path);
    const p = probe(file.path);
    process.stdout.write(`\n[audio] shown ${shown} LUFS, ffmpeg ebur128 ${lufs} LUFS, file ${p.duration.toFixed(3)} s of ${edit.length} s\n`);
    expect(Math.abs(lufs - shown)).toBeLessThan(0.6);
    if (reached) expect(Math.abs(lufs - -16)).toBeLessThan(1.2);
    else expect(lufs).toBeLessThan(-16 + 0.6);
    expect(Math.abs(p.duration - edit.length)).toBeLessThan(0.15);

    // Separate tracks: one file per person, named, each with its own link.
    await pick(page, 'What to make', /Separate tracks/);
    await start(page);
    const tracks = rows(page).first();
    await expect(tracks).toHaveAttribute('data-kind', 'tracks');
    await ready(tracks);
    await expect(tracks.getByTestId('export-file')).toHaveCount(2);
    await page.screenshot({ path: test.info().outputPath('export-tracks.png') });
    const names = (await exportsOf(page, edit.id))[0].files!.map((f) => f.name);
    for (let i = 0; i < 2; i++) {
      const got = await download(page, tracks.getByTestId('export-file').nth(i).getByRole('button', { name: /^Download/ }), test.info().outputPath(`track-${i}.wav`));
      expect(got.name).toBe(names[i]);
      expect(Math.abs(probe(got.path).duration - edit.length)).toBeLessThan(0.15);
    }
  } finally {
    await cleanUp(page, AUDIO_TAKE, edit.id);
  }
});
