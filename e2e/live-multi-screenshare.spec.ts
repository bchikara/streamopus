import { test, expect } from './support/test';
import { RoomServiceClient, TrackSource } from 'livekit-server-sdk';
import { E2E, hostEntersStudio, LIVEKIT_HTTP, mongo, resetSession, savedTracks } from './support/helpers';

/**
 * Several screens at once (live-multi-screenshare, frontend lib/streaming/extraScreens.ts):
 * the host shares a screen, then "Another screen"; the media server has two screen
 * tracks from the host (the ordinary one and `screen:2`); a take records each as its
 * own track ("(screen)" and "(screen 2)"); Stop share ends both.
 * Chrome's fake media UI answers the screen picker by itself.
 */

const rooms = new RoomServiceClient(LIVEKIT_HTTP, process.env.LIVEKIT_API_KEY ?? 'devkey', process.env.LIVEKIT_API_SECRET ?? 'secret');

async function hostScreens(): Promise<string[]> {
  const people = await rooms.listParticipants(E2E.sessionId);
  return people.flatMap((p) => p.tracks.filter((t) => t.source === TrackSource.SCREEN_SHARE).map((t) => t.name || '(default)')).sort();
}

test.beforeEach(() => resetSession());
test.afterAll(() => resetSession());

test('two screens at once: two room tracks, two recorded tracks', async ({ page: host }) => {
  test.setTimeout(400_000);
  await hostEntersStudio(host);
  await host.getByTitle('Share your screen').click();
  await expect(host.getByTitle('Share one more screen or window at the same time')).toBeVisible({ timeout: 30_000 });
  await host.getByTitle('Share one more screen or window at the same time').click();
  await expect.poll(hostScreens, { timeout: 30_000 }).toHaveLength(2);
  expect((await hostScreens()).some((n) => n === 'screen:2')).toBe(true);

  const started = Date.now();
  await host.getByRole('button', { name: /^Record$/ }).click();
  await expect(host.getByText(/Recording (· )?\d+:\d\d/)).toBeVisible({ timeout: 30_000 });
  await host.waitForTimeout(8000);
  await host.getByRole('button', { name: /^Stop/ }).first().click();
  const { status } = await savedTracks(started, 240_000);
  expect(status).toBe('ready');
  const names = mongo(`const r=db.recordings.find({sessionId:ObjectId("${E2E.sessionId}"),createdAt:{$gt:new Date(${started})}}).sort({createdAt:-1}).limit(1).toArray()[0]; print(db.tracks.find({recordingId:r._id}).toArray().map(t=>t.sourceName).sort().join("|"))`);
  expect(names, names).toMatch(/\(screen\)/);
  expect(names, names).toMatch(/\(screen 2\)/);

  await host.getByTitle('Stop sharing your screen').click();
  await expect.poll(hostScreens, { timeout: 30_000 }).toHaveLength(0);
});
