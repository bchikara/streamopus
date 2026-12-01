import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { E2E, guestJoins, hostEntersStudio, mongo, newPerson, resetSession, signIn } from './support/helpers';

/**
 * Presenter view and drawing on slides (tracker web-slides P2, web-annotation P3):
 * the host opens /studio/<id>/presenter, sees current and next slide and the
 * notes taken from the PDF text, moves with the clicker keys, edits a note,
 * draws on the program (marks show in the studio, a slide change clears
 * them, a switch to a scene without the deck resets marks and Keep), and hands the slides to a guest with "Can advance slides".
 *
 * The deck is written straight into a throwaway setup (no PDF render needed);
 * its pictures need not load for these checks. Passing 2026-12-01.
 */

const API = process.env.E2E_API_URL ?? 'https://localhost:8000';
const SRCS = ['a', 'b', 'c'].map((x) => `/api/setups/assets/00000000-0000-4000-8000-00000000000${x === 'a' ? 1 : x === 'b' ? 2 : 3}.jpg`);
const NOTE_ONE = `Opening line ${Date.now()}`;

async function makeDeckSetup(page: Page): Promise<string> {
  const setupId = await page.evaluate(async (api) => {
    const token = localStorage.getItem('token');
    const r = await fetch(`${api}/api/setups`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ name: 'E2E presenter' }) });
    return (await r.json()).setup.id as string;
  }, API);
  const layer = JSON.stringify({ id: 'e2edeck', type: 'slideshow', name: 'Deck', x: 10, y: 10, w: 80, h: 80, rotation: 0, crop: { t: 0, r: 0, b: 0, l: 0 }, opacity: 1, radius: 0, visible: true, locked: false, props: { srcs: SRCS.join('|'), seconds: 8, fit: 'contain', advance: 'click', index: 0, transition: 'cut' } });
  mongo(`db.setups.updateOne({_id:ObjectId("${setupId}")},{$push:{"scenes.0.layers":${layer}}})`);
  const sceneId = mongo(`print(db.setups.findOne({_id:ObjectId("${setupId}")}).scenes[0].id)`);
  mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{live:{setupId:ObjectId("${setupId}"),sceneId:"${sceneId}"},slides:{}},$unset:{presenters:1}})`);
  // Upsert: a run stopped by its timeout skips cleanUp and leaves the note (src is unique).
  mongo(`db.slidenotes.updateOne({src:"${SRCS[0]}"},{$set:{text:"${NOTE_ONE}"}},{upsert:true})`);
  return setupId;
}

function cleanUp(setupId: string): void {
  if (setupId) mongo(`db.setups.deleteOne({_id:ObjectId("${setupId}")})`);
  mongo(`db.slidenotes.deleteMany({src:{$in:${JSON.stringify(SRCS)}}})`);
  mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$unset:{presenters:1,slides:1}})`);
  resetSession();
}

const slideIndex = () => mongo(`print((db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}).slides||{}).e2edeck ?? 0)`);

async function drawLine(page: Page): Promise<void> {
  const surface = page.getByTestId('annotate-surface').first();
  const box = await surface.boundingBox();
  if (!box) throw new Error('no drawing surface');
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.4);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(box.x + box.width * (0.3 + i * 0.03), box.y + box.height * 0.4);
  await page.mouse.up();
}

/**
 * Marks live in the API's memory per session (backend services/annotationStore.ts) and outlast a test:
 * "Keep" left on, or strokes from a run that stopped midway, would break the next run's checks.
 * The host starts from none: Keep off, everything cleared.
 */
async function clearMarks(host: Page): Promise<void> {
  await host.evaluate((id) => (window as unknown as { __cueSocket?: { emit: (e: string, d: unknown) => void } }).__cueSocket?.emit('annotate:ops', { sessionId: id, ops: [{ t: 'keep', on: false }, { t: 'clear' }] }), E2E.sessionId);
}

test.beforeEach(() => resetSession());

