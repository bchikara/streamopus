import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { signIn } from './support/helpers';
import { API, api, editorUp, saved, seek, undo } from './support/editor';

/**
 * The editor's smart tools (lib/edit/smartTools.ts, timeline/ShotTicks.tsx,
 * transcript/CleanupView.tsx) on two generated files of a new show:
 * - file A: red for 4 s then blue, a tone for 3 s then silence to its end;
 * - file B: green, tone 0-2 s, silence 2-6 s, tone 6-8 s; added from the Media panel.
 * Checks: the shot change in A shows as a tick once the file has been read;
 * Split at shots splits the selected clip there as one undo step; Clean up
 * lists silences of BOTH sources (B's tagged with its name); Long pauses
 * lists A's silent blue stretch; Remove all is one undo step; Shorten leaves
 * a beat. Everything is made in a new show "E2E smart ..." and deleted after.
 *
 * Written with the feature; not run yet (the browser suite runs on the main
 * checkout's live servers).
 */

const SHOW = `E2E smart ${Date.now()}`;
let WORK = '';

function makeA(): string {
  const file = path.join(WORK, 'A shots.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=c=red:s=320x240:r=30:d=4', '-f', 'lavfi', '-i', 'color=c=blue:s=320x240:r=30:d=6',
    '-f', 'lavfi', '-i', "aevalsrc='0.3*sin(2*PI*440*t)*lt(t,3)':s=48000:d=10",
    '-filter_complex', '[0:v][1:v]concat=n=2:v=1:a=0[v]', '-map', '[v]', '-map', '2:a',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-g', '15', '-c:a', 'aac', file]);
  return file;
}

function makeB(): string {
  const file = path.join(WORK, 'B pause.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=green:s=320x240:r=30:d=8',
    '-f', 'lavfi', '-i', "aevalsrc='0.3*sin(2*PI*660*t)*(lt(t,2)+gte(t,6))':s=48000:d=8",
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-g', '15', '-c:a', 'aac', '-shortest', file]);
  return file;
}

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
  }, [b64, path.basename(file), showId, API] as const);
  expect(status).toBeLessThan(300);
}

interface Rec { id: string; name: string; prep?: { editable: boolean } }
async function recordingsOf(page: Page, showId: string): Promise<Rec[]> {
  const items = ((await api(page, 'GET', '/api/library')).body as unknown as { items?: Array<{ showId: string; takes: Rec[] }> }).items ?? [];
  return items.filter((i) => i.showId === showId).flatMap((i) => i.takes);
}

const clipCount = (page: Page) => page.getByTestId('edit-clip').count();

test('smart tools: shot ticks, split at shots, clean-up across two sources, long pauses', async ({ page }) => {
  test.setTimeout(900_000);
  WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-e2e-smart-'));
  await signIn(page);
  const made = await api(page, 'POST', '/api/projects', { name: SHOW });
  const showId = (made.body as unknown as { show?: { id: string } }).show?.id ?? '';
  expect(showId).toBeTruthy();
  let editId = '';
  try {
    await upload(page, makeA(), showId);
    await expect.poll(async () => (await recordingsOf(page, showId))[0]?.prep?.editable ?? false, { timeout: 180_000 }).toBe(true);
    const takeA = (await recordingsOf(page, showId))[0];
    const edit = await api(page, 'POST', '/api/edits', { recordingId: takeA.id, name: 'E2E smart' });
    expect(edit.status).toBe(201);
    editId = edit.body!.edit!.id;
    await page.goto(`/dashboard/edit/${editId}`);
    await editorUp(page);

    // The shot change at 4 s shows as a tick once the file has been read (in the background after upload).
    const ticks = page.getByTestId('edit-shot-ticks');
    await expect.poll(async () => Number(await ticks.getAttribute('data-count')), { timeout: 240_000, intervals: [5_000] }).toBe(1);
    await page.screenshot({ path: test.info().outputPath('shot-tick.png') });

    // Split at shots on the selected clip: two clips, one undo step.
    await page.getByTestId('edit-clip').first().focus();
    await page.keyboard.press('Enter');
    await page.getByTestId('edit-split-shots').click();
    await expect(page.getByTestId('edit-clip')).toHaveCount(2);
    await saved(page);
    const split = (await api(page, 'GET', `/api/edits/${editId}`)).body!.edit!.doc.clips as Array<{ start: number; end: number }>;
    expect(split[0].end).toBeCloseTo(4, 1);
    await undo(page);
    await expect(page.getByTestId('edit-clip')).toHaveCount(1);

    // B from the Media panel, at the end.
    await page.getByRole('tab', { name: 'Media' }).click();
    const panel = page.getByTestId('media-panel');
    await panel.getByTestId('bin-file-input').setInputFiles(makeB());
    const rowB = panel.getByTestId('bin-item').filter({ hasText: 'B pause.mp4' });
    await expect(rowB).toHaveAttribute('data-state', 'editable', { timeout: 180_000 });
    await seek(page, 10);
    await rowB.getByRole('button', { name: /at the playhead/ }).click();
    await expect(page.getByTestId('edit-clip')).toHaveCount(2);
    await saved(page);

    // Clean up: silences of both sources in one list, B's tagged with its name.
    await page.getByRole('tab', { name: 'Transcript' }).click();
    await page.getByRole('button', { name: 'Clean up' }).click();
    const silences = page.getByTestId('cleanup-silences');
    await expect.poll(async () => Number(await silences.getByTestId('cleanup-count').innerText()), { timeout: 120_000 }).toBeGreaterThanOrEqual(2);
    await silences.getByRole('button', { name: 'Review' }).click();
    await expect(silences.getByTestId('cleanup-item').filter({ hasText: 'B pause' })).toHaveCount(1);
    await page.screenshot({ path: test.info().outputPath('cleanup-two-sources.png') });

    // Long pauses: A's silent, still blue stretch (about 4-10 s); B's silence is over a still too.
    const pauses = page.getByTestId('cleanup-long-pauses');
    await expect.poll(async () => Number(await pauses.getByTestId('cleanup-count').innerText()), { timeout: 240_000, intervals: [5_000] }).toBeGreaterThanOrEqual(1);
    await page.screenshot({ path: test.info().outputPath('long-pauses.png') });

    // Remove all silences: one undo step brings every clip back.
    const before = await clipCount(page);
    const totalBefore = await page.getByTestId('edit-total').innerText();
    await silences.getByRole('button', { name: /^Remove all/ }).click();
    await expect(silences.getByTestId('cleanup-totals')).toContainText('removed');
    await expect(page.getByTestId('edit-total')).not.toHaveText(totalBefore);
    await undo(page);
    await expect(page.getByTestId('edit-total')).toHaveText(totalBefore);
    expect(await clipCount(page)).toBe(before);

    // Shorten leaves a beat of a long pause.
    await pauses.getByRole('button', { name: /Shorten to 1 s/ }).click();
    await pauses.getByRole('button', { name: /^Remove all/ }).click();
    await saved(page);
    await expect(pauses.getByTestId('cleanup-totals')).toContainText('removed');
  } finally {
    if (editId) await api(page, 'DELETE', `/api/edits/${editId}`);
    if (showId) await api(page, 'DELETE', `/api/projects/${showId}`);
    fs.rmSync(WORK, { recursive: true, force: true });
  }
});
