import { test, expect } from './support/test';
import type { Page, Request } from '@playwright/test';
import { signIn } from './support/helpers';
import { API, api, editorUp, findVideoTake, removeEditsNamed, saved } from './support/editor';

/**
 * "Never lose an edit" (docs/editor/EDITOR_RESEARCH.txt, the first need):
 * a change made less than a second before leaving the editor is on the server
 * afterwards, whichever way the editor is left: the back link, the browser's
 * Back, a reload, a closed tab, a hidden tab; after undo and redo; after a
 * rename; with a save already in the air. A document too large for the
 * browser to send while the page closes (1000 clips, over 64 KB) holds the
 * back link until it is saved, makes the browser ask before closing, and is
 * offered back from this browser when it never reached the server.
 * Every edit made here is named "E2E saving ..." and deleted at the end.
 */

const NAME = 'E2E saving';
const FORMATS = { '9:16': 'portrait', '1:1': 'square', '16:9': 'landscape' } as const;
type Shape = keyof typeof FORMATS;
interface Stored { id: string; rev: number; name: string; docHash?: string; doc: { format: string; clips: Array<{ id: string; start: number; end: number }> } }

let takeId = '';

async function newEdit(page: Page, label: string): Promise<Stored> {
  const made = await api(page, 'POST', '/api/edits', { recordingId: takeId, name: `${NAME} ${label}` });
  expect(made.status).toBe(201);
  return made.body!.edit as Stored;
}
const stored = async (page: Page, id: string): Promise<Stored> => (await api(page, 'GET', `/api/edits/${id}`)).body!.edit as Stored;
const formatOnServer = (page: Page, id: string, shape: Shape) => expect.poll(async () => (await stored(page, id)).doc.format, { timeout: 15_000 }).toBe(FORMATS[shape]);
const pick = (page: Page, shape: Shape) => page.getByRole('radio', { name: shape }).click();
const open = async (page: Page, id: string) => { await page.goto(`/dashboard/edit/${id}`); await editorUp(page); };
const draftKept = (page: Page, id: string) => page.evaluate((key) => window.localStorage.getItem(key) !== null, `cue-edit-draft:${id}`);
const isSave = (r: Request, id: string) => r.method() === 'PUT' && r.url().endsWith(`/api/edits/${id}`);

/** 1000 clips of 60 ms with long ids: a document of about 70 KB, more than a browser sends for a page that is closing. */
async function makeLarge(page: Page, edit: Stored): Promise<number> {
  const length = edit.doc.clips[0].end;
  const clips = Array.from({ length: 1000 }, (_, i) => {
    const start = Math.round(((i * 0.06) % (length - 0.1)) * 1000) / 1000;
    return { id: `clip-${String(i).padStart(4, '0')}-${'x'.repeat(26)}`, start, end: Math.round((start + 0.06) * 1000) / 1000 };
  });
  const put = await api(page, 'PUT', `/api/edits/${edit.id}`, { rev: edit.rev, doc: { ...edit.doc, clips } });
  expect(put.status).toBe(200);
  const bytes = JSON.stringify((await stored(page, edit.id)).doc).length;
  expect(bytes).toBeGreaterThan(64 * 1024);
  return bytes;
}

test.beforeEach(async ({ page }) => {
  await signIn(page);
  takeId = findVideoTake();
  test.skip(!takeId, 'the test account has no two-person video take (run recording.spec.ts first)');
  await removeEditsNamed(page, takeId, NAME);
});
test.afterEach(async ({ page }) => {
  if (!takeId) return;
  if (page.isClosed()) return;
  await page.goto('/dashboard');
  await removeEditsNamed(page, takeId, NAME);
});