test('host presents from the presenter window and draws on the program', async ({ page: host }) => {
  let setupId = '';
  try {
    // The scene change below goes through window.__cueSocket, which a production build exposes only with this flag.
    await host.addInitScript(() => { try { localStorage.setItem('cue:e2e-hooks', '1'); } catch { /* no storage */ } });
    await signIn(host);
    setupId = await makeDeckSetup(host);
    await hostEntersStudio(host);
    await clearMarks(host);
    await host.getByRole('radiogroup', { name: 'Stage shows' }).getByRole('radio', { name: 'Stream view' }).click({ timeout: 60_000 });

    // Presenter view in its own window.
    const popup = host.waitForEvent('popup');
    await host.getByTestId('presenter-open').click();
    const pv = await popup;
    await expect(pv.getByTestId('presenter-view')).toBeVisible({ timeout: 60_000 });
    await expect(pv.getByTestId('presenter-position')).toHaveText('1 / 3');
    await expect(pv.getByTestId('presenter-notes')).toHaveValue(NOTE_ONE);
    await expect(pv.getByTestId('presenter-elapsed')).toBeVisible();
    await expect(pv.locator('p').filter({ hasText: /^Next$/ })).toBeVisible();

    // Clicker: Page Down moves the slide everywhere.
    await pv.keyboard.press('PageDown');
    await expect(pv.getByTestId('presenter-position')).toHaveText('2 / 3', { timeout: 15_000 });
    await expect.poll(slideIndex, { timeout: 15_000 }).toBe('1');
    await expect(host.getByText('2 / 3')).toBeVisible({ timeout: 15_000 });

    // A note typed for slide 2 is stored with that picture.
    await pv.getByTestId('presenter-notes').fill('Say the second thing');
    await expect.poll(() => mongo(`print(db.slidenotes.findOne({src:"${SRCS[1]}"})?.text ?? "")`), { timeout: 15_000 }).toBe('Say the second thing');

    // Jump with the grid.
    await pv.getByText('All slides').click();
    await pv.getByTestId('presenter-grid').getByRole('button', { name: 'Slide 3' }).click();
    await expect.poll(slideIndex, { timeout: 15_000 }).toBe('2');

    // Draw on the program in the studio: the mark shows there and in the presenter window.
    await host.bringToFront();
    await host.getByTestId('annotate-open').click();
    await expect(host.getByTestId('annotate-toolbar')).toBeVisible();
    await drawLine(host);
    await expect(host.getByTestId('annotation-layer').locator('path')).toHaveCount(1, { timeout: 10_000 });
    await expect(pv.getByTestId('annotation-layer').locator('path')).toHaveCount(1, { timeout: 10_000 });
    await host.screenshot({ path: test.info().outputPath('drawn.png') });

    // A slide change clears the marks for everyone.
    await pv.bringToFront();
    await pv.keyboard.press('PageUp');
    await expect(host.getByTestId('annotation-layer')).toHaveCount(0, { timeout: 10_000 });

    // Keep on: marks survive the next slide change.
    await pv.getByTestId('annotate-open').click();
    await pv.getByRole('button', { name: /Keep/ }).click();
    await drawLine(pv);
    await pv.keyboard.press('PageDown');
    await expect(host.getByTestId('annotation-layer').locator('path')).toHaveCount(1, { timeout: 10_000 });

    // Spotlight dims the program; clear removes everything.
    await pv.getByRole('button', { name: 'Spotlight' }).click();
    const surface = await pv.getByTestId('annotate-surface').boundingBox();
    if (surface) await pv.mouse.move(surface.x + surface.width / 2, surface.y + surface.height / 2);
    await expect(host.getByTestId('annotation-spotlight')).toBeVisible({ timeout: 10_000 });
    await pv.getByRole('button', { name: 'Clear marks' }).click();
    await expect(host.getByTestId('annotation-layer')).toHaveCount(0, { timeout: 10_000 });

    // The presentation stops (a scene with no deck goes on air): marks and Keep reset for the next one.
    await pv.getByRole('button', { name: 'Pen', exact: true }).click();
    await drawLine(pv);
    await expect(host.getByTestId('annotation-layer').locator('path')).toHaveCount(1, { timeout: 10_000 });
    // A second scene without the deck, added to the throwaway setup.
    const plain = 'e2eplain';
    mongo(`db.setups.updateOne({_id:ObjectId("${setupId}")},{$push:{scenes:{id:"${plain}",name:"Plain",layers:[]}}})`);
    await host.evaluate(([id, setup, scene]) => (window as unknown as { __cueSocket?: { emit: (e: string, d: unknown) => void } }).__cueSocket?.emit('scene:set', { sessionId: id, setupId: setup, sceneId: scene }), [E2E.sessionId, setupId, plain]);
    await expect(host.getByTestId('annotation-layer')).toHaveCount(0, { timeout: 10_000 });
    const left = await host.evaluate((id) => new Promise<unknown>((done) => (window as unknown as { __cueSocket?: { emit: (e: string, d: unknown, cb: (a: unknown) => void) => void } }).__cueSocket?.emit('annotate:get', { sessionId: id }, done)), E2E.sessionId);
    expect(left).toMatchObject({ strokes: [], spot: null, keep: false });
    await pv.close();
  } finally {
    cleanUp(setupId);
  }
});

