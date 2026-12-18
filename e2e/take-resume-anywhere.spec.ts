import type { BrowserContext, Page, Route } from '@playwright/test';
import { test, expect } from './support/test';
import { E2E, hostEntersStudio, mongo, resetSession, savedTracks } from './support/helpers';

/**
 * A take whose tab closed mid-upload finishes from any other Cue page on the
 * same device, and nothing is ever sent twice (owner, 2026-12-18).
 *
 *   1. Record a few seconds with every part PUT to storage blocked, stop, close
 *      the studio while the upload is stuck. Open /dashboard/settings: the root
 *      resumer (components/tape/uploadTray/TakeFinishing.tsx) finishes it from
 *      the crash journal, sending only what the server lacks
 *      (lib/upload/partReconcile.ts). The bytes PUT equal the parts the server
 *      holds, one PUT per part; a second visit sends 0 PUTs.
 *   2. Two tabs: tab A (PUTs blocked) holds the take's lock and cannot send;
 *      tab B sends nothing meanwhile. Closing A hands the take to B, which
 *      finishes it.
 *
 * Pure rules: frontend lib/upload/__checks__/part-reconcile.check.mjs,
 * lib/recording/__checks__/take-upload-view.check.mjs.
 */

const STORAGE_PUT = /\/cue-e2e\//;

interface Counter { puts: number; bytes: number; blocked: number }

/** Counts (or blocks) part PUTs to storage on a page or a whole context. */
async function watchPuts(target: Page | BrowserContext, block: boolean): Promise<Counter> {
  const c: Counter = { puts: 0, bytes: 0, blocked: 0 };
  await target.route(STORAGE_PUT, async (route: Route) => {
    const req = route.request();
    if (req.method() !== 'PUT') { await route.continue(); return; }
    if (block) { c.blocked++; await route.abort('internetdisconnected'); return; }
    c.puts++;
    c.bytes += req.postDataBuffer()?.length ?? 0;
    await route.continue();
  });
  return c;
}

/** The newest take's parts as the server holds them, for the host. */
function serverParts(since: number): { parts: number; bytes: number } {
  return JSON.parse(mongo(`const r=db.recordings.find({sessionId:ObjectId("${E2E.sessionId}"),createdAt:{$gt:new Date(${since})}}).sort({createdAt:-1}).limit(1).toArray()[0]; const u=r?db.multipartuploads.find({recordingClientId:r.tempRecordingId}).toArray():[]; print(JSON.stringify({parts:u.reduce((n,x)=>n+x.completedParts.length,0), bytes:u.reduce((n,x)=>n+x.completedParts.reduce((m,p)=>m+p.size,0),0)}))`)) as { parts: number; bytes: number };
}

/** Records a short take with storage blocked, stops, waits until a part was tried, and closes the studio. */
async function recordAndAbandon(page: Page): Promise<number> {
  const since = Date.now();
  const ctx = page.context();
  const blocked = await watchPuts(ctx, true);
  await hostEntersStudio(page);
  await page.getByRole('button', { name: /^Record$/ }).click();
  await expect(page.getByText(/Recording (· )?\d+:\d\d/)).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(6_000);
  await page.getByRole('button', { name: /^Stop/ }).first().click();
  await expect.poll(() => blocked.blocked, { timeout: 60_000 }).toBeGreaterThan(0);
  await page.close();
  await ctx.unroute(STORAGE_PUT);
  return since;
}

test.beforeEach(() => resetSession());
test.afterEach(() => resetSession());

test('a take left by a closed tab finishes from the settings page, each part sent once', async ({ page, context }) => {
  test.setTimeout(6 * 60_000);
  const since = await recordAndAbandon(page);

  const sent = await watchPuts(context, false);
  const settings = await context.newPage();
  await settings.goto('/dashboard/settings');
  await expect(settings.getByTestId('take-finishing')).toBeVisible({ timeout: 60_000 });
  const { status } = await savedTracks(since, 180_000);
  expect(status).toBe('ready');
  await settings.screenshot({ path: test.info().outputPath('settings-finishing.png') });

  const held = serverParts(since);
  expect(sent.puts, 'one PUT per part the server holds').toBe(held.parts);
  expect(sent.bytes, 'bytes sent equal the recording held on the server').toBe(held.bytes);
  await settings.close();

  // A later visit: the journal is gone, nothing is sent again.
  const before = sent.puts;
  const again = await context.newPage();
  await again.goto('/dashboard');
  await again.waitForTimeout(20_000);
  expect(sent.puts - before, 'a second visit sends no part').toBe(0);
  const left = await again.evaluate(() => new Promise<number>((resolve) => {
    const req = indexedDB.open('cue-take-journal');
    req.onsuccess = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('segments')) { resolve(0); return; }
      const all = db.transaction('segments').objectStore('segments').getAll();
      all.onsuccess = () => resolve((all.result as Array<{ uploaded: boolean }>).filter((s) => !s.uploaded).length);
    };
    req.onerror = () => resolve(-1);
  }));
  expect(left, 'nothing left to send in the journal').toBe(0);
});

test('two tabs: one holds the take, closing it hands the take to the other', async ({ page, context }) => {
  test.setTimeout(6 * 60_000);
  const since = await recordAndAbandon(page);

  const a = await context.newPage();
  const fromA = await watchPuts(a, true);
  await a.goto('/dashboard/settings');
  await expect(a.getByTestId('take-finishing')).toBeVisible({ timeout: 60_000 });
  await expect.poll(() => fromA.blocked, { timeout: 60_000 }).toBeGreaterThan(0);

  const b = await context.newPage();
  const fromB = await watchPuts(b, false);
  await b.goto('/dashboard/library');
  await b.waitForTimeout(20_000);
  expect(fromB.puts, 'while tab A holds the take, tab B sends nothing').toBe(0);

  await a.close();
  const { status } = await savedTracks(since, 180_000);
  expect(status).toBe('ready');
  const held = serverParts(since);
  expect(fromB.puts, 'tab B sent every part, once').toBe(held.parts);
  expect(fromB.bytes).toBe(held.bytes);
  await b.screenshot({ path: test.info().outputPath('tab-b-took-over.png') });
});
