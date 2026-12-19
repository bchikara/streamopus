import { test, expect } from './support/test';
import { E2E, bringOn, guestJoins, hostEntersStudio, mongo, newPerson, resetSession } from './support/helpers';

/**
 * Rehearsal and the host's attendee controls (tracker web-practice-session,
 * web-attendee-controls; backend socket/handlers/attendeeHandlers.ts):
 * a rehearsal everyone sees, no take while it is not recorded, Go live from it;
 * the raised-hand queue with Bring on stage and Lower; Mute all with
 * "Host must allow unmute"; Spotlight (read back from the room metadata the
 * stream renderer uses); Presenter; one-click Backstage from People.
 * Not run by the agent that wrote it: run it on its own with the stack up.
 */

const GUEST = 'Rehearsal Guest';
const session = (field: string) => mongo(`print(JSON.stringify(db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}).${field} ?? null))`);
const clearControls = () => mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$unset:{rehearsal:1,rehearsalTakeIds:1,hands:1,presenters:1},$set:{spotlight:null}})`);

test.beforeEach(() => { resetSession(); clearControls(); });
test.afterAll(() => { resetSession(); clearControls(); });

test('rehearsal: everyone sees it, nothing is recorded, ends cleanly', async ({ page: host, browser }) => {
  await hostEntersStudio(host);
  const { ctx, page: guest } = await newPerson(browser);
  await guestJoins(guest, GUEST);
  await bringOn(host, GUEST);

  await host.getByRole('button', { name: 'Rehearse' }).click();
  await host.getByTestId('rehearsal-start').click();
  await expect(host.getByTestId('rehearsal-bar')).toContainText('Rehearsal · not live');
  await expect(host.getByTestId('rehearsal-bar')).toContainText('Nothing is streamed or recorded.');
  await expect(guest.getByTestId('rehearsal-bar')).toContainText('Rehearsal · not live');
  await expect.poll(() => session('rehearsal?.on')).toBe('true');

  // Record is refused while the rehearsal is not recorded.
  await host.getByRole('button', { name: /^Record/ }).first().click();
  await expect(host.getByText(/This rehearsal is not recorded/)).toBeVisible({ timeout: 15_000 });
  expect(session('recordingActive')).toBe('false');

  // A late joiner sees it too (stage state on join).
  await guest.reload();
  await expect(guest.getByTestId('rehearsal-bar')).toContainText('Rehearsal · not live', { timeout: 60_000 });

  await host.getByRole('button', { name: 'End rehearsal' }).click();
  await expect(host.getByTestId('rehearsal-bar')).toHaveCount(0);
  await expect(guest.getByTestId('rehearsal-bar')).toHaveCount(0);
  await ctx.close();
});

test('rehearsal: Go live opens the stream panel in the same room', async ({ page: host }) => {
  await hostEntersStudio(host);
  await host.getByRole('button', { name: 'Rehearse' }).click();
  await host.getByTestId('rehearsal-start').click();
  await host.getByTestId('rehearsal-go-live').click();
  await expect(host.getByRole('dialog')).toBeVisible();
  expect(host.url()).toContain('/studio/');
});

test('hands queue, bring on stage, mute all with host must allow unmute', async ({ page: host, browser }) => {
  await hostEntersStudio(host);
  const { ctx, page: guest } = await newPerson(browser);
  await guestJoins(guest, GUEST);

  await guest.getByRole('button', { name: /Raise hand/ }).click();
  await host.getByRole('tab', { name: 'People' }).click();
  const queue = host.getByTestId('hand-queue');
  await expect(queue).toContainText(GUEST);
  await expect.poll(() => session('hands?.length')).toBe('1');

  await queue.getByRole('button', { name: 'Bring on stage' }).click();
  await expect.poll(() => session('stage?.length')).toBe('1');
  await expect(queue).toHaveCount(0);
  await expect(guest.getByRole('button', { name: /Raise hand/ })).toBeVisible();

  await host.getByRole('switch', { name: 'Host must allow unmute' }).click();
  await expect.poll(() => session('guestCan?.unmute')).toBe('false');
  await host.getByTestId('mute-all').click();
  await expect(guest.getByTitle('Unmute your mic')).toBeVisible({ timeout: 15_000 });
  await guest.getByTitle('Unmute your mic').click();
  await expect(guest.getByText('The host is keeping guest mics muted. Raise your hand to ask to speak.')).toBeVisible();

  // Lower a hand from the queue: the guest's own button follows.
  await guest.getByRole('button', { name: /Raise hand/ }).click();
  await expect(queue).toContainText(GUEST);
  await queue.getByRole('button', { name: `Lower ${GUEST}'s hand` }).click();
  await expect(guest.getByRole('button', { name: /Raise hand/ })).toBeVisible({ timeout: 15_000 });
  await ctx.close();
});

test('spotlight, presenter and one-click backstage from People', async ({ page: host, browser }) => {
  await hostEntersStudio(host);
  const { ctx, page: guest } = await newPerson(browser);
  await guestJoins(guest, GUEST);
  await bringOn(host, GUEST);
  await host.getByRole('tab', { name: 'People' }).click();

  const row = host.getByRole('listitem').filter({ hasText: GUEST });
  await row.getByTestId('person-controls').click();
  await host.getByRole('menuitem', { name: /Spotlight/ }).click();
  await expect.poll(() => session('spotlight')).not.toBe('null');

  await row.getByTestId('person-controls').click();
  await host.getByRole('menuitem', { name: /Make presenter/ }).click();
  await expect.poll(() => session('presenters?.length')).toBe('1');
  await expect(guest.getByText('You’re a presenter now. You can share your screen.')).toBeVisible({ timeout: 15_000 });

  await row.getByTestId('person-stage-toggle').click();
  await expect.poll(() => session('stage?.length')).toBe('0');
  await expect(row.getByTestId('person-stage-toggle')).toContainText('Bring on');
  await ctx.close();
});
