import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect } from './support/test';
import type { Locator, Page } from '@playwright/test';
import { signIn } from './support/helpers';
import { API, api, editorUp } from './support/editor';

/**
 * A show's intro and outro (tracker pod-intro-outro; backend utils/bookendRules.ts,
 * services/export/bookends.ts, frontend components/tape/library/ShowBookends.tsx):
 * - set in the Library under the show by uploading an intro and an outro; the card names them;
 *   the preview on the show's take plays;
 * - the export sheet says what will be added, and the exported MP3 is intro + episode + outro
 *   minus the two crossfades long, at -16 LUFS by ffmpeg's own meter;
 * - a podcast episode made from the take gets them too: same length rule, -16 LUFS;
 * One show "E2E bookends ..." and one podcast are made and deleted at the end.
 */

const STAMP = Date.now();
const SHOW = `E2E bookends ${STAMP}`;
const RENDER_MS = 480_000;
const TAKE_SEC = 30;
const INTRO_SEC = 8;
const OUTRO_SEC = 6;
const CROSSFADE = 2;
const WITH_BOTH = INTRO_SEC + TAKE_SEC + OUTRO_SEC - 2 * CROSSFADE;
let WORK = '';

const ff = (args: string[]) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args]);
function lufsOf(file: string): number {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-af', 'ebur128', '-f', 'null', '-'], { encoding: 'utf8' });
  return Number(/I:\s+(-?[\d.]+) LUFS/.exec(r.stderr.slice(r.stderr.lastIndexOf('Summary:')))?.[1]);
}
const durationOf = (file: string) => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' }).trim());

function makeFiles(): { take: string; intro: string; outro: string } {
  const take = path.join(WORK, 'Episode take.wav');
  // Speech-like bursts, quieter than a podcast, so levelling has work to do.
  ff(['-f', 'lavfi', '-i', `aevalsrc='0.08*sin(2*PI*220*t)*lt(mod(t,0.6),0.4)':s=48000:d=${TAKE_SEC}`, '-ac', '1', take]);
  const intro = path.join(WORK, 'Show intro.wav');
  ff(['-f', 'lavfi', '-i', `aevalsrc='0.25*sin(2*PI*330*t)+0.25*sin(2*PI*495*t)':s=48000:d=${INTRO_SEC}`, '-ac', '2', intro]);
  const outro = path.join(WORK, 'Show outro.wav');
  ff(['-f', 'lavfi', '-i', `aevalsrc='0.25*sin(2*PI*262*t)+0.25*sin(2*PI*392*t)':s=48000:d=${OUTRO_SEC}`, '-ac', '2', outro]);
  return { take, intro, outro };
}

async function upload(page: Page, file: string, showId: string): Promise<void> {
  const b64 = fs.readFileSync(file).toString('base64');
  const status = await page.evaluate(async ([data, name, show, base]) => {
    const form = new FormData();
    form.append('file', new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], { type: 'audio/wav' }), name);
    form.append('projectId', show);
    form.append('name', name);
    return (await fetch(`${base}/api/upload`, { method: 'POST', credentials: 'include', body: form })).status;
  }, [b64, path.basename(file), showId, API] as const);
  expect(status).toBeLessThan(300);
}

async function takeOf(page: Page, showId: string): Promise<string> {
  let id = '';
  await expect.poll(async () => {
    const items = ((await api(page, 'GET', '/api/library')).body as unknown as { items?: Array<{ showId: string; takes: Array<{ id: string; prep?: { editable: boolean } }> }> }).items ?? [];
    const t = items.filter((i) => i.showId === showId).flatMap((i) => i.takes).find((x) => x.prep?.editable);
    id = t?.id ?? '';
    return id;
  }, { timeout: 240_000 }).not.toBe('');
  return id;
}

const sheet = (page: Page) => page.getByRole('dialog', { name: 'Export' });
async function download(page: Page, button: Locator, to: string): Promise<string> {
  const [got] = await Promise.all([page.waitForEvent('download', { timeout: 120_000 }), button.click()]);
  await got.saveAs(to);
  return to;
}

async function setBookendsInLibrary(page: Page, showId: string, files: { intro: string; outro: string }): Promise<void> {
  await page.goto(`/dashboard/library?show=${showId}`);
  const card = page.getByTestId('show-bookends');
  await expect(card).toContainText('None yet', { timeout: 60_000 });
  await card.getByRole('button', { name: /Intro and outro/ }).click();
  await card.locator('input[type=file]').nth(0).setInputFiles(files.intro);
  await expect(card.getByTestId('bookend-intro').locator('option:checked')).toHaveText('Show intro', { timeout: 60_000 });
  await card.locator('input[type=file]').nth(1).setInputFiles(files.outro);
  await expect(card.getByTestId('bookend-outro').locator('option:checked')).toHaveText('Show outro', { timeout: 60_000 });
  await expect(card).toContainText('Intro: Show intro · Outro: Show outro');
  // Preview: the intro into the first 15 s and the last 15 s into the outro, made on the server.
  await card.getByTestId('bookend-preview').click();
  await expect(card.getByTestId('bookend-preview-audio')).toBeVisible({ timeout: 60_000 });
  await page.screenshot({ path: test.info().outputPath('library-bookends.png') });
}

