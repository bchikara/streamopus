import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { endCardSec, signIn } from './support/helpers';
import { API, api, editorUp, redo, saved, seek, undo } from './support/editor';

/**
 * One edit from two files of a show (lib/edit/sources.ts, components/tape/edit/sources/):
 * - file A (red picture, 440 Hz) is added through the API and an edit made of it;
 * - file B (blue picture, 880 Hz) is added from the editor's own Media panel
 *   ("Add files"), shows "Preparing" on its row, then can be used;
 * - Add at the playhead inserts B and ripples; undo and redo;
 * - Replace puts B in the place of a clip at its length; dragging B from the
 *   bin onto the timeline adds what is left of it at the end;
 * - playing across the change from A to B keeps the clock running and the
 *   picture and sound in step;
 * - a reload keeps it all; a 720p export has A's picture and sound where A
 *   plays and B's where B plays, and the edit's length.
 * Everything is made in a new show "E2E sources ..." and deleted at the end.
 */

const SHOW = `E2E sources ${Date.now()}`;
const RENDER_MS = 480_000;
// Media and the export go to a folder of this test's own: another spec run starting at the same time empties e2e/.results.
let WORK = '';

function makeFile(name: string, color: string, hz: number, sec: number): string {
  const file = path.join(WORK, name);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${color}:s=320x240:r=30`, '-f', 'lavfi', '-i', `sine=frequency=${hz}:sample_rate=48000`, '-t', String(sec),
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-g', '15', '-c:a', 'aac', '-shortest', file]);
  return file;
}

/** Sends a small file to the show the way the Library does (POST /api/upload). */
async function upload(page: Page, file: string, showId: string): Promise<void> {
  const b64 = fs.readFileSync(file).toString('base64');
  const status = await page.evaluate(async ([data, name, show, base]) => {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const form = new FormData();
    form.append('file', new Blob([bytes], { type: 'video/mp4' }), name);
    form.append('projectId', show);
    form.append('name', name);
    const token = localStorage.getItem('token');
    const r = await fetch(`${base}/api/upload`, { method: 'POST', credentials: 'include', headers: token ? { Authorization: `Bearer ${token}` } : {}, body: form });
    return r.status;
  }, [b64, file.split('/').pop() as string, showId, API] as const);
  expect(status).toBeLessThan(300);
}

interface Rec { id: string; name: string; prep?: { editable: boolean } }
async function recordingsOf(page: Page, showId: string): Promise<Rec[]> {
  const items = ((await api(page, 'GET', '/api/library')).body as unknown as { items?: Array<{ showId: string; takes: Rec[] }> }).items ?? [];
  return items.filter((i) => i.showId === showId).flatMap((i) => i.takes);
}

/** Average colour of the frame at `sec` (r, g, b). */
function colourAt(file: string, sec: number): number[] {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-ss', String(sec), '-i', file, '-frames:v', '1', '-vf', 'scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  return [raw[0], raw[1], raw[2]];
}

/** Loudness (mean dB) of one band of the sound between two times. */
function bandDb(file: string, from: number, to: number, hz: number): number {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-ss', String(from), '-t', String(to - from), '-i', file, '-af', `bandpass=f=${hz}:width_type=h:w=60,volumedetect`, '-f', 'null', '-'], { encoding: 'utf8' });
  return Number(/mean_volume:\s+(-?[\d.]+) dB/.exec(r.stderr)?.[1] ?? -120);
}

function probe(file: string): { duration: number; width: number; height: number; audio: boolean } {
  const out = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,width,height', '-of', 'json', file], { encoding: 'utf8' })) as { format: { duration: string }; streams: Array<{ codec_type: string; width?: number; height?: number }> };
  const v = out.streams.find((s) => s.codec_type === 'video');
  return { duration: Number(out.format.duration), width: v?.width ?? 0, height: v?.height ?? 0, audio: out.streams.some((s) => s.codec_type === 'audio') };
}

type Probe = { t: number; waiting: boolean; errors: number[] };
const watch = (page: Page, ms: number): Promise<Probe[]> => page.evaluate(async (span) => {
  const p = (window as unknown as { __cuePlayer: { time: number; getState(): { waiting: boolean }; probe(): Array<{ error: number }> } }).__cuePlayer;
  const out: Array<{ t: number; waiting: boolean; errors: number[] }> = [];
  const t0 = performance.now();
  while (performance.now() - t0 < span) { out.push({ t: p.time, waiting: p.getState().waiting, errors: p.probe().map((x) => x.error * 1000) }); await new Promise((r) => requestAnimationFrame(r)); }
  return out;
}, ms);

const shape = async (page: Page, editId: string) => {
  const doc = (await api(page, 'GET', `/api/edits/${editId}`)).body!.edit!.doc as unknown as { clips: Array<{ start: number; end: number }>; sources?: Array<{ id: string; at: number; dur: number }> };
  return { doc, lengths: doc.clips.map((c) => Math.round((c.end - c.start) * 10) / 10), added: doc.clips.map((c) => c.start >= 100000) };
};

test('sources: add a file from the bin at the playhead and at the end, replace a clip, play across, reload, export', async ({ page }) => {
  test.setTimeout(1_200_000);
  WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-e2e-sources-'));
  await signIn(page);
  const made = await api(page, 'POST', '/api/projects', { name: SHOW });
  const showId = (made.body as unknown as { show?: { id: string } }).show?.id ?? '';
  expect(showId).toBeTruthy();
  let editId = '';
  try {
    const fileA = makeFile('A red.mp4', 'red', 440, 8);
    const fileB = makeFile('B blue.mp4', 'blue', 880, 6);
    await upload(page, fileA, showId);
    await expect.poll(async () => (await recordingsOf(page, showId))[0]?.prep?.editable ?? false, { timeout: 180_000 }).toBe(true);
    const takeA = (await recordingsOf(page, showId))[0];
    const edit = await api(page, 'POST', '/api/edits', { recordingId: takeA.id, name: 'E2E sources' });
    expect(edit.status).toBe(201);
    editId = edit.body!.edit!.id;

    await page.goto(`/dashboard/edit/${editId}`);
    await editorUp(page);
    await page.getByRole('tab', { name: 'Media' }).click();
    const panel = page.getByTestId('media-panel');
    await expect(panel.getByTestId('bin-item')).toHaveCount(1);
    await expect(panel).toContainText('This edit’s take');

    // B from the bin's own Add files: its row says it is being prepared, then it can be added.
    await panel.getByTestId('bin-file-input').setInputFiles(fileB);
    const rowB = panel.getByTestId('bin-item').filter({ hasText: 'B blue.mp4' });
    await expect(rowB).toBeVisible({ timeout: 60_000 });
    await page.screenshot({ path: test.info().outputPath('bin-preparing.png') });
    await expect(rowB).toHaveAttribute('data-state', 'editable', { timeout: 180_000 });

    // At the playhead (3 s): A is split there, B goes in, the rest moves on.
    await seek(page, 3);
    await rowB.getByRole('button', { name: /at the playhead/ }).click();
    await expect(page.getByTestId('edit-clip')).toHaveCount(3);
    await saved(page);
    let s = await shape(page, editId);
    expect(s.lengths).toEqual([3, 6, 5]);
    expect(s.added).toEqual([false, true, false]);
    expect(s.doc.sources?.[0].dur).toBeCloseTo(6, 1);
    await expect(rowB).toContainText('In this edit');
    // The preview shows B's picture while B plays.
    await seek(page, 5);
    await expect.poll(() => page.locator('[data-seat]').first().getAttribute('data-seat')).toContain('~');
    await page.screenshot({ path: test.info().outputPath('inserted.png') });

    // Undo and redo.
    await undo(page);
    await expect(page.getByTestId('edit-clip')).toHaveCount(1);
    await redo(page);
    await expect(page.getByTestId('edit-clip')).toHaveCount(3);
    await undo(page);
    await expect(page.getByTestId('edit-clip')).toHaveCount(1);

    // Replace: split A at 4 s, select the second half, replace it with B (cut to the clip's 4 s).
    await seek(page, 4);
    await page.getByTestId('edit-clip').first().focus();
    await page.keyboard.press('s');
    await expect(page.getByTestId('edit-clip')).toHaveCount(2);
    await page.getByTestId('edit-clip').nth(1).focus();
    await page.keyboard.press('Enter');
    await rowB.getByRole('button', { name: /Replace the selected clip/ }).click();
    await saved(page);
    s = await shape(page, editId);
    expect(s.lengths).toEqual([4, 4]);
    expect(s.added).toEqual([false, true]);

    // Drag B from the bin onto the end of the timeline: what is left of it (2 s) is added there.
    const track = page.getByTestId('edit-track');
    const box = (await track.boundingBox())!;
    const clips = await page.getByTestId('edit-clip').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().right));
    await rowB.dragTo(track, { targetPosition: { x: Math.min(box.width - 4, Math.max(...clips) - box.x + 10), y: 60 } });
    await expect(page.getByTestId('edit-clip')).toHaveCount(3);
    await saved(page);
    s = await shape(page, editId);
    expect(s.lengths).toEqual([4, 4, 2]);
    expect(s.added).toEqual([false, true, true]);

    // Play across the change from A to B at 4 s.
    await seek(page, 2.5);
    await page.waitForTimeout(800);
    await page.keyboard.press('Space');
    const samples = await watch(page, 3500);
    await page.keyboard.press('Space');
    const last = samples[samples.length - 1].t;
    process.stdout.write(`\n[play] reached ${last.toFixed(2)} s; held ${samples.filter((x) => x.waiting).length}/${samples.length} frames\n`);
    expect(last).toBeGreaterThan(4.8);
    expect(samples.filter((x) => x.waiting).length).toBeLessThan(samples.length * 0.25);
    const afterB = samples.filter((x) => !x.waiting && x.t > 4.4);
    const worst = Math.max(...afterB.flatMap((x) => x.errors.map(Math.abs)));
    // probe: B's camera and voice (same person, one file each); picture and sound within a frame or two of each other.
    const pair = Math.max(...afterB.filter((x) => x.errors.length >= 2).map((x) => Math.abs(x.errors[0] - x.errors[1])));
    process.stdout.write(`[play] after the change: worst slip ${worst.toFixed(0)} ms, picture vs sound ${pair.toFixed(0)} ms\n`);
    expect(worst).toBeLessThan(250);
    expect(pair).toBeLessThan(80);

    // Reload: the edit and its sources come back as they were.
    await page.reload();
    await editorUp(page);
    await expect(page.getByTestId('edit-clip')).toHaveCount(3);
    await seek(page, 5);
    await expect.poll(() => page.locator('[data-seat]').first().getAttribute('data-seat')).toContain('~');
    await seek(page, 1);
    await expect.poll(() => page.locator('[data-seat]').first().getAttribute('data-seat')).not.toContain('~');

    // Export 720p and look at the file.
    await page.getByTestId('export-open').click();
    const sheet = page.getByRole('dialog', { name: 'Export' });
    await sheet.getByRole('radiogroup', { name: 'Resolution' }).getByRole('radio', { name: '720p', exact: true }).click();
    await sheet.getByTestId('export-start').click();
    const row = sheet.getByTestId('export-row').first();
    await expect(row).toHaveAttribute('data-status', 'ready', { timeout: RENDER_MS });
    const [got] = await Promise.all([page.waitForEvent('download', { timeout: 120_000 }), row.getByTestId('export-download').click()]);
    const out = path.join(WORK, 'sources.mp4');
    await got.saveAs(out);
    const p = probe(out);
    const colours = [1, 3.5, 5, 7, 9.5].map((t) => colourAt(out, t));
    const a440 = bandDb(out, 0.5, 3.5, 440); const a880 = bandDb(out, 0.5, 3.5, 880);
    const b440 = bandDb(out, 4.5, 9.5, 440); const b880 = bandDb(out, 4.5, 9.5, 880);
    process.stdout.write(`[export] ${p.duration.toFixed(3)} s ${p.width}x${p.height}; colours ${JSON.stringify(colours)}; A part 440/880 Hz ${a440}/${a880} dB; B part ${b440}/${b880} dB\n`);
    expect(Math.abs(p.duration - 10 - endCardSec())).toBeLessThan(0.1);
    expect([p.width, p.height]).toEqual([1280, 720]);
    const red = (c: number[]) => c[0] > 180 && c[2] < 80;
    const blue = (c: number[]) => c[2] > 180 && c[0] < 80;
    expect(red(colours[0]) && red(colours[1])).toBe(true);
    expect(blue(colours[2]) && blue(colours[3]) && blue(colours[4])).toBe(true);
    expect(a440 - a880).toBeGreaterThan(15);
    expect(b880 - b440).toBeGreaterThan(15);
    fs.rmSync(out, { force: true });

    // Separate tracks: the person in A and the person in B are two files, each as long as the edit, lined up.
    await sheet.getByRole('radiogroup', { name: 'What to make' }).getByRole('radio', { name: /Separate tracks/ }).click();
    await sheet.getByTestId('export-start').click();
    const tracks = sheet.getByTestId('export-row').first();
    await expect(tracks).toHaveAttribute('data-kind', 'tracks');
    await expect(tracks).toHaveAttribute('data-status', 'ready', { timeout: RENDER_MS });
    await expect(tracks.getByTestId('export-file')).toHaveCount(2);
    for (let i = 0; i < 2; i++) {
      const [file] = await Promise.all([page.waitForEvent('download', { timeout: 120_000 }), tracks.getByTestId('export-file').nth(i).getByRole('button', { name: /^Download/ }).click()]);
      const at = path.join(WORK, `track-${i}.mp4`);
      await file.saveAs(at);
      const tp = probe(at);
      const mid = colourAt(at, 6);
      const early = colourAt(at, 1);
      process.stdout.write(`[tracks] ${file.suggestedFilename()}: ${tp.duration.toFixed(3)} s, at 1 s ${JSON.stringify(early)}, at 6 s ${JSON.stringify(mid)}\n`);
      expect(Math.abs(tp.duration - 10)).toBeLessThan(0.1);
      const isB = /B blue/.test(file.suggestedFilename());
      // A's file is black where B plays and B's is black where A plays.
      expect(isB ? blue(mid) && early[0] + early[1] + early[2] < 60 : red(early) && mid[0] + mid[1] + mid[2] < 60).toBe(true);
    }
  } finally {
    if (editId) {
      const list = (await api(page, 'GET', `/api/edits/${editId}/exports`)).body as unknown as { exports?: Array<{ id: string }> } | null;
      for (const e of list?.exports ?? []) await api(page, 'DELETE', `/api/exports/${e.id}`);
      await api(page, 'DELETE', `/api/edits/${editId}`);
    }
    fs.rmSync(WORK, { recursive: true, force: true });
    expect((await api(page, 'DELETE', `/api/projects/${showId}`)).status).toBe(200);
  }
});
