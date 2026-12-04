import crypto from 'node:crypto';
import { test, expect, type Page } from './support/test';
import { E2E, LIVEKIT_HTTP, guestJoins, hostEntersStudio, newPerson, resetSession } from './support/helpers';

/**
 * Breakout rooms with a host and three guests, each in a real browser of its
 * own (separate contexts, Chrome's fake camera and mic), tracker web-breakouts.
 * What the guests see is checked in the page; who can hear whom is checked
 * where it is decided, in LiveKit itself: each room's participant list (a
 * guest only receives audio from the room it is connected to).
 *
 * 1. Automatic split into two rooms with the 5 minute timer: everyone lands in
 *    the room they were assigned, each LiveKit room holds exactly its members,
 *    the main room keeps only the host, the timer counts down in the rooms,
 *    and when it runs out the 60 s countdown brings everyone back.
 * 2. Manual moves: the host moves people one by one (all three into one room,
 *    then one of them back out), opens, checks membership again, then Bring
 *    everyone back.
 *
 * Needs LiveKit reachable at E2E_LIVEKIT_WS with the dev key (devkey/secret,
 * or LIVEKIT_API_KEY/LIVEKIT_API_SECRET). Takes about nine minutes: the
 * shortest timer the host can pick is 5 minutes, and the test waits for it.
 */

const LK_KEY = process.env.LIVEKIT_API_KEY ?? 'devkey';
const LK_SECRET = process.env.LIVEKIT_API_SECRET ?? 'secret';
const GUESTS = ['Ana', 'Ben', 'Cy'] as const;
const HOST_NAME = 'E2E Test Host';

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
function adminToken(room: string): string {
  const now = Math.floor(Date.now() / 1000);
  const body = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ iss: LK_KEY, sub: 'e2e-admin', nbf: now - 10, exp: now + 600, video: { roomAdmin: true, room } })}`;
  return `${body}.${crypto.createHmac('sha256', LK_SECRET).update(body).digest('base64url')}`;
}

/** Display names of the people connected to one LiveKit room right now. */
async function members(room: string): Promise<string[]> {
  const r = await fetch(`${LIVEKIT_HTTP}/twirp/livekit.RoomService/ListParticipants`, {
    method: 'POST', headers: { Authorization: `Bearer ${adminToken(room)}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ room }),
  });
  if (r.status === 404) return [];
  const body = (await r.json()) as { participants?: Array<{ name?: string; identity: string; state?: string | number }> };
  return (body.participants ?? []).map((p) => p.name || p.identity).sort();
}

const breakoutRoom = (roomId: string) => `${E2E.sessionId}--breakout-${roomId}`;

async function expectMembers(room: string, names: string[]): Promise<void> {
  await expect.poll(() => members(room), { timeout: 45_000, message: `LiveKit room ${room}` }).toEqual([...names].sort());
}

async function openPanel(host: Page) {
  const panel = host.getByTestId('breakout-panel');
  if (!(await panel.isVisible())) {
    await host.getByTitle('More', { exact: true }).click();
    await host.getByRole('menuitem', { name: 'Breakout rooms' }).click();
  }
  await expect(panel).toBeVisible();
  return panel;
}

/** Room each guest says they are in (the stage header), by guest name. */
async function roomsOfGuests(pages: Record<string, Page>): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const [name, page] of Object.entries(pages)) out[name] = await page.getByTestId('breakout-room-name').innerText();
  return out;
}

test.beforeEach(() => resetSession());
test.afterAll(() => resetSession());

