import { test, expect } from './support/test';
import { guestJoins, hostEntersStudio, newPerson, resetSession } from './support/helpers';

/**
 * Breakout rooms (Zoom / Meet pattern): the host makes 2 rooms, splits two
 * guests evenly, opens the rooms; each guest is moved ("Moving you to ...")
 * into their own room and only sees the people in it. The host broadcasts a
 * message every room shows, then brings everyone back: a 60 s countdown shows
 * in the rooms, and when it ends everyone is back in the main room.
 *
 * Not run yet (written with the feature, 2026-11-25).
 */

test.beforeEach(() => resetSession());
test.afterAll(() => resetSession());

test('host splits two guests into two rooms, broadcasts, and brings everyone back', async ({ page: host, browser }) => {
  test.setTimeout(300_000);
  await hostEntersStudio(host);
  const a = await newPerson(browser);
  await guestJoins(a.page, 'Ana');
  const s = await newPerson(browser);
  await guestJoins(s.page, 'Sam');

  // More > Breakout rooms: 2 rooms by default.
  await host.getByRole('button', { name: 'More', exact: true }).first().click();
  await host.getByRole('menuitem', { name: 'Breakout rooms' }).click();
  const panel = host.getByTestId('breakout-panel');
  await expect(panel.getByTestId('breakout-count')).toHaveText('2');
  await panel.getByRole('textbox', { name: 'Name of room 1' }).fill('Design');
  await panel.getByRole('textbox', { name: 'Name of room 2' }).fill('Ops');
  await panel.getByTestId('breakout-save').click();

  // Assign automatically: one guest per room.
  await panel.getByTestId('breakout-auto').click();
  const board = panel.getByTestId('breakout-board');
  await expect(board.getByRole('region', { name: 'Design' })).toContainText(/Ana|Sam/, { timeout: 15_000 });
  await expect(board.getByRole('region', { name: 'Ops' })).toContainText(/Ana|Sam/);
  await expect(board.getByRole('region', { name: 'Main room' })).not.toContainText(/Ana|Sam/);

  await panel.getByTestId('breakout-open').click();

  // Each guest moves into a room and sees a room name; the two rooms differ.
  for (const g of [a.page, s.page]) await expect(g.getByTestId('breakout-stage')).toBeVisible({ timeout: 30_000 });
  const roomA = await a.page.getByTestId('breakout-room-name').innerText();
  const roomS = await s.page.getByTestId('breakout-room-name').innerText();
  expect(new Set([roomA, roomS])).toEqual(new Set(['Design', 'Ops']));
  // Alone in their room: their own tile only (the other guest is in the other room).
  await expect(a.page.getByTestId('breakout-tile')).toHaveCount(1);
  await expect(a.page.getByText('Not recorded')).toBeVisible();
  // The host stays in the main room.
  await expect(host.getByTestId('breakout-stage')).toHaveCount(0);

  // Broadcast to every room.
  await panel.getByTestId('breakout-broadcast-input').fill('Five minutes left');
  await panel.getByTestId('breakout-broadcast-send').click();
  for (const g of [a.page, s.page]) await expect(g.getByTestId('breakout-broadcast')).toContainText('Five minutes left', { timeout: 15_000 });

  // Bring everyone back: the countdown shows in the rooms, then they return to the main room.
  await panel.getByTestId('breakout-bring-back').click();
  for (const g of [a.page, s.page]) await expect(g.getByTestId('breakout-closing')).toContainText('Everyone returns to the main room in', { timeout: 15_000 });
  for (const g of [a.page, s.page]) await expect(g.getByTestId('breakout-stage')).toHaveCount(0, { timeout: 90_000 });
  await expect(host.getByTestId('breakout-closing')).toHaveCount(0);

  await a.ctx.close();
  await s.ctx.close();
});
