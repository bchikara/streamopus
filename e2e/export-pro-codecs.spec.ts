import { execFileSync } from 'node:child_process';
import { test, expect } from './support/test';
import type { Locator, Page } from '@playwright/test';
import { E2E, mongo, signIn } from './support/helpers';
import { api, editorUp, removeEditsNamed, selectRange, findVideoTake } from './support/editor';

/**
 * Editing codecs (rec-pro-codecs; backend services/export/codecs.ts, proCodecLimits.ts): ProRes 422 and DNxHR
 * for edits and for separate tracks, on Pro and up. Needs the API started with USAGE_ENFORCE=true and a
 * two-person video take (as editor-export-options.spec does).
 * - On Free: ProRes and DNxHR stay in the list marked "(Pro)", picking one says where they are and the export
 *   button does nothing; the API refuses them with 403.
 * - On Pro: a DNxHR export says its size and time first, and the file is DNxHR HQ in MOV with PCM sound (ffprobe).
 * - Separate tracks in ProRes: every camera file is a MOV.
 * The host's plan is put back to Free at the end; edits are named "E2E pro codecs" and deleted with their exports.
 */

const NAME = 'E2E pro codecs';
const VIDEO_TAKE = process.env.E2E_VIDEO_TAKE ?? findVideoTake();
const RENDER_MS = 480_000;

const setPlan = (plan: 'free' | 'creator' | 'pro') => mongo(`db.users.updateOne({email:"${E2E.email}"},{$set:{plan:"${plan}"}})`);
const sheet = (page: Page) => page.getByRole('dialog', { name: 'Export' });
const openSheet = async (page: Page) => { await page.getByTestId('export-open').click(); await expect(sheet(page)).toBeVisible(); };
const closeSheet = async (page: Page) => { await page.keyboard.press('Escape'); await expect(sheet(page)).toHaveCount(0); };
const pick = (page: Page, group: string, name: string | RegExp) => sheet(page).getByRole('radiogroup', { name: group }).getByRole('radio', { name, exact: typeof name === 'string' }).click();
const ready = (row: Locator) => expect(row).toHaveAttribute('data-status', 'ready', { timeout: RENDER_MS });

interface ExportRow { id: string; status: string; kind: string; files?: Array<{ name: string }> }
const exportsOf = async (page: Page, editId: string): Promise<ExportRow[]> => ((await api(page, 'GET', `/api/edits/${editId}/exports`)).body as unknown as { exports: ExportRow[] }).exports;

async function download(page: Page, button: Locator, to: string): Promise<string> {
  const [got] = await Promise.all([page.waitForEvent('download', { timeout: 120_000 }), button.click()]);
  await got.saveAs(to);
  return to;
}

function probe(file: string) {
  const out = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=format_name:stream=codec_type,codec_name,profile,pix_fmt,codec_tag_string', '-of', 'json', file], { encoding: 'utf8' })) as { format: { format_name: string }; streams: Array<{ codec_type: string; codec_name: string; profile?: string; pix_fmt?: string; codec_tag_string?: string }> };
  return { container: out.format.format_name, video: out.streams.find((s) => s.codec_type === 'video'), audio: out.streams.find((s) => s.codec_type === 'audio') };
}

test('ProRes and DNxHR: locked below Pro, a real DNxHR MOV and ProRes separate tracks on Pro', async ({ page }) => {
  test.setTimeout(1_500_000);
  await signIn(page);
  // Creator: the paid plan without the editing codecs (no free plan since 2026-12-19; 'free' alone is now a trial, which has them).
  setPlan('creator');
  const made = await api(page, 'POST', '/api/edits', { recordingId: VIDEO_TAKE, name: NAME });
  expect(made.status).toBe(201);
  const editId = made.body!.edit!.id;
  try {
    // Free: refused by the API with the plan that has them, and greyed in the sheet.
    const refused = await api(page, 'POST', `/api/edits/${editId}/exports`, { kind: 'video', codec: 'dnxhr' });
    expect(refused.status, 'USAGE_ENFORCE must be on for this spec').toBe(403);
    expect(JSON.stringify(refused.body)).toContain('Pro plan');
    await page.goto(`/dashboard/edit/${editId}`);
    await editorUp(page);
    await openSheet(page);
    await pick(page, 'Format', 'ProRes (Pro)');
    await expect(sheet(page).getByTestId('export-codec-locked')).toContainText(/Pro plan/);
    await expect(sheet(page).getByTestId('export-start')).toHaveAttribute('aria-disabled', 'true');
    await closeSheet(page);

    // Pro: DNxHR says how big and slow first, then makes a real DNxHR HQ MOV.
    setPlan('pro');
    await page.reload();
    await editorUp(page);
    await selectRange(page, 1, 4);
    await openSheet(page);
    await pick(page, 'Part', /^Selection/);
    await pick(page, 'Resolution', '720p');
    await pick(page, 'Format', 'DNxHR');
    await pick(page, 'Quality', 'Standard');
    await expect(sheet(page).getByTestId('export-size-warning')).toContainText(/Takes .* to make and about .* to download/);
    await expect(sheet(page).getByTestId('export-summary')).toContainText('MOV');
    await sheet(page).getByTestId('export-start').click();
    const row = sheet(page).getByTestId('export-row').first();
    await expect(row).toContainText('MOV · DNxHR');
    await ready(row);
    const file = await download(page, row.getByTestId('export-download'), test.info().outputPath('dnxhr.mov'));
    const f = probe(file);
    expect(f.container.split(',')).toContain('mov');
    expect(f.video?.codec_name).toBe('dnxhd');
    expect(f.video?.profile).toBe('DNXHR HQ');
    expect(f.video?.pix_fmt).toBe('yuv422p');
    expect(f.audio?.codec_name).toBe('pcm_s16le');
    await closeSheet(page);

    // Separate tracks in ProRes: each camera is a MOV.
    await openSheet(page);
    await sheet(page).locator('[data-kind="tracks"]').click();
    await pick(page, 'Format', 'ProRes');
    await expect(sheet(page).getByTestId('export-size-warning')).toContainText(/files: about/);
    await sheet(page).getByTestId('export-start').click();
    const tracks = sheet(page).getByTestId('export-row').first();
    await expect(tracks).toContainText('Separate tracks · ProRes');
    await ready(tracks);
    const done = (await exportsOf(page, editId)).find((e) => e.kind === 'tracks' && e.status === 'ready');
    const names = (done?.files ?? []).map((x) => x.name);
    expect(names.length, JSON.stringify(names)).toBeGreaterThan(1);
    expect(names.filter((n) => !/\.wav$/.test(n)).every((n) => n.endsWith('.mov')), JSON.stringify(names)).toBe(true);
    await closeSheet(page);
  } finally {
    setPlan('free');
    for (const e of await exportsOf(page, editId).catch(() => [])) await api(page, 'DELETE', `/api/exports/${e.id}`);
    await removeEditsNamed(page, VIDEO_TAKE, NAME);
  }
});