test('a guest presents only after the host lets them advance slides', async ({ page: host, browser }) => {
  let setupId = '';
  const { ctx, page: guest } = await newPerson(browser);
  try {
    await signIn(host);
    setupId = await makeDeckSetup(host);
    await hostEntersStudio(host);
    await guestJoins(guest, 'Presenter Pat');

    // Not yet a presenter: the window waits and the server refuses a slide change.
    const pv = await ctx.newPage();
    await pv.goto(`/studio/${E2E.sessionId}/presenter`);
    await expect(pv.getByText('Waiting for the host')).toBeVisible({ timeout: 60_000 });
    await guest.evaluate((id) => (window as unknown as { __cueSocket?: { emit: (e: string, d: unknown) => void } }).__cueSocket?.emit('slide:set', { sessionId: id, layerId: 'e2edeck', index: 2 }), E2E.sessionId);
    await guest.waitForTimeout(1500);
    expect(slideIndex()).toBe('0');

    // Host turns on Can advance slides for the guest in People (the studio rail's People tab).
    await host.getByRole('tab', { name: 'People' }).click();
    await host.getByRole('switch', { name: 'Presenter Pat can advance slides' }).click();
    await expect.poll(() => mongo(`print((db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}).presenters||[]).length)`), { timeout: 15_000 }).toBe('1');

    // The guest's studio offers the presenter window, and the open window turns into the presenter view and moves the slides.
    await expect(guest.getByTestId('presenter-open')).toBeVisible({ timeout: 30_000 });
    // On a phone the button sits in the panel tabs' row, left of them, not under them.
    const desk = guest.viewportSize();
    await guest.setViewportSize({ width: 390, height: 844 });
    const tabs = await guest.getByRole('tablist', { name: 'Studio panels' }).filter({ visible: true }).boundingBox();
    const entry = await guest.getByTestId('presenter-open').boundingBox();
    expect(tabs && entry && entry.x + entry.width <= tabs.x && entry.x >= 0 && entry.width >= 44 && entry.height >= 44, JSON.stringify({ tabs, entry })).toBe(true);
    await expect(guest.getByRole('button', { name: 'You present: open presenter view' })).toBeVisible();
    await guest.getByTestId('presenter-open').click({ trial: true });
    await guest.screenshot({ path: test.info().outputPath('guest-phone.png') });
    if (desk) await guest.setViewportSize(desk);
    await expect(pv.getByTestId('presenter-view')).toBeVisible({ timeout: 30_000 });
    await pv.getByRole('button', { name: 'Next slide' }).click();
    await expect.poll(slideIndex, { timeout: 15_000 }).toBe('1');

    // Turned off again: the window waits, the server refuses again.
    await host.getByRole('switch', { name: 'Presenter Pat can advance slides' }).click();
    await expect(pv.getByText('Waiting for the host')).toBeVisible({ timeout: 30_000 });
  } finally {
    await ctx.close();
    cleanUp(setupId);
  }
});
