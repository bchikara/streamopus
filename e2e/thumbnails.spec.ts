import path from 'node:path';
import { test, expect, type Page } from './support/test';
import { E2E, mongo, signIn } from './support/helpers';

/**
 * Thumbnail designer (backend services/thumbnails/, frontend
 * components/tape/thumbnails/): a fresh take from the short test clip, the
 * six best frames, a design with a title, the contrast note, download as
 * PNG and JPG (under 2 MB, at the shape's size), Set as thumbnail (the take's
 * cover changes and the stored file is served), and the calm "AI title ideas
 * are not set up" line when there is no ANTHROPIC_API_KEY. Removes the show
 * it made.
 */

const SHOW = 'E2E thumbnail show';
const user = () => `db.users.findOne({email:"${E2E.email}"})._id`;
const showIdByName = (name: string) => mongo(`const p=db.projects.findOne({userId:${user()},name:"${name}"}); print(p?p._id.toString():"")`);

async function api(page: Page, method: string, url: string, body?: unknown) {
  return page.evaluate(async ({ method, url, body }) => {
    const r = await fetch(`${location.protocol}//${location.hostname}:8000${url}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` }, body: body ? JSON.stringify(body) : undefined });
    return r.json();
  }, { method, url, body });
}

async function dropShow(page: Page) {
  for (let id = showIdByName(SHOW), guard = 0; id && guard < 10; id = showIdByName(SHOW), guard++) await api(page, 'DELETE', `/api/projects/${id}`);
}

/** Adds the short test clip into a new show and returns the take's id once it can be used. */
async function addTake(page: Page): Promise<string> {
  await page.goto('/dashboard/library');
  await page.getByRole('button', { name: 'Add recordings' }).click();
  const sheet = page.getByRole('dialog', { name: 'Add recordings' });
  await sheet.getByRole('combobox').first().selectOption('__new__');
  await sheet.getByLabel('Name of the new show').fill(SHOW);
  await sheet.locator('input[type=file]').setInputFiles(path.join(__dirname, 'fixtures/short-clip.mp4'));
  await sheet.getByRole('button', { name: /Add 1 file/ }).click();
  await sheet.getByRole('button', { name: 'Done' }).click({ timeout: 60_000 });
  const show = showIdByName(SHOW);
  await expect.poll(() => mongo(`const r=db.recordings.findOne({projectId:ObjectId("${show}")}); print(r&&r.prep&&r.prep.editable?r._id.toString():"")`), { timeout: 120_000 }).not.toBe('');
  return mongo(`print(db.recordings.findOne({projectId:ObjectId("${show}")})._id.toString())`);
}

/** Size of a downloaded picture from its header bytes (PNG IHDR or JPEG SOF). */
function pictureSize(b: Buffer): { w: number; h: number } | null {
  if (b.subarray(1, 4).toString() === 'PNG') return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  for (let i = 2; i < b.length - 9;) {
    if (b[i] !== 0xff) return null;
    const marker = b[i + 1];
    if (marker >= 0xc0 && marker <= 0xc3) return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) };
    i += 2 + b.readUInt16BE(i + 2);
  }
  return null;
}

test('make a thumbnail for a take: frames, title, download, set as cover', async ({ page }) => {
  test.setTimeout(240_000);
  await signIn(page);
  await page.goto('/dashboard/library');
  await dropShow(page);
  try {
    const takeId = await addTake(page);
    await page.goto(`/dashboard/thumbnail/take/${takeId}`);
    await expect(page.getByRole('heading', { name: 'Thumbnail' })).toBeVisible();

    const picks = page.getByTestId('thumb-candidate');
    await expect(picks.first()).toBeVisible({ timeout: 60_000 });
    expect(await picks.count()).toBeGreaterThan(0);
    expect(await picks.count()).toBeLessThanOrEqual(6);
    await expect(page.getByTestId('thumb-preview')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('thumb-ai-unavailable')).toContainText('not set up');

    if ((await picks.count()) > 1) {
      await picks.nth(1).click();
      await expect(picks.nth(1)).toHaveAttribute('aria-pressed', 'true');
    }
    await page.getByTestId('thumb-title').fill('Three things nobody tells you');
    await page.getByTestId('thumb-layout-center').click();
    await expect(page.getByTestId('thumb-layout-center')).toHaveAttribute('aria-checked', 'true');

    // Dark text with no outline over a dark fade is hard to read: the note appears, and goes when fixed.
    await page.getByTestId('thumb-layout-bottom').click();
    await page.getByTestId('thumb-outline').click();
    await page.getByLabel('Title colour').fill('#111111');
    await expect(page.getByTestId('thumb-warning')).toContainText('hard to read', { timeout: 15_000 });
    await page.getByLabel('Title colour').fill('#ffffff');
    await page.getByTestId('thumb-outline').click();
    await expect(page.getByTestId('thumb-warning')).toHaveCount(0, { timeout: 15_000 });

    for (const fmt of ['png', 'jpg'] as const) {
      const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId(`thumb-download-${fmt}`).click()]);
      const file = await download.path();
      const bytes = (await import('node:fs')).readFileSync(file);
      expect(bytes.length).toBeLessThanOrEqual(2 * 1024 * 1024);
      expect(pictureSize(bytes)).toEqual({ w: 1280, h: 720 });
    }

    // A tall cover is the Shorts size.
    await page.getByRole('radio', { name: 'Shorts 9:16' }).click();
    const [tall] = await Promise.all([page.waitForEvent('download'), page.getByTestId('thumb-download-jpg').click()]);
    expect(pictureSize((await import('node:fs')).readFileSync(await tall.path()))).toEqual({ w: 1080, h: 1920 });
    await page.getByRole('radio', { name: 'YouTube 16:9' }).click();

    await page.getByTestId('thumb-apply').click();
    await expect(page.getByTestId('thumb-status')).toContainText('Set as this take', { timeout: 30_000 });
    const key = mongo(`print(db.recordings.findOne({_id:ObjectId("${takeId}")}).thumbnail)`);
    expect(key).toMatch(/^thumbnails\/custom\/[0-9a-f-]{36}\.jpg$/);
    const served = await page.evaluate(async (id) => {
      // The id route now needs a sign-in and view access (security review L6); the public poster path is random.
      const r = await fetch(`${location.protocol}//${location.hostname}:8000/api/stream/thumbnail/${id}`, { credentials: 'include' });
      return { status: r.status, size: (await r.arrayBuffer()).byteLength };
    }, takeId);
    expect(served.status).toBe(200);
    expect(served.size).toBeGreaterThan(1000);
    await expect(page.getByAltText('Current thumbnail')).toBeVisible();
  } finally {
    await dropShow(page);
  }
});

test('an unknown or foreign target is not found', async ({ page }) => {
  await signIn(page);
  await page.goto('/dashboard/thumbnail/take/0123456789abcdef01234567');
  await expect(page.getByText('isn’t in your library')).toBeVisible();
  await page.goto('/dashboard/thumbnail/poster/0123456789abcdef01234567');
  await expect(page.getByText('There is no thumbnail designer for that.')).toBeVisible();
});
