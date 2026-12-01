import { test, expect, type Page } from './support/test';
import { RoomServiceClient, TrackSource } from 'livekit-server-sdk';
import { E2E, bringOn, guestJoins, hostEntersStudio, mongo, newPerson, resetSession, LIVEKIT_HTTP } from './support/helpers';

/**
 * What guests may do (backend services/guestPermissions.ts): the host's
 * "Guests can" switches in People, and what a guest then meets. Chat is also
 * tried past the guest's own screen, and the screen rule is read back from
 * the media server, so both are checked where they are enforced.
 */

const GUEST = 'Rules Guest';
const rooms = new RoomServiceClient(LIVEKIT_HTTP, process.env.LIVEKIT_API_KEY ?? 'devkey', process.env.LIVEKIT_API_SECRET ?? 'secret');

test.beforeEach(() => resetSession());
test.afterAll(() => resetSession());

const rule = (key: string) => mongo(`print(db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}).guestCan?.${key})`);

async function guestSourcesInRoom(): Promise<TrackSource[] | null> {
  const people = await rooms.listParticipants(E2E.sessionId);
  const guest = people.find((p) => p.name === GUEST);
  return guest ? guest.permission?.canPublishSources ?? [] : null;
}

async function switchOff(host: Page, label: string, key: string) {
  await host.getByRole('switch', { name: `Guests can ${label}` }).click();
  await expect.poll(() => rule(key)).toBe('false');
}

test('host turns off chat, unmuting and screen sharing for guests', async ({ page: host, browser }) => {
  await hostEntersStudio(host);
  const { ctx, page: guest } = await newPerson(browser);
  await guestJoins(guest, GUEST);
  await bringOn(host, GUEST);
  await host.getByRole('tab', { name: 'People' }).click();
  await expect(host.getByText('Guests can', { exact: true })).toBeVisible();
  // A guest never sees the switches.
  await guest.getByRole('tab', { name: 'People' }).click();
  await expect(guest.getByText('Guests can', { exact: true })).toHaveCount(0);

  // Chat: the guest reads but cannot write, and the server refuses a message sent anyway.
  await switchOff(host, 'send chat messages', 'chat');
  await guest.getByRole('tab', { name: 'Chat' }).click();
  await expect(guest.getByText('The host has turned off chat for guests. You can still read it.')).toBeVisible();
  const sneaky = `sneaky ${Date.now()}`;
  const fromHost = `host can still write ${Date.now()}`;
  await guest.getByPlaceholder('Message the studio').evaluate((el) => { el.closest('[hidden]')?.removeAttribute('hidden'); });
  await guest.getByPlaceholder('Message the studio').fill(sneaky);
  await guest.getByPlaceholder('Message the studio').press('Enter');
  await host.getByRole('tab', { name: 'Chat' }).click();
  await host.getByPlaceholder('Message the studio').fill(fromHost);
  await host.getByPlaceholder('Message the studio').press('Enter');
  await expect(guest.getByText(fromHost)).toBeVisible();
  expect(mongo(`print(db.chatmessages.countDocuments({message:"${sneaky}"}))`)).toBe('0');
  await guest.getByRole('tab', { name: 'Chat' }).click();

  // Unmute: once the host mutes the guest, the guest stays muted until asked to unmute.
  await host.getByRole('tab', { name: 'People' }).click();
  await switchOff(host, 'unmute themselves', 'unmute');
  await expect(host.getByText('Once muted, a guest stays muted until you ask them to unmute.')).toBeVisible();
  await host.getByRole('button', { name: /Mute everyone/ }).click();
  await expect(guest.getByTitle('Unmute your mic')).toBeVisible({ timeout: 15_000 });
  await guest.getByTitle('Unmute your mic').click();
  await expect(guest.getByText('The host is keeping guest mics muted. Raise your hand to ask to speak.')).toBeVisible();
  await expect(guest.getByTitle('Unmute your mic')).toBeVisible();
  await host.getByRole('button', { name: `Ask ${GUEST} to unmute` }).click();
  await expect(guest.getByText('The host asked you to unmute. Your mic button works again.')).toBeVisible({ timeout: 15_000 });
  await expect(host.getByRole('button', { name: `${GUEST} can unmute now` })).toBeDisabled();
  await guest.getByTitle('Unmute your mic').click();
  await expect(guest.getByTitle('Mute your mic')).toBeVisible();

  // Screen: the media server itself stops accepting a screen from the guest.
  expect(await guestSourcesInRoom()).toEqual([]);
  await switchOff(host, 'share their screen', 'screen');
  await expect.poll(guestSourcesInRoom, { timeout: 15_000 }).toEqual([TrackSource.CAMERA, TrackSource.MICROPHONE]);
  await guest.getByTitle('Share your screen').click();
  await expect(guest.getByText('The host has turned off screen sharing for guests.')).toBeVisible();

  // A guest who joins now gets the same limit in their join token.
  await guest.reload();
  await expect(guest.getByRole('tab', { name: 'People' })).toBeVisible({ timeout: 60_000 });
  await expect.poll(guestSourcesInRoom, { timeout: 30_000 }).toEqual([TrackSource.CAMERA, TrackSource.MICROPHONE]);

  // Back on: the guest may share again.
  await host.getByRole('switch', { name: 'Guests can share their screen' }).click();
  await expect.poll(guestSourcesInRoom, { timeout: 15_000 }).toEqual([]);
  await ctx.close();
});
