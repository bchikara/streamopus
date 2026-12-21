import { test, expect } from './support/test';
import { E2E, bringOn, guestJoins, hostEntersStudio, mongo, newPerson, resetSession, savedTracks } from './support/helpers';

/**
 * End leaves promptly (owner P0 2026-12-20). The host presses End while a take
 * is still recording: "Ending the session" replaces the studio at once and the
 * page leaves the studio within 3 s (frontend lib/studio/endFlow.ts); the guest
 * is told the host ended the show without waiting for the server to stop the
 * streams and recordings (backend sessionHandlers end-session announces first);
 * the host's own take, stopped by End itself, is still saved.
 */

const since = { at: 0 };
test.beforeEach(() => { resetSession(); since.at = Date.now(); });
test.afterEach(() => {
  mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{status:"scheduled"},$unset:{endedAt:1,startedAt:1}})`);
  resetSession();
});

test('host ends mid-take: leaves within 3 s, the guest sees the end, the take is saved', async ({ page: host, browser }) => {
  await hostEntersStudio(host);
  const { ctx, page: guest } = await newPerson(browser);
  await guestJoins(guest, 'E2E Guest');
  await bringOn(host, 'E2E Guest');

  await host.getByRole('button', { name: /^Record$/ }).click();
  await expect(host.getByText(/Recording (· )?\d+:\d\d/)).toBeVisible({ timeout: 30_000 });
  await host.waitForTimeout(6_000);

  // End for everyone without pressing Stop first.
  await host.getByTitle('Leave or end the session').click();
  await host.getByRole('menuitem', { name: /End for everyone/ }).click();
  const confirm = host.getByRole('button', { name: /^End (stream and )?session$/ });
  await expect(confirm).toBeVisible();
  const pressed = Date.now();
  await confirm.click();
  // "Ending the session" shows at once, unless the recap has already replaced it.
  await expect.poll(async () => !new URL(host.url()).pathname.startsWith('/studio/') || host.getByTestId('session-ending').isVisible(), { timeout: 1_000 }).toBe(true);
  await host.waitForURL((u) => !u.pathname.startsWith('/studio/'), { timeout: 3_000 });
  const left = Date.now() - pressed;
  test.info().annotations.push({ type: 'host-left-ms', description: String(left) });
  expect(left).toBeLessThan(3_000);
  expect(new URL(host.url()).pathname).toBe(`/dashboard/recap/${E2E.sessionId}`);

  // The guest is told promptly and is not asked to wait for a reconnecting host.
  await expect(guest.getByTestId('show-ended')).toBeVisible({ timeout: 5_000 });
  await expect(guest.getByText('The host ended the show.')).toBeVisible();
  await expect(guest.getByTestId('host-away')).toHaveCount(0);

  // Nothing rejoins: the host stays on the recap, never back in the room.
  await host.waitForTimeout(4_000);
  expect(new URL(host.url()).pathname).toBe(`/dashboard/recap/${E2E.sessionId}`);

  // The take is still saved: every recording settles on the recap.
  await expect(host.getByTestId('recap-safety')).toHaveText('Every recording is safe.', { timeout: 180_000 });
  const rid = mongo(`const r=db.recordings.find({sessionId:ObjectId("${E2E.sessionId}"),createdAt:{$gt:new Date(${since.at})}}).sort({createdAt:-1}).limit(1).toArray()[0]; print(r ? String(r._id) : "")`);
  expect(rid).not.toBe('');
  // Nothing of the tail is lost: the host recorded at least 6 s before End, the guest until the room ended.
  const { tracks } = await savedTracks(since.at);
  const camera = (name: string) => tracks.find((t) => t.name === name && t.type === 'video')?.duration ?? 0;
  expect(camera('E2E Test Host'), JSON.stringify(tracks)).toBeGreaterThan(6);
  expect(camera('E2E Guest'), JSON.stringify(tracks)).toBeGreaterThan(5);
  const status = mongo(`print(db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}).status)`);
  expect(status).toBe('ended');
  await ctx.close();
});
