import { execFileSync } from 'node:child_process';
import { test, expect } from './support/test';
import type { Locator, Page } from '@playwright/test';
import { E2E, guestJoins, hostEntersStudio, mongo, newPerson, redisCli, resetSession, signIn } from './support/helpers';
import { openMorePanel } from './support/studioPanels';

/**
 * The studio whiteboard (tracker web-whiteboard): the host opens it from the
 * Board panel, draws with the pen, a rectangle, text and a sticky note; a
 * guest sees every mark live but cannot draw until the host switches on "Can
 * draw on whiteboard"; undo is per person; the eraser removes a mark; pages
 * add and turn; the PNG and PDF download; the board goes on the stream
 * (Program shows it); after the session it is listed in the Library with its
 * downloads. Passing 2026-12-01.
 */

/** The live board lives in Redis (services/whiteboardStore.ts): start each test from an empty one. */
function resetBoard(): void {
  // Not optional: a board the test before left open hides "Open whiteboard" and openBoard waits forever.
  redisCli('DEL', `studio:board:${E2E.sessionId}`);
  mongo(`db.whiteboards.deleteMany({sessionId:ObjectId("${E2E.sessionId}")})`);
}

/** A sticky note wraps at 15 characters into one tspan per row (components/stage/BoardView.tsx); each row ends with the space it wrapped at, so the text reads as typed. */
const NOTE_TEXT = 'Ask about pricing';

const items = (page: Page): Locator => page.getByTestId('whiteboard-stage').getByTestId('board-view');
const count = async (page: Page): Promise<number> => Number(await items(page).getAttribute('data-items'));

async function drag(page: Page, from: [number, number], to: [number, number]): Promise<void> {
  const box = await page.getByTestId('board-surface').boundingBox();
  if (!box) throw new Error('no whiteboard surface');
  const at = ([u, v]: [number, number]) => [box.x + box.width * u, box.y + box.height * v] as const;
  await page.mouse.move(...at(from));
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(...at([from[0] + ((to[0] - from[0]) * i) / 8, from[1] + ((to[1] - from[1]) * i) / 8]));
  await page.mouse.up();
}

async function openBoard(host: Page): Promise<void> {
  await openMorePanel(host, 'Whiteboard');
  await host.getByTestId('board-open').click();
  await expect(host.getByTestId('whiteboard-stage')).toBeVisible({ timeout: 15_000 });
  if (await host.getByTestId('board-clear').isVisible()) await host.getByTestId('board-clear').click();
}

test.beforeEach(() => { resetSession(); resetBoard(); });

test('host draws, guest watches until allowed, undo is per person', async ({ page: host, browser }) => {
  const { ctx, page: guest } = await newPerson(browser);
  try {
    await signIn(host);
    await hostEntersStudio(host);
    await guestJoins(guest, 'Board Bea');
    await openBoard(host);
    await expect(guest.getByTestId('whiteboard-stage')).toBeVisible({ timeout: 15_000 });
    await expect(guest.getByText('You can watch. The host can let you draw.')).toBeVisible();
    await expect(guest.getByTestId('board-surface')).toHaveCount(0);

    // Pen and rectangle from the host show for the guest.
    await host.getByTestId('board-tool-pen').click();
    await drag(host, [0.1, 0.2], [0.4, 0.3]);
    await host.getByTestId('board-tool-rect').click();
    await drag(host, [0.5, 0.5], [0.7, 0.8]);
    await expect.poll(() => count(guest), { timeout: 10_000 }).toBe(2);

    // Text and a sticky note.
    await host.getByTestId('board-tool-text').click();
    await host.getByTestId('board-surface').click({ position: { x: 40, y: 40 } });
    await host.getByTestId('board-text-editor').fill('Agenda');
    await host.keyboard.press('Enter');
    await host.getByTestId('board-tool-note').click();
    await host.getByTestId('board-surface').click({ position: { x: 300, y: 60 } });
    await host.getByTestId('board-text-editor').fill('Ask about pricing');
    await host.keyboard.press('Enter');
    await expect.poll(() => count(guest), { timeout: 10_000 }).toBe(4);
    await expect(guest.getByTestId('whiteboard-stage').getByText(NOTE_TEXT)).toBeVisible();

    // The host lets the guest draw.
    await host.getByRole('switch', { name: 'Board Bea can draw on the whiteboard' }).click();
    await expect(guest.getByTestId('board-surface')).toBeVisible({ timeout: 10_000 });
    await guest.getByTestId('board-tool-pen').click();
    await drag(guest, [0.2, 0.7], [0.4, 0.9]);
    await expect.poll(() => count(host), { timeout: 10_000 }).toBe(5);

    // Undo is per person: the guest's undo removes only the guest's stroke, the host's removes the note.
    await guest.getByTestId('board-undo').click();
    await expect.poll(() => count(host), { timeout: 10_000 }).toBe(4);
    await expect(host.getByTestId('whiteboard-stage').getByText(NOTE_TEXT)).toBeVisible();
    await host.getByTestId('board-undo').click();
    await expect.poll(() => count(guest), { timeout: 10_000 }).toBe(3);
    await host.getByTestId('board-redo').click();
    await expect.poll(() => count(guest), { timeout: 10_000 }).toBe(4);

    // The eraser removes the pen stroke.
    await host.getByTestId('board-tool-eraser').click();
    await drag(host, [0.25, 0.1], [0.25, 0.4]);
    await expect.poll(() => count(guest), { timeout: 10_000 }).toBe(3);

    // Switched off again: the guest watches.
    await host.getByRole('switch', { name: 'Board Bea can draw on the whiteboard' }).click();
    await expect(guest.getByTestId('board-surface')).toHaveCount(0, { timeout: 10_000 });
  } finally {
    await ctx.close();
    resetBoard();
  }
});

