import http from 'node:http';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { test, expect, devices, type Page } from './support/test';
import { E2E, SIGNED_OUT, mongo, signIn } from './support/helpers';

/**
 * Add recordings > From your phone and From a link (tracker upload-url-phone-ftp).
 *
 * 1. The desktop makes a QR code for a show; a phone-sized Chrome context
 *    (Pixel 7, touch, no sign-in) opens the link it encodes, picks a file, and
 *    the file uploads through the resumable route; the desktop dialog lists it
 *    as it arrives and it lands in the show with its tags (From your phone).
 *    Turning the link off closes the phone page.
 * 2. A file served by a local HTTP server is imported from its link; a YouTube
 *    page link is refused in one line.
 *
 * NEEDS (test only): the backend started with URL_IMPORT_ALLOW_PRIVATE=1.
 * The import's SSRF guard refuses loopback and odd ports, and the test server
 * is http://127.0.0.1:<random port>; that variable lifts the address and port
 * rules and is ignored when NODE_ENV=production. Set it for the test runner
 * too, so this file knows to expect the import; without it the test checks
 * that the guard refuses the local server instead.
 */

const SHOW = 'E2E phone and link show';
const FIXTURE = path.join(__dirname, 'fixtures/short-clip.mp4');
const user = () => `db.users.findOne({email:"${E2E.email}"})._id`;
const showId = () => mongo(`const p=db.projects.findOne({userId:${user()},name:"${SHOW}"}); print(p?p._id.toString():"")`);

async function api(page: Page, method: string, url: string, body?: unknown) {
  return page.evaluate(async ({ method, url, body }) => {
    const r = await fetch(`${location.protocol}//${location.hostname}:8000${url}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` }, body: body ? JSON.stringify(body) : undefined });
    return r.json();
  }, { method, url, body });
}

async function dropShow(page: Page) {
  for (let id = showId(), guard = 0; id && guard < 5; id = showId(), guard++) await api(page, 'DELETE', `/api/projects/${id}`);
}

async function openDialog(page: Page, mode: 'From your phone' | 'Cloud or link') {
  await page.goto('/dashboard/library');
  await page.getByRole('button', { name: 'Add recordings' }).click();
  const sheet = page.getByRole('dialog', { name: 'Add recordings' });
  await sheet.getByRole('combobox').first().selectOption({ label: SHOW });
  await sheet.getByRole('radio', { name: mode }).click();
  return sheet;
}

test.beforeEach(async ({ page }) => {
  await signIn(page);
  await page.goto('/dashboard/library');
  await dropShow(page);
  await api(page, 'POST', '/api/projects', { name: SHOW });
});
test.afterEach(async ({ page }) => { await dropShow(page); });

test('a phone scans the code, uploads a file, and it shows on the desktop', async ({ page, browser, baseURL }) => {
  const sheet = await openDialog(page, 'From your phone');
  const qr = sheet.getByTestId('phone-qr');
  await expect(qr).toBeVisible({ timeout: 30_000 });
  const link = new URL((await qr.getAttribute('data-qr-text')) as string);
  expect(link.pathname).toMatch(/^\/u\/[A-Za-z0-9_-]{22}$/);
  await expect(sheet.getByTestId('phone-link')).toContainText(link.pathname);

  const { defaultBrowserType: _ignored, ...pixel } = devices['Pixel 7'];
  const phoneCtx = await browser.newContext({ ...pixel, ignoreHTTPSErrors: true, storageState: SIGNED_OUT });
  const phone = await phoneCtx.newPage();
  try {
    await phone.goto(new URL(link.pathname, baseURL).toString());
    await expect(phone.getByRole('heading', { name: `Add to ${SHOW}` })).toBeVisible({ timeout: 30_000 });
    const overflow = await phone.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    await phone.getByLabel('Choose videos or audio').setInputFiles({ name: 'from-phone.mp4', mimeType: 'video/mp4', buffer: readFileSync(FIXTURE) });
    await expect(phone.getByTestId('upload-row').filter({ hasText: 'from-phone.mp4' })).toHaveAttribute('data-state', 'done', { timeout: 120_000 });

    const row = sheet.getByTestId('phone-files').locator('li').filter({ hasText: 'from-phone.mp4' });
    await expect(row).toHaveAttribute('data-state', 'done', { timeout: 30_000 });
    await expect.poll(() => mongo(`const r=db.recordings.findOne({projectId:ObjectId("${showId()}"),name:"from-phone.mp4"}); print(r&&r.importTags?r.importTags.origin+"/"+r.importTags.type:"")`), { timeout: 30_000 }).toBe('phone/video');

    await sheet.getByRole('button', { name: 'Turn off link' }).click();
    await expect(sheet.getByText('Link turned off')).toBeVisible();
    await phone.reload();
    await expect(phone.getByTestId('phone-link-closed')).toBeVisible({ timeout: 30_000 });
  } finally {
    await phoneCtx.close();
  }
});

test('a direct file link is imported; a YouTube page link is refused', async ({ page }) => {
  const clip = readFileSync(FIXTURE);
  const server = http.createServer((req, res) => {
    if (req.url === '/media/linked-clip.mp4') { res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': clip.length }); res.end(clip); return; }
    res.writeHead(404); res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  try {
    const sheet = await openDialog(page, 'Cloud or link');
    const field = sheet.getByLabel('Link to a video or audio file');

    await field.fill('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    await sheet.getByRole('button', { name: 'Import' }).click();
    await expect(sheet.getByRole('alert')).toContainText("YouTube page links can't be imported");

    await field.fill(`http://127.0.0.1:${port}/media/linked-clip.mp4`);
    await sheet.getByRole('button', { name: 'Import' }).click();
    const row = sheet.getByTestId('link-import').filter({ hasText: 'linked-clip.mp4' });
    const allowed = process.env.URL_IMPORT_ALLOW_PRIVATE === '1' || process.env.URL_IMPORT_ALLOW_PRIVATE === 'true';
    if (!allowed) {
      // Without the test-only override the SSRF guard must refuse the local server.
      await expect(row).toHaveAttribute('data-state', 'failed', { timeout: 30_000 });
      await expect(row).toContainText(/private or local address|standard web ports/);
      test.info().annotations.push({ type: 'skip-reason', description: 'Backend not started with URL_IMPORT_ALLOW_PRIVATE=1: import not run end to end.' });
      return;
    }
    await expect(row).toHaveAttribute('data-state', 'done', { timeout: 120_000 });
    await expect.poll(() => mongo(`const r=db.recordings.findOne({projectId:ObjectId("${showId()}"),name:"linked-clip.mp4"}); print(r&&r.importTags?r.importTags.origin+"/"+r.importTags.resolution:"")`), { timeout: 30_000 }).toMatch(/^link\/\d+x\d+$/);
  } finally {
    server.close();
  }
});