test('saving: a change made just before the back link, the browser Back, a reload or a closed tab is on the server', async ({ page, context }) => {
  const edit = await newEdit(page, 'leave');

  // The back link: the click waits for the save, then goes to the take this edit was made from.
  await open(page, edit.id);
  await pick(page, '9:16');
  await page.getByTestId('edit-back').click();
  await page.waitForURL(/\/dashboard\/library\/.+\?take=/, { timeout: 30_000 });
  expect((await stored(page, edit.id)).doc.format).toBe('portrait'); // already there: the link was held until the save landed

  // The browser's Back after coming in through the app (a router navigation both ways).
  await page.getByRole('button', { name: 'Continue editing' }).click({ timeout: 60_000 });
  await page.waitForURL(/\/dashboard\/edit\//, { timeout: 60_000 });
  await editorUp(page);
  const here = new URL(page.url()).pathname.split('/').pop() as string;
  const before = (await stored(page, here)).doc.format;
  const next: Shape = before === 'square' ? '16:9' : '1:1';
  await pick(page, next);
  await page.goBack();
  await page.waitForURL(/\/dashboard\/library\//, { timeout: 30_000 });
  await formatOnServer(page, here, next);

  // A hard reload inside the save delay.
  await open(page, edit.id);
  await pick(page, '16:9');
  await page.reload();
  await formatOnServer(page, edit.id, '16:9');
  await page.reload();
  await editorUp(page);
  await expect(page.getByRole('radio', { name: '16:9' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('edit-restore')).toHaveCount(0);
  expect(await draftKept(page, edit.id)).toBe(false); // what was kept in the browser is cleared once the server has it

  // A closed tab.
  const tab = await context.newPage();
  await open(tab, edit.id);
  await pick(tab, '1:1');
  await tab.close();
  await formatOnServer(page, edit.id, '1:1');

  // A tab that is hidden (switched away from, or the phone locked) sends at once instead of waiting out the delay.
  await open(page, edit.id);
  await page.evaluate(() => Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }));
  const sent = page.waitForRequest((r) => isSave(r, edit.id), { timeout: 400 });
  await pick(page, '9:16');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await sent;
  await formatOnServer(page, edit.id, '9:16');
});

test('saving: undo and redo just before leaving, and a rename just before leaving, are on the server', async ({ page }) => {
  const edit = await newEdit(page, 'undo');
  await open(page, edit.id);
  await pick(page, '9:16');
  await saved(page);
  await pick(page, '1:1');
  await saved(page);

  // Two undos, then away through the back link.
  await page.getByRole('button', { name: /^Undo / }).click();
  await page.getByRole('button', { name: /^Undo / }).click();
  await page.getByTestId('edit-back').click();
  await page.waitForURL(/\/dashboard\/library\//, { timeout: 30_000 });
  expect((await stored(page, edit.id)).doc.format).toBe('landscape');

  // Two redos, then a reload.
  await open(page, edit.id);
  await pick(page, '9:16');
  await pick(page, '1:1');
  await saved(page);
  await page.keyboard.press('ControlOrMeta+z');
  await page.keyboard.press('ControlOrMeta+z');
  await saved(page);
  await page.keyboard.press('Shift+ControlOrMeta+z');
  await page.keyboard.press('Shift+ControlOrMeta+z');
  await page.reload();
  await formatOnServer(page, edit.id, '1:1');

  // Two undos, then the browser's Back (no link is clicked, nothing holds the navigation).
  await page.goto(`/dashboard/library/rec-${takeId}`);
  await page.getByRole('link', { name: `Open ${NAME} undo` }).or(page.getByRole('button', { name: 'Continue editing' })).first().click({ timeout: 60_000 });
  await page.waitForURL(/\/dashboard\/edit\//, { timeout: 60_000 });
  await editorUp(page);
  const here = new URL(page.url()).pathname.split('/').pop() as string;
  const was = (await stored(page, here)).doc.format;
  await pick(page, was === 'portrait' ? '16:9' : '9:16');
  await saved(page);
  await page.keyboard.press('ControlOrMeta+z');
  await page.goBack();
  await page.waitForURL(/\/dashboard\/library\//, { timeout: 30_000 });
  await expect.poll(async () => (await stored(page, here)).doc.format, { timeout: 15_000 }).toBe(was);

  // Rename and press Enter, then reload at once.
  await open(page, edit.id);
  await page.getByRole('button', { name: `Rename ${NAME} undo` }).click();
  await page.getByLabel('Edit name').fill(`${NAME} undo renamed`);
  await page.getByLabel('Edit name').press('Enter');
  await page.reload();
  await expect.poll(async () => (await stored(page, edit.id)).name, { timeout: 15_000 }).toBe(`${NAME} undo renamed`);

  // Rename and click the back link with the name field still open, together with a document change.
  await editorUp(page);
  await pick(page, '16:9');
  await page.getByRole('button', { name: `Rename ${NAME} undo renamed` }).click();
  await page.getByLabel('Edit name').fill(`${NAME} undo twice`);
  await page.getByTestId('edit-back').click();
  await page.waitForURL(/\/dashboard\/library\//, { timeout: 30_000 });
  const end = await stored(page, edit.id);
  expect(end.name).toBe(`${NAME} undo twice`);
  expect(end.doc.format).toBe('landscape');
});

test('saving: a newer change made while a save is in the air survives a reload and a closed tab, without a false conflict', async ({ page, context }) => {
  const edit = await newEdit(page, 'in the air');
  // Every save's answer is held back for two seconds, so a save is in the air when the next change is made.
  const slow = async (p: Page) => p.route(`${API}/api/edits/${edit.id}`, async (route) => {
    if (route.request().method() !== 'PUT') { await route.continue(); return; }
    const answer = await route.fetch().catch(() => null);
    await new Promise((r) => setTimeout(r, 2000));
    if (answer) await route.fulfill({ response: answer }).catch(() => undefined); else await route.abort().catch(() => undefined);
  });
  await slow(page);
  await open(page, edit.id);
  await pick(page, '9:16');
  await page.waitForRequest((r) => isSave(r, edit.id), { timeout: 5000 }); // the first save has gone out and is waiting for its answer
  await pick(page, '1:1');
  await page.reload();
  await formatOnServer(page, edit.id, '1:1');
  await page.unroute(`${API}/api/edits/${edit.id}`);

  // The page that reloaded carries on saving normally: the saves it never saw answered are not held against it.
  await editorUp(page);
  await pick(page, '16:9');
  await saved(page);
  expect((await stored(page, edit.id)).doc.format).toBe('landscape');
  await expect(page.getByText('This edit was changed in another tab')).toHaveCount(0);

  // The same, closing the tab; and the first save is still honoured when it is the only one.
  const tab = await context.newPage();
  await slow(tab);
  await open(tab, edit.id);
  await pick(tab, '9:16');
  await tab.waitForRequest((r) => isSave(r, edit.id), { timeout: 5000 });
  await pick(tab, '1:1');
  await tab.close();
  await formatOnServer(page, edit.id, '1:1');

  // A tab that is only hidden while a save is in the air keeps working afterwards with no conflict.
  await slow(page);
  await page.reload();
  await editorUp(page);
  await pick(page, '9:16');
  await page.waitForRequest((r) => isSave(r, edit.id), { timeout: 5000 });
  await pick(page, '16:9');
  await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }); document.dispatchEvent(new Event('visibilitychange')); });
  await formatOnServer(page, edit.id, '16:9');
  await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' }); document.dispatchEvent(new Event('visibilitychange')); });
  await saved(page);
  await pick(page, '1:1');
  await saved(page);
  await expect(page.getByText('This edit was changed in another tab')).toHaveCount(0);
  expect((await stored(page, edit.id)).doc.format).toBe('square');
});

test('saving: a document too large to send while the page closes holds the back link, asks before closing, and is offered back', async ({ page }) => {
  test.setTimeout(360_000);
  const edit = await newEdit(page, 'large');
  const bytes = await makeLarge(page, edit);
  test.info().annotations.push({ type: 'document size', description: `${bytes} bytes, 1000 clips` });

  // Back link: held until the large save lands.
  await open(page, edit.id);
  await expect(page.getByTestId('edit-clip')).toHaveCount(1000);
  const sizes: number[] = [];
  page.on('request', (r) => { if (isSave(r, edit.id)) sizes.push(r.postDataBuffer()?.length ?? 0); });
  await pick(page, '9:16');
  await page.getByTestId('edit-back').click();
  await page.waitForURL(/\/dashboard\/library\//, { timeout: 30_000 });
  expect((await stored(page, edit.id)).doc.format).toBe('portrait');
  expect(sizes[0]).toBeGreaterThan(64 * 1024);

  // The browser's Back: nothing can hold it, but the page lives on and the save finishes behind it.
  await page.goto(`/dashboard/library/rec-${takeId}`);
  await page.getByRole('link', { name: `Open ${NAME} large` }).or(page.getByRole('button', { name: 'Continue editing' })).first().click({ timeout: 60_000 });
  await page.waitForURL(new RegExp(`/dashboard/edit/${edit.id}`), { timeout: 60_000 });
  await editorUp(page);
  await pick(page, '1:1');
  await page.goBack();
  await formatOnServer(page, edit.id, '1:1');

  // Reload while the save cannot get through: the browser asks first; after leaving anyway the change is offered back.
  await open(page, edit.id);
  await page.route(`${API}/api/edits/${edit.id}`, (route) => (route.request().method() === 'PUT' ? route.abort() : route.continue()));
  const asked: string[] = [];
  page.on('dialog', (d) => { asked.push(d.type()); void d.accept(); });
  await pick(page, '16:9');
  await page.reload();
  expect(asked).toContain('beforeunload');
  await editorUp(page);
  expect((await stored(page, edit.id)).doc.format).toBe('square'); // it never reached the server
  await expect(page.getByTestId('edit-restore')).toContainText('were not saved');
  await expect(page.getByRole('radio', { name: '1:1' })).toHaveAttribute('aria-checked', 'true');
  await page.unroute(`${API}/api/edits/${edit.id}`);
  await page.screenshot({ path: test.info().outputPath('editor-restore.png') });
  await page.getByRole('button', { name: 'Restore unsaved changes' }).click();
  await expect(page.getByRole('radio', { name: '16:9' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('edit-restore')).toHaveCount(0);
  await saved(page);
  const after = await stored(page, edit.id);
  expect(after.doc.format).toBe('landscape');
  expect(after.doc.clips).toHaveLength(1000);
  expect(await draftKept(page, edit.id)).toBe(false);
  // Restoring is one undo step.
  await page.getByRole('button', { name: 'Undo Restored unsaved changes' }).click();
  await expect(page.getByRole('radio', { name: '1:1' })).toHaveAttribute('aria-checked', 'true');
  await saved(page);
  await page.reload();
  await editorUp(page);
  await expect(page.getByTestId('edit-restore')).toHaveCount(0);

  // The back link while the save cannot get through: the person stays and is told; the second click leaves; the change is offered back; discarding keeps the server's version.
  await page.route(`${API}/api/edits/${edit.id}`, (route) => (route.request().method() === 'PUT' ? route.abort() : route.continue()));
  await pick(page, '9:16');
  await page.getByTestId('edit-back').click();
  await expect(page.getByTestId('edit-back')).toHaveAttribute('data-held', 'stuck');
  await expect(page.getByText('Not saved yet, so you are still here')).toBeVisible();
  expect(new URL(page.url()).pathname).toContain('/dashboard/edit/');
  await page.getByTestId('edit-back').click();
  await page.waitForURL(/\/dashboard\/library\//, { timeout: 30_000 });
  await open(page, edit.id);
  await expect(page.getByTestId('edit-restore')).toBeVisible();
  await page.unroute(`${API}/api/edits/${edit.id}`);
  await page.getByRole('button', { name: 'Discard them' }).click();
  await expect(page.getByTestId('edit-restore')).toHaveCount(0);
  expect(await draftKept(page, edit.id)).toBe(false);
  expect((await stored(page, edit.id)).doc.format).toBe('square');
});

test('exports: a rename does not make an export out of date; a cut does; undoing the cut makes it current again', async ({ page }) => {
  test.setTimeout(420_000);
  const edit = await newEdit(page, 'outdated');
  const sheet = page.getByRole('dialog', { name: 'Export' });
  const row = sheet.getByTestId('export-row').first();
  const openSheet = async () => { await page.getByTestId('export-open').click(); await expect(sheet).toBeVisible(); await expect(row).toHaveAttribute('data-status', 'ready'); };
  const closeSheet = async () => { await sheet.getByRole('button', { name: 'Close' }).click(); await expect(sheet).toHaveCount(0); };
  const exported = async () => ((await api(page, 'GET', `/api/edits/${edit.id}/exports`)).body as unknown as { exports: Array<{ id: string; rev: number; docHash?: string }> }).exports[0];

  await open(page, edit.id);
  // Export starts by saving: a change made in the same breath is in the export, with no wait and no extra read of the edit.
  await pick(page, '1:1');
  const reads: string[] = [];
  page.on('request', (r) => { if (r.method() === 'GET' && r.url().endsWith(`/api/edits/${edit.id}`)) reads.push(r.url()); });
  await page.getByTestId('export-open').click();
  await sheet.getByRole('radiogroup', { name: 'What to make' }).getByRole('radio', { name: /Audio/ }).click();
  await sheet.getByTestId('export-start').click();
  await expect(row).toHaveAttribute('data-status', 'ready', { timeout: 300_000 });
  expect(reads).toHaveLength(0); // the editor itself never read the edit again to learn its revision
  const made = await exported();
  const atExport = await stored(page, edit.id);
  expect(atExport.doc.format).toBe('square');
  expect(made.rev).toBe(atExport.rev);
  expect(made.docHash).toBe(atExport.docHash);
  await expect(row.getByTestId('export-stale')).toHaveCount(0);
  await closeSheet();

  // Rename: the revision goes up, the document's fingerprint does not, the export is still current.
  await page.getByRole('button', { name: `Rename ${NAME} outdated` }).click();
  await page.getByLabel('Edit name').fill(`${NAME} outdated renamed`);
  await page.getByLabel('Edit name').press('Enter');
  await saved(page);
  const renamed = await stored(page, edit.id);
  expect(renamed.rev).toBeGreaterThan(made.rev);
  expect(renamed.docHash).toBe(made.docHash);
  await openSheet();
  await expect(row.getByTestId('export-stale')).toHaveCount(0);
  await closeSheet();

  // One cut: out of date.
  await page.keyboard.press('Home');
  for (let i = 0; i < 3; i++) await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('s');
  await expect(page.getByTestId('edit-clip')).toHaveCount(2);
  await saved(page);
  expect((await stored(page, edit.id)).docHash).not.toBe(made.docHash);
  await openSheet();
  await expect(row.getByTestId('export-stale')).toContainText('Made from an earlier version of this edit.');
  await page.screenshot({ path: test.info().outputPath('export-outdated.png') });
  await closeSheet();

  // Undo the cut: the document is the exported one again, so the export is current.
  await page.getByRole('button', { name: /^Undo / }).click();
  await expect(page.getByTestId('edit-clip')).toHaveCount(1);
  await saved(page);
  expect((await stored(page, edit.id)).docHash).toBe(made.docHash);
  await openSheet();
  await expect(row.getByTestId('export-stale')).toHaveCount(0);

  // The save failing or conflicting: the export is not started and the reason is given.
  await closeSheet();
  await page.route(`${API}/api/edits/${edit.id}`, (route) => (route.request().method() === 'PUT' ? route.abort() : route.continue()));
  await pick(page, '9:16');
  await page.getByTestId('export-open').click();
  await sheet.getByTestId('export-start').click();
  await expect(sheet.getByTestId('export-problem')).toContainText('could not be saved, so the export was not started');
  await page.unroute(`${API}/api/edits/${edit.id}`);
  const now = await stored(page, edit.id);
  expect((await api(page, 'PUT', `/api/edits/${edit.id}`, { rev: now.rev, doc: { ...now.doc, format: 'landscape' } })).status).toBe(200); // "another tab"
  await sheet.getByTestId('export-start').click();
  await expect(sheet.getByTestId('export-problem')).toContainText('changed somewhere else');
  expect(((await api(page, 'GET', `/api/edits/${edit.id}/exports`)).body as unknown as { exports: unknown[] }).exports).toHaveLength(1);
  // Asking the server for an export of a revision it does not hold is refused too.
  expect((await api(page, 'POST', `/api/edits/${edit.id}/exports`, { kind: 'audio', rev: now.rev })).status).toBe(409);
});
