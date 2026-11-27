import http from 'node:http';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { test, expect, type Page } from './support/test';
import { E2E, mongo, signIn } from './support/helpers';

/**
 * Add recordings > Cloud or link: Google Drive and Dropbox (tracker upload-cloud-import).
 * No test here reaches Google or Dropbox.
 *
 * 1. Not set up: the config answer is replaced with "no keys", and both
 *    buttons say Not set up, disabled, with one calm line (no red).
 * 2. Dropbox: the Chooser is stubbed in the page (window.Dropbox.choose hands
 *    back a link to a local HTTP server), the server imports it through the
 *    same download as a pasted link, and the row ends Added with the
 *    recording tagged origin "dropbox".
 * 3. Cancel: a file the local server sends very slowly is cancelled from its row.
 *
 * NEEDS (test only), for 2 and 3: the backend started with
 * DROPBOX_APP_KEY=<any value> and URL_IMPORT_ALLOW_PRIVATE=1. The Dropbox
 * import only accepts Dropbox hosts over https; that variable (ignored when
 * NODE_ENV=production) lets a 127.0.0.1 test server stand in for Dropbox and
 * lifts the address and port rules. Set both for the test runner too, so this
 * file knows what to expect; without them 2 and 3 check the plain refusal and
 * stop there.
 */

const SHOW = 'E2E cloud import show';
const FIXTURE = path.join(__dirname, 'fixtures/short-clip.mp4');
const user = () => `db.users.findOne({email:"${E2E.email}"})._id`;
const showId = () => mongo(`const p=db.projects.findOne({userId:${user()},name:"${SHOW}"}); print(p?p._id.toString():"")`);
const on = (v: string | undefined) => v === '1' || v === 'true';
const ready = Boolean(process.env.DROPBOX_APP_KEY) && on(process.env.URL_IMPORT_ALLOW_PRIVATE);

async function api(page: Page, method: string, url: string, body?: unknown) {
  return page.evaluate(async ({ method, url, body }) => {
    const r = await fetch(`${location.protocol}//${location.hostname}:8000${url}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` }, body: body ? JSON.stringify(body) : undefined });
    return r.json();
  }, { method, url, body });
}

async function dropShow(page: Page) {
  for (let id = showId(), guard = 0; id && guard < 5; id = showId(), guard++) await api(page, 'DELETE', `/api/projects/${id}`);
}

/** Replaces only the GET of the picker config; the POST that starts imports goes to the real server. */
async function fakeConfig(page: Page, config: { drive: unknown; dropbox: unknown }) {
  await page.route('**/api/imports/cloud', (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, ...config }) });
  });
}

/** The Dropbox Chooser stand-in: picks the given files at once, as the real one does on "Choose". */
async function stubChooser(page: Page, files: Array<{ name: string; link: string; bytes: number }>) {
  await page.addInitScript((picked) => {
    (window as unknown as { Dropbox: unknown }).Dropbox = { choose: (o: { success: (f: unknown[]) => void }) => o.success(picked) };
  }, files);
}

async function openDialog(page: Page) {
  await page.goto('/dashboard/library');
  await page.getByRole('button', { name: 'Add recordings' }).click();
  const sheet = page.getByRole('dialog', { name: 'Add recordings' });
  await sheet.getByRole('combobox').first().selectOption({ label: SHOW });
  await sheet.getByRole('radio', { name: 'Cloud or link' }).click();
  return sheet;
}

