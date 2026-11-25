import { RoomServiceClient, TrackSource } from 'livekit-server-sdk';
import { test, expect, type Page } from './support/test';
import { E2E, E2E_PRODUCER, ensureProducerAccount, guestLeavesGreenRoom, hostEntersStudio, mongo, newPerson, resetSession } from './support/helpers';

/**
 * The host changes a person's seat mid-session (backend services/roleChange.ts,
 * frontend components/studio/roles/): a signed-in account that came in through
 * the guest link is made producer (off stage, no camera, push-to-talk), the
 * change is refused while recording, and the host makes them a guest again.
 */

const API = process.env.E2E_API_URL ?? 'https://localhost:8000';
const rooms = () => new RoomServiceClient(process.env.LIVEKIT_HTTP_URL ?? 'http://localhost:7880', process.env.LIVEKIT_API_KEY ?? 'devkey', process.env.LIVEKIT_API_SECRET ?? 'secret');
const producerId = (): string => mongo(`print(String(db.users.findOne({email:"${E2E_PRODUCER.email}"})._id))`);
const crewRole = (id: string): string => mongo(`const c=(db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}).crew||[]).find(x=>String(x.userId)==="${id}"); print(c ? c.role : "none")`);
const onStage = (id: string): string => mongo(`print((db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}).stage||[]).map(String).includes("${id}"))`);

/** The real producer account, signed in, entering through the guest link. */
async function accountJoinsAsGuest(page: Page): Promise<void> {
  ensureProducerAccount();
  await page.goto(`/signin?redirect=${encodeURIComponent(E2E.guestLink)}`);
  await page.getByPlaceholder('you@example.com').fill(E2E_PRODUCER.email, { timeout: 120_000 });
  await page.getByPlaceholder('Enter your password').fill(E2E_PRODUCER.password);
  await page.getByPlaceholder('Enter your password').press('Enter');
  await page.waitForURL((u) => u.pathname.startsWith('/join/'), { timeout: 120_000 });
  await page.getByRole('button', { name: new RegExp(`^(Continue as ${E2E_PRODUCER.name}|Join now)`) }).first().click({ timeout: 120_000 });
  await guestLeavesGreenRoom(page);
}

async function openRoleMenu(host: Page): Promise<void> {
  await host.getByRole('button', { name: `Role for ${E2E_PRODUCER.name}` }).click({ timeout: 60_000 });
}

test.beforeEach(() => resetSession());
test.afterAll(() => resetSession());

test('host makes a signed-in guest a producer, is refused while recording, and makes them a guest again', async ({ page: host, browser }) => {
  test.setTimeout(480_000);
  await hostEntersStudio(host);
  const p = await newPerson(browser);
  await accountJoinsAsGuest(p.page);
  const pid = producerId();
  expect(crewRole(pid)).toBe('guest');

  await host.getByRole('tab', { name: 'People' }).first().click();
  await openRoleMenu(host);
  await host.getByRole('menuitem', { name: /Make producer/ }).click();

  // Their tab reloads into the producer studio: the notice, push-to-talk, no camera, off stage.
  await expect.poll(() => crewRole(pid), { timeout: 30_000 }).toBe('producer');
  await expect(p.page.getByTestId('role-notice')).toContainText('The host made you a producer', { timeout: 120_000 });
  await expect(p.page.getByTestId('producer-talk')).toBeVisible({ timeout: 120_000 });
  await expect(p.page.getByRole('button', { name: /Turn (on|off) your camera/ })).toHaveCount(0);
  expect(onStage(pid)).toBe('false');
  await expect.poll(async () => {
    const me = (await rooms().listParticipants(E2E.sessionId)).find((x) => x.identity === pid);
    return me ? me.tracks.filter((t) => t.source !== TrackSource.MICROPHONE).length : -1;
  }, { timeout: 60_000 }).toBe(0);
  await expect(host.getByTestId('people-not-recorded')).toContainText(E2E_PRODUCER.name, { timeout: 60_000 });

  // While recording the menu item is off with the reason, and the server refuses too.
  await host.getByRole('button', { name: /^Record$/ }).click();
  await expect.poll(() => mongo(`print(db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}).recordingActive)`), { timeout: 30_000 }).toBe('true');
  await openRoleMenu(host);
  const makeGuest = host.getByRole('menuitem', { name: /Make guest/ });
  await expect(makeGuest).toBeDisabled();
  await expect(makeGuest).toContainText('Stop the recording to change roles');
  const refused = await host.request.post(`${API}/api/sessions/${E2E.sessionId}/roles`, { data: { userId: pid, role: 'guest' } });
  expect(refused.status()).toBe(409);
  expect((await refused.json()) as { message?: string }).toMatchObject({ message: 'Roles can’t change while recording. Stop the recording first.' });
  expect(crewRole(pid)).toBe('producer');
  await host.keyboard.press('Escape');
  await host.getByRole('button', { name: /Stop/ }).first().click();
  await expect.poll(() => mongo(`print(db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}).recordingActive)`), { timeout: 60_000 }).toBe('false');

  // Back to guest: backstage, with the notice.
  await openRoleMenu(host);
  await host.getByRole('menuitem', { name: /Make guest/ }).click();
  await expect.poll(() => crewRole(pid), { timeout: 30_000 }).toBe('guest');
  await expect(p.page.getByTestId('role-notice')).toContainText('The host made you a guest', { timeout: 180_000 });
  await expect(p.page.getByTestId('producer-talk')).toHaveCount(0);
  expect(onStage(pid)).toBe('false');
  await p.ctx.close();
});
