import { execFileSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { test, expect } from './support/test';
import type { Page, Route } from '@playwright/test';
import { signIn } from './support/helpers';
import { api } from './support/editor';

/**
 * Resumable uploads and the upload tray (lib/upload/uploadQueue,
 * components/tape/uploadTray/UploadTray, backend GET /api/uploads/multipart):
 * - a ~30 MB video goes up in 5 MB parts; after two parts the network to the
 *   bucket drops (page.route aborts every further part PUT), the file shows
 *   reconnecting / stopped, the server holds two parts;
 * - the tab is reloaded: the tray lists "1 upload paused"; the same file is
 *   chosen again and only the missing parts are sent;
 * - it finishes as one take in the show, and nothing is left paused;
 * - Discard on a paused upload aborts it on the server.
 * Everything goes into a new show that is deleted at the end.
 */

const SHOW = `E2E resume ${Date.now()}`;
const PART = 5 * 1024 * 1024;
const PART_PUT = /[?&]partNumber=\d+.*uploadId=|[?&]uploadId=.*partNumber=\d+/i;

interface Paused { uploadId: string; fileName: string; parts: Array<{ partNumber: number }>; totalParts: number }
interface Item { showId: string; showName: string; takes: Array<{ id: string }> }

function makeVideo(name: string): string {
  const out = test.info().outputPath(name);
  // Noise at a high bitrate so the file is about 30 MB: six parts.
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'nullsrc=s=1280x720:r=30,geq=random(1)*255:128:128', '-f', 'lavfi', '-i', 'sine=f=440:r=48000',
    '-t', '10', '-c:v', 'libx264', '-preset', 'ultrafast', '-b:v', '24M', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', out]);
  return out;
}

const pausedList = async (page: Page): Promise<Paused[]> => (((await api(page, 'GET', '/api/uploads/multipart')).body as unknown as { uploads?: Paused[] })?.uploads ?? []);
const ofShow = async (page: Page): Promise<Item[]> => (((await api(page, 'GET', '/api/library')).body as unknown as { items?: Item[] })?.items ?? []).filter((i) => i.showName === SHOW);

/** Lets `allowed` part PUTs through, then drops every further one as a lost network. */
async function dropPartsAfter(page: Page, allowed: number): Promise<() => Promise<void>> {
  let passed = 0;
  const handler = async (route: Route) => {
    if (route.request().method() !== 'PUT') return route.continue();
    if (passed < allowed) { passed++; return route.continue(); }
    return route.abort('internetdisconnected');
  };
  await page.route(PART_PUT, handler);
  return () => page.unroute(PART_PUT, handler);
}

async function startUpload(page: Page, file: string): Promise<void> {
  await page.goto('/dashboard/library');
  await page.getByRole('button', { name: 'Add recordings' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add recordings' });
  await dialog.getByLabel('Show').selectOption({ label: 'New show…' });
  await dialog.getByLabel('Name of the new show').fill(SHOW);
  await dialog.locator('input[type=file]').setInputFiles(file);
  await dialog.getByRole('button', { name: /Add 1 file/ }).click();
}

async function cleanup(page: Page): Promise<void> {
  for (const p of await pausedList(page)) if (p.fileName.startsWith('resume-')) await api(page, 'DELETE', `/api/uploads/multipart/${p.uploadId}`);
  const showId = (await ofShow(page))[0]?.showId;
  if (showId) expect((await api(page, 'DELETE', `/api/projects/${showId}`)).status).toBe(200);
}

test('upload: a dropped network, a reload, the same file again: it carries on and arrives as one take', async ({ page }) => {
  test.setTimeout(600_000);
  await signIn(page);
  const file = makeVideo('resume-take.mp4');
  const size = statSync(file).size;
  const totalParts = Math.ceil(size / PART);
  expect(totalParts).toBeGreaterThanOrEqual(4);
  // The tab warns before leaving mid-upload; the test leaves anyway.
  page.on('dialog', (d) => void d.accept());
  try {
    const restore = await dropPartsAfter(page, 2);
    await startUpload(page, file);
    // While a dialog is open the tray is only a pill (UploadTray, 8c09a0d65); closing it shows the rows.
    await page.getByRole('dialog', { name: 'Add recordings' }).getByRole('button', { name: 'Close' }).click();
    const tray = page.getByTestId('upload-tray');
    await expect(tray).toBeVisible();
    await expect(tray.getByText(/Reconnecting|Upload stopped/).first()).toBeVisible({ timeout: 120_000 });
    await expect.poll(async () => (await pausedList(page)).find((p) => p.fileName === 'resume-take.mp4')?.parts.length ?? 0, { timeout: 60_000 }).toBe(2);
    await page.screenshot({ path: test.info().outputPath('dropped.png') });

    await restore();
    await page.reload();
    const paused = page.getByTestId('paused-uploads');
    await expect(paused.getByText('1 upload paused')).toBeVisible({ timeout: 30_000 });
    const sent: string[] = [];
    page.on('request', (r) => { if (r.method() === 'PUT' && PART_PUT.test(r.url())) sent.push(r.url()); });
    await paused.getByTestId('resume-file-input').setInputFiles(file);
    await expect(page.getByTestId('upload-row').filter({ hasText: 'resume-take.mp4' })).toHaveAttribute('data-state', 'done', { timeout: 300_000 });
    await page.screenshot({ path: test.info().outputPath('resumed.png') });

    // Only the missing parts went up the second time.
    expect(sent.length).toBe(totalParts - 2);
    expect((await pausedList(page)).filter((p) => p.fileName === 'resume-take.mp4')).toHaveLength(0);
    await expect.poll(async () => (await ofShow(page)).flatMap((i) => i.takes).length, { timeout: 60_000 }).toBe(1);
  } finally {
    await cleanup(page);
  }
});

test('upload: a paused upload can be discarded, and the server forgets it', async ({ page }) => {
  test.setTimeout(300_000);
  await signIn(page);
  const file = makeVideo('resume-discard.mp4');
  page.on('dialog', (d) => void d.accept());
  try {
    const restore = await dropPartsAfter(page, 1);
    await startUpload(page, file);
    await expect.poll(async () => (await pausedList(page)).find((p) => p.fileName === 'resume-discard.mp4')?.parts.length ?? 0, { timeout: 120_000 }).toBe(1);
    await restore();
    await page.reload();
    const paused = page.getByTestId('paused-uploads');
    await paused.getByRole('button', { name: /upload paused/ }).click();
    await paused.getByRole('button', { name: 'Discard resume-discard.mp4' }).click();
    await expect(paused).toBeHidden();
    expect((await pausedList(page)).filter((p) => p.fileName === 'resume-discard.mp4')).toHaveLength(0);
  } finally {
    await cleanup(page);
  }
});