test('three guests split into rooms, timer and manual moves, LiveKit membership checked', async ({ page: host, browser }) => {
  test.setTimeout(20 * 60_000);
  await hostEntersStudio(host);
  const people = await Promise.all(GUESTS.map(() => newPerson(browser)));
  const pages: Record<string, Page> = {};
  for (let i = 0; i < GUESTS.length; i++) {
    await guestJoins(people[i].page, GUESTS[i]);
    pages[GUESTS[i]] = people[i].page;
  }
  await expectMembers(E2E.sessionId, [HOST_NAME, ...GUESTS]);

  // Part 1: two rooms, 5 minute timer, automatic split.
  const panel = await openPanel(host);
  await panel.getByRole('textbox', { name: 'Name of room 1' }).fill('Design');
  await panel.getByRole('textbox', { name: 'Name of room 2' }).fill('Ops');
  await panel.getByRole('combobox', { name: 'Timer' }).selectOption('5');
  await panel.getByTestId('breakout-save').click();
  await panel.getByTestId('breakout-auto').click();
  const board = panel.getByTestId('breakout-board');
  await expect(board.getByRole('region', { name: 'Main room' })).not.toContainText(/Ana|Ben|Cy/, { timeout: 15_000 });
  await panel.getByTestId('breakout-open').click();

  for (const g of GUESTS) await expect(pages[g].getByTestId('breakout-stage')).toBeVisible({ timeout: 60_000 });
  const where = await roomsOfGuests(pages);
  const inRoom = (room: string) => GUESTS.filter((g) => where[g] === room);
  expect(new Set(Object.values(where))).toEqual(new Set(['Design', 'Ops']));
  expect(inRoom('Design').length + inRoom('Ops').length).toBe(3);
  expect(Math.abs(inRoom('Design').length - inRoom('Ops').length)).toBe(1); // an even split of three

  // Who hears whom: each LiveKit room holds exactly its members; the main room only the host.
  await expectMembers(breakoutRoom('r1'), inRoom('Design'));
  await expectMembers(breakoutRoom('r2'), inRoom('Ops'));
  await expectMembers(E2E.sessionId, [HOST_NAME]);
  // And each guest's own screen shows the people of their room only.
  for (const g of GUESTS) await expect(pages[g].getByTestId('breakout-tile')).toHaveCount(inRoom(where[g]).length, { timeout: 30_000 });
  await expect(host.getByTestId('breakout-stage')).toHaveCount(0);

  // The timer runs in every room; when it ends, the 60 s countdown, then everyone is back.
  for (const g of GUESTS) await expect(pages[g].getByTestId('breakout-timer')).toHaveText(/^[45]:\d\d left$/, { timeout: 15_000 });
  for (const g of GUESTS) await expect(pages[g].getByTestId('breakout-closing')).toContainText('Everyone returns to the main room in', { timeout: 6 * 60_000 });
  for (const g of GUESTS) await expect(pages[g].getByTestId('breakout-stage')).toHaveCount(0, { timeout: 120_000 });
  await expectMembers(E2E.sessionId, [HOST_NAME, ...GUESTS]);
  await expectMembers(breakoutRoom('r1'), []);
  await expectMembers(breakoutRoom('r2'), []);

  // Part 2: manual moves. All three into Ops, then Ben back to Design.
  const panel2 = await openPanel(host);
  await panel2.getByRole('textbox', { name: 'Name of room 1' }).fill('Design');
  await panel2.getByRole('textbox', { name: 'Name of room 2' }).fill('Ops');
  await panel2.getByTestId('breakout-save').click();
  const board2 = panel2.getByTestId('breakout-board');
  for (const g of GUESTS) {
    await board2.getByRole('combobox', { name: `Move ${g}` }).selectOption({ label: 'Ops' });
    await expect(board2.getByRole('region', { name: 'Ops' })).toContainText(g, { timeout: 15_000 });
  }
  await board2.getByRole('combobox', { name: 'Move Ben' }).selectOption({ label: 'Design' });
  await expect(board2.getByRole('region', { name: 'Design' })).toContainText('Ben', { timeout: 15_000 });
  await expect(board2.getByRole('region', { name: 'Main room' })).not.toContainText(/Ana|Ben|Cy/);
  await panel2.getByTestId('breakout-open').click();

  for (const g of GUESTS) await expect(pages[g].getByTestId('breakout-stage')).toBeVisible({ timeout: 60_000 });
  expect(await roomsOfGuests(pages)).toEqual({ Ana: 'Ops', Ben: 'Design', Cy: 'Ops' });
  await expectMembers(breakoutRoom('r1'), ['Ben']);
  await expectMembers(breakoutRoom('r2'), ['Ana', 'Cy']);
  await expectMembers(E2E.sessionId, [HOST_NAME]);
  await expect(pages.Ben.getByTestId('breakout-tile')).toHaveCount(1);
  await expect(pages.Ana.getByTestId('breakout-tile')).toHaveCount(2);
  await expect(pages.Ana.getByTestId('breakout-timer')).toHaveCount(0); // no timer this time

  // Call everyone back by hand.
  await (await openPanel(host)).getByTestId('breakout-bring-back').click();
  for (const g of GUESTS) await expect(pages[g].getByTestId('breakout-closing')).toContainText('Everyone returns to the main room in', { timeout: 15_000 });
  for (const g of GUESTS) await expect(pages[g].getByTestId('breakout-stage')).toHaveCount(0, { timeout: 120_000 });
  await expectMembers(E2E.sessionId, [HOST_NAME, ...GUESTS]);
  await expectMembers(breakoutRoom('r1'), []);
  await expectMembers(breakoutRoom('r2'), []);

  for (const p of people) await p.ctx.close();
});