test('a show\'s intro and outro go on its exported episode and podcast episode at -16 LUFS', async ({ page }) => {
  test.setTimeout(1_200_000);
  WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-e2e-bookends-'));
  await signIn(page);
  const made = await api(page, 'POST', '/api/projects', { name: SHOW });
  const showId = (made.body as unknown as { show?: { id: string } }).show?.id ?? '';
  expect(showId).toBeTruthy();
  let podcastId = '';
  try {
    const files = makeFiles();
    await upload(page, files.take, showId);
    const takeId = await takeOf(page, showId);
    await setBookendsInLibrary(page, showId, files);

    // Export from the editor: the sheet says what is added; the MP3 is intro + take + outro - 2 crossfades, at -16 LUFS.
    const edit = (await api(page, 'POST', '/api/edits', { recordingId: takeId, name: 'E2E bookends edit' })).body!.edit!;
    await page.goto(`/dashboard/edit/${edit.id}`);
    await editorUp(page);
    await page.getByTestId('export-open').click();
    await expect(sheet(page)).toBeVisible();
    await expect(sheet(page).getByTestId('bookend-line')).toContainText('Intro: Show intro', { timeout: 30_000 });
    await expect(sheet(page).getByTestId('bookend-line')).toContainText('Outro: Show outro');
    await sheet(page).getByRole('radiogroup', { name: 'File type' }).getByRole('radio', { name: 'MP3', exact: true }).click();
    await sheet(page).getByTestId('export-start').click();
    const row = sheet(page).getByTestId('export-row').first();
    await expect(row).toHaveAttribute('data-status', 'ready', { timeout: RENDER_MS });
    const mp3 = await download(page, row.getByTestId('export-download'), test.info().outputPath('episode.mp3'));
    const len = durationOf(mp3);
    const lufs = lufsOf(mp3);
    process.stdout.write(`\n[export] ${len.toFixed(3)} s (want ${WITH_BOTH}), ${lufs} LUFS\n`);
    expect(Math.abs(len - WITH_BOTH)).toBeLessThan(0.15);
    expect(Math.abs(lufs - -16)).toBeLessThan(1);
    const rows = (await api(page, 'GET', `/api/edits/${edit.id}/exports`)).body as unknown as { exports: Array<{ bookends?: { intro?: string; outro?: string; at?: number } }> };
    expect(rows.exports[0].bookends).toMatchObject({ intro: 'Show intro', outro: 'Show outro', at: INTRO_SEC - CROSSFADE });

    // A podcast episode from the take: the show's intro and outro by default, levelled to -16 LUFS.
    const pod = await api(page, 'POST', '/api/podcasts', { title: `E2E bookends ${STAMP}` });
    podcastId = (pod.body as unknown as { podcast?: { id: string } }).podcast?.id ?? '';
    expect(podcastId).toBeTruthy();
    const ep = await api(page, 'POST', `/api/podcasts/${podcastId}/episodes`, { title: 'Bookended', source: { kind: 'take', id: takeId }, publish: 'now' });
    expect(ep.status).toBe(201);
    const epId = (ep.body as unknown as { episode: { id: string } }).episode.id;
    let episode: { media: { state: string; durationSec?: number }; bookends?: { intro?: string }; enclosureUrl?: string } | null = null;
    await expect.poll(async () => {
      const list = (await api(page, 'GET', `/api/podcasts/${podcastId}`)).body as unknown as { episodes: Array<{ id: string } & NonNullable<typeof episode>> };
      episode = list.episodes.find((e) => e.id === epId) ?? null;
      return episode?.media.state;
    }, { timeout: RENDER_MS }).toBe('ready');
    const e = episode as unknown as NonNullable<typeof episode>;
    expect(e.bookends?.intro).toBe('Show intro');
    expect(Math.abs((e.media.durationSec ?? 0) - WITH_BOTH)).toBeLessThan(0.15);
    if (e.enclosureUrl) {
      const res = await page.request.get(e.enclosureUrl, { maxRedirects: 5 });
      const file = test.info().outputPath('podcast-episode.mp3');
      fs.writeFileSync(file, await res.body());
      const epLufs = lufsOf(file);
      process.stdout.write(`[episode] ${durationOf(file).toFixed(3)} s, ${epLufs} LUFS\n`);
      expect(Math.abs(epLufs - -16)).toBeLessThan(1);
    }
  } finally {
    if (podcastId) await api(page, 'DELETE', `/api/podcasts/${podcastId}`);
    await api(page, 'DELETE', `/api/projects/${showId}`);
    fs.rmSync(WORK, { recursive: true, force: true });
  }
});
