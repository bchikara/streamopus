import { test, expect, type Page } from './support/test';
import { RoomServiceClient } from 'livekit-server-sdk';
import { E2E, bringOn, guestJoins, hostEntersStudio, mongo, newPerson, resetSession, LIVEKIT_HTTP } from './support/helpers';

/**
 * Guests get only what they need (tracker studio-guest-data-polish, backend
 * services/stageView.ts): a guest's 'stage-state' has no scene list, no Show
 * panel text, and no one else's talk partner; the LiveKit room metadata
 * (readable by every participant) names nobody's talk partner either.
 * And a guest who rejoins on another device gets their seat back in one click
 * (backend utils/seatHandoff.ts, socket stage:take-seat).
 */

interface Seen { talks: Array<{ by: string; with: string }>; scene: { scenes: unknown[]; setupName: string; pending?: boolean } | null; mayUnmute: string[]; show: { ticker: { text: string } } }

const rooms = new RoomServiceClient(LIVEKIT_HTTP, process.env.LIVEKIT_API_KEY ?? 'devkey', process.env.LIVEKIT_API_SECRET ?? 'secret');

/** Lets the test read the socket (contexts/SocketContext.tsx exposeForTests). */
const withSocketHook = (page: Page) => page.addInitScript(() => { try { localStorage.setItem('cue:e2e-hooks', '1'); } catch { /* no storage */ } });

/** Asks the server for this page's own copy of the stage state, as its socket receives it. */
async function stageAsSeenBy(page: Page): Promise<Seen> {
  return page.evaluate((sessionId) => new Promise<Seen>((resolve) => {
    const s = (window as unknown as { __cueSocket: { once: (e: string, f: (x: Seen) => void) => void; emit: (e: string, p: unknown) => void } }).__cueSocket;
    s.once('stage-state', resolve);
    s.emit('stage:get', { sessionId });
  }), E2E.sessionId);
}

const userIdOf = (name: string) => mongo(`print(String(db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}).crew.filter(c=>c.name==="${name}").slice(-1)[0]?.userId || ""))`);
const stageIds = () => mongo(`print(JSON.stringify((db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}).stage||[]).map(String)))`);

test.beforeEach(() => resetSession());
test.afterAll(() => resetSession());

test('a guest socket receives no scene list, Show panel text or other people\'s talks', async ({ page: host, browser }) => {
  test.setTimeout(300_000);
  await hostEntersStudio(host);
  // Show panel text that is saved but not on air.
  mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{'show.ticker':{on:false,text:'Draft ticker e2e'}}})`);

  const { ctx: samCtx, page: sam } = await newPerson(browser);
  await withSocketHook(sam);
  await guestJoins(sam, 'Data Sam');
  await bringOn(host, 'Data Sam');
  const { ctx: anaCtx, page: ana } = await newPerson(browser);
  await withSocketHook(ana);
  await guestJoins(ana, 'Data Ana');

  // The host talks privately with Ana, backstage.
  await host.getByRole('listitem', { name: 'Data Ana, backstage' }).getByRole('button', { name: /^Talk$/ }).click({ timeout: 60_000 });
  await expect(host.getByText('Talking privately with Data Ana')).toBeVisible({ timeout: 15_000 });
  const anaId = userIdOf('Data Ana');

  const seenBySam = await stageAsSeenBy(sam);
  expect(seenBySam.talks.length).toBe(1);
  expect(seenBySam.talks[0].with).toBe('');
  expect(JSON.stringify(seenBySam)).not.toContain(anaId);
  expect(JSON.stringify(seenBySam)).not.toContain('Draft ticker e2e');
  if (seenBySam.scene) {
    expect(seenBySam.scene.scenes).toEqual([]);
    expect(seenBySam.scene.setupName).toBe('');
    expect(seenBySam.scene.pending).toBeFalsy();
  }

  // Ana is in the talk: she sees it in full, so her studio can say who is talking to her.
  const seenByAna = await stageAsSeenBy(ana);
  expect(seenByAna.talks.some((t) => t.with === anaId)).toBe(true);
  await expect(ana.getByText(/Talking privately with/)).toBeVisible({ timeout: 15_000 });

  // The room metadata is readable by every participant: who is off air, never with whom.
  const [room] = await rooms.listRooms([E2E.sessionId]);
  const meta = JSON.parse(room?.metadata || '{}') as { talks?: Array<{ by: string; with: string }>; show?: { ticker?: { text?: string } } };
  expect((meta.talks ?? []).every((t) => t.with === '')).toBe(true);
  expect(room?.metadata ?? '').not.toContain(anaId);
  expect(meta.show?.ticker?.text ?? '').toBe('');

  await host.getByRole('button', { name: 'End talk' }).first().click();
  await anaCtx.close();
  await samCtx.close();
});

test('a guest who rejoins on another device gets their seat back', async ({ page: host, browser }) => {
  test.setTimeout(300_000);
  await hostEntersStudio(host);
  const first = await newPerson(browser);
  await guestJoins(first.page, 'Seat Sam');
  await bringOn(host, 'Seat Sam');
  const oldId = userIdOf('Seat Sam');
  await expect.poll(stageIds, { timeout: 15_000 }).toContain(oldId);
  // The first device is gone (closed laptop); the seat stays, empty.
  await first.ctx.close();

  // The same person on a second device: a new guest account with the same name, backstage.
  const second = await newPerson(browser);
  await guestJoins(second.page, 'Seat Sam');
  const card = host.getByRole('listitem', { name: 'Seat Sam, backstage' });
  await expect(card.getByText('Seat Sam rejoined from another device. Their seat on stage is empty.')).toBeVisible({ timeout: 60_000 });
  await card.getByTestId('backstage-take-seat').click();

  const newId = userIdOf('Seat Sam');
  expect(newId).not.toBe(oldId);
  await expect.poll(stageIds, { timeout: 15_000 }).toContain(newId);
  expect(JSON.parse(stageIds()) as string[]).not.toContain(oldId);
  await expect(card).toHaveCount(0, { timeout: 15_000 });
  await second.ctx.close();
});
