import { test, expect } from './support/test';
import { E2E, guestJoins, hostEntersStudio, mongo, newPerson, resetSession } from './support/helpers';

/**
 * Backstage chat: the host deletes a guest's message for everyone (inline
 * "Delete for everyone?" on the message, no dialog), the guest's list loses
 * it at once, a reload does not bring it back, and the show's activity log
 * has one line naming who deleted whose message (never the text). A guest
 * has no delete on someone else's message.
 */

const GUEST = 'Chat Guest';

test.beforeEach(() => resetSession());
test.afterAll(() => resetSession());

test('host deletes a guest message for everyone and it is logged', async ({ page: host, browser }) => {
  await hostEntersStudio(host);
  const { ctx, page: guest } = await newPerson(browser);
  await guestJoins(guest, GUEST);

  const text = `delete me ${Date.now()}`;
  const fromHost = `host line ${Date.now()}`;
  await guest.getByRole('tab', { name: 'Chat' }).click();
  await guest.getByPlaceholder('Message the studio').fill(text);
  await guest.getByPlaceholder('Message the studio').press('Enter');
  await host.getByRole('tab', { name: 'Chat' }).click();
  await host.getByPlaceholder('Message the studio').fill(fromHost);
  await host.getByPlaceholder('Message the studio').press('Enter');
  await expect(host.getByText(text)).toBeVisible();
  await expect(guest.getByText(fromHost)).toBeVisible();

  // The guest cannot delete the host's message.
  await expect(guest.getByRole('button', { name: /Delete message from/ })).toHaveCount(0);

  const before = Number(mongo(`print(db.activities.countDocuments({action:"live.chat_deleted","target.id":"${E2E.sessionId}"}))`));
  await host.getByText(text).hover();
  await host.getByRole('button', { name: `Delete message from ${GUEST}` }).click();
  await expect(host.getByRole('group', { name: 'Delete for everyone?' })).toBeVisible();
  await host.getByTestId('chat-delete-confirm').click();

  await expect(host.getByText(text)).toHaveCount(0);
  await expect(guest.getByText(text)).toHaveCount(0);
  expect(mongo(`print(db.chatmessages.findOne({message:"${text}"}).isDeleted)`)).toBe('true');
  await expect.poll(() => Number(mongo(`print(db.activities.countDocuments({action:"live.chat_deleted","target.id":"${E2E.sessionId}"}))`))).toBe(before + 1);
  const detail = mongo(`print(db.activities.find({action:"live.chat_deleted","target.id":"${E2E.sessionId}"}).sort({at:-1}).limit(1).toArray()[0].detail)`);
  expect(detail).toBe(`A message from ${GUEST}`);

  // Gone after a reload too (the guest is back in the studio by itself, as in guest-rules.spec.ts).
  await guest.reload();
  await expect(guest.getByRole('tab', { name: 'People' })).toBeVisible({ timeout: 120_000 });
  await guest.getByRole('tab', { name: 'Chat' }).click();
  await expect(guest.getByText(fromHost)).toBeVisible();
  await expect(guest.getByText(text)).toHaveCount(0);
  await ctx.close();
});