async function fileServer(clip: Buffer) {
  const server = http.createServer((req, res) => {
    if (req.url === '/dropbox/from-dropbox.mp4') { res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': clip.length }); res.end(clip); return; }
    if (req.url === '/dropbox/slow.mp4') {
      res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': clip.length * 100 });
      res.write(clip.subarray(0, 4096));
      const drip = setInterval(() => res.write(Buffer.alloc(1024)), 500);
      res.on('close', () => clearInterval(drip));
      return;
    }
    res.writeHead(404); res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

test.beforeEach(async ({ page }) => {
  await signIn(page);
  await page.goto('/dashboard/library');
  await dropShow(page);
  await api(page, 'POST', '/api/projects', { name: SHOW });
});
test.afterEach(async ({ page }) => { await dropShow(page); });

test('without keys, Google Drive and Dropbox say not set up', async ({ page }) => {
  await fakeConfig(page, { drive: null, dropbox: null });
  const sheet = await openDialog(page);
  for (const id of ['cloud-drive', 'cloud-dropbox']) {
    const button = sheet.getByTestId(id);
    await expect(button).toHaveAttribute('data-ready', 'false');
    await expect(button).toBeDisabled();
    await expect(button).toContainText('Not set up');
  }
  await expect(sheet.getByText('Google Drive and Dropbox are not set up on this server yet.', { exact: false })).toBeVisible();
  await expect(sheet.getByRole('alert')).toHaveCount(0);
  // The link field still works beside them.
  await expect(sheet.getByLabel('Link to a video or audio file')).toBeEnabled();
});

test('a file chosen in Dropbox is imported with its own row', async ({ page }) => {
  const clip = readFileSync(FIXTURE);
  const { server, base } = await fileServer(clip);
  try {
    await fakeConfig(page, { drive: null, dropbox: { appKey: 'test-app-key' } });
    await stubChooser(page, [{ name: 'from-dropbox.mp4', link: `${base}/dropbox/from-dropbox.mp4`, bytes: clip.length }]);
    const sheet = await openDialog(page);
    await sheet.getByTestId('cloud-dropbox').click();
    if (!ready) {
      // Without the test-only setup the server refuses calmly: not set up, or not a Dropbox link.
      await expect(sheet.getByRole('alert')).toContainText(/not set up|not a Dropbox file link/);
      test.info().annotations.push({ type: 'skip-reason', description: 'Backend not started with DROPBOX_APP_KEY and URL_IMPORT_ALLOW_PRIVATE=1: import not run end to end.' });
      return;
    }
    const row = sheet.getByTestId('link-import').filter({ hasText: 'from-dropbox.mp4' });
    await expect(row).toHaveAttribute('data-source', 'dropbox');
    await expect(row).toContainText('Dropbox');
    await expect(row).toHaveAttribute('data-state', 'done', { timeout: 120_000 });
    await expect.poll(() => mongo(`const r=db.recordings.findOne({projectId:ObjectId("${showId()}"),name:"from-dropbox.mp4"}); print(r&&r.importTags?r.importTags.origin:"")`), { timeout: 30_000 }).toBe('dropbox');
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test('a cloud import can be cancelled while it downloads', async ({ page }) => {
  test.skip(!ready, 'Needs DROPBOX_APP_KEY and URL_IMPORT_ALLOW_PRIVATE=1 on the backend and the runner.');
  const clip = readFileSync(FIXTURE);
  const { server, base } = await fileServer(clip);
  try {
    await fakeConfig(page, { drive: null, dropbox: { appKey: 'test-app-key' } });
    await stubChooser(page, [{ name: 'slow.mp4', link: `${base}/dropbox/slow.mp4`, bytes: clip.length * 100 }]);
    const sheet = await openDialog(page);
    await sheet.getByTestId('cloud-dropbox').click();
    const row = sheet.getByTestId('link-import').filter({ hasText: 'slow.mp4' });
    await expect(row).toHaveAttribute('data-state', 'downloading', { timeout: 30_000 });
    await row.getByRole('button', { name: 'Cancel slow.mp4' }).click();
    await expect(row).toHaveAttribute('data-state', 'cancelled', { timeout: 15_000 });
    await expect(row).toContainText('Cancelled');
    await expect.poll(() => mongo(`print(db.recordings.countDocuments({projectId:ObjectId("${showId()}"),name:"slow.mp4"}))`), { timeout: 10_000 }).toBe('0');
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