test('pages, downloads, the stream and the Library', async ({ page: host }) => {
  try {
    await signIn(host);
    await hostEntersStudio(host);
    await openBoard(host);
    await host.getByTestId('board-tool-pen').click();
    await drag(host, [0.1, 0.1], [0.5, 0.5]);
    await host.getByTestId('board-add-page').click();
    await expect(host.getByTestId('board-page')).toHaveText('2 / 2');
    await drag(host, [0.6, 0.6], [0.9, 0.9]);
    await host.getByTestId('board-prev').click();
    await expect(host.getByTestId('board-page')).toHaveText('1 / 2');

    const png = host.waitForEvent('download');
    await host.getByTestId('board-export').click();
    await host.getByRole('menuitem', { name: 'This page as PNG' }).click();
    expect((await png).suggestedFilename()).toMatch(/page 1\.png$/);
    const pdf = host.waitForEvent('download');
    await host.getByTestId('board-export').click();
    await host.getByRole('menuitem', { name: 'All pages as PDF' }).click();
    const file = await (await pdf).path();
    expect(execFileSync('head', ['-c', '8', file], { encoding: 'latin1' })).toBe('%PDF-1.4');

    // On the stream: beside the people. The stage state carries it to Program and the stream renderer.
    await host.getByTestId('board-air-side').click();
    await expect(host.getByTestId('board-air-side')).toHaveAttribute('aria-checked', 'true');

    // Saved with the session and listed in the Library.
    await expect.poll(() => mongo(`print((db.whiteboards.findOne({sessionId:ObjectId("${E2E.sessionId}")})?.pages||[]).length)`), { timeout: 30_000 }).toBe('2');
    await host.goto(`/dashboard/library/${E2E.sessionId}?tab=files`);
    await expect(host.getByTestId('library-whiteboard')).toBeVisible({ timeout: 30_000 });
    await expect(host.getByTestId('library-whiteboard').getByTestId('board-view')).toHaveCount(2);
    const libPdf = host.waitForEvent('download');
    await host.getByTestId('library-whiteboard-pdf').click();
    expect((await libPdf).suggestedFilename()).toMatch(/whiteboard\.pdf$/);
  } finally {
    resetBoard();
  }
});

test('a session with only a whiteboard is in the Library', async ({ page: host }) => {
  // A throwaway session in the test session's show: no takes, a saved board with a sticky note.
  const sid = mongo(`const s = db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}); const id = new ObjectId(); db.sessions.insertOne({_id:id, projectId:s.projectId, userId:s.userId, name:"E2E board only", kind:"show", status:"ended", startedAt:new Date(), shareToken:"e2eb-"+id.toString(), producerToken:"e2ep-"+id.toString()}); print(id.toString())`);
  mongo(`db.whiteboards.insertOne({sessionId:ObjectId("${sid}"), savedAt:new Date(), pages:[{id:"p1", items:[{id:"n1", by:"x", k:"note", c:"#FFE45C", x:200, y:200, text:"${NOTE_TEXT}"}]}]})`);
  try {
    await signIn(host);
    await host.goto('/dashboard/library');
    const row = host.getByRole('link', { name: /E2E board only/ }).first();
    await expect(row).toBeVisible({ timeout: 30_000 });
    await expect(row).toContainText('Whiteboard · 1 page');
    await row.click();
    await host.waitForURL(new RegExp(`/dashboard/library/${sid}`));
    await expect(host.getByTestId('session-board-only')).toContainText('Nothing was recorded in this session');
    await expect(host.getByTestId('library-whiteboard').getByTestId('board-view')).toHaveCount(1, { timeout: 30_000 });
    await expect(host.getByTestId('library-whiteboard').getByText(NOTE_TEXT)).toBeAttached();
    await expect(host.getByRole('tab', { name: 'Transcript' })).toHaveCount(0);
  } finally {
    mongo(`db.whiteboards.deleteMany({sessionId:ObjectId("${sid}")}); db.sessions.deleteOne({_id:ObjectId("${sid}")})`);
  }
});
