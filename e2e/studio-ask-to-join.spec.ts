import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { E2E, E2E_PRODUCER, ensureProducerAccount, guestLeavesGreenRoom, hostEntersStudio, mongo, newPerson, resetSession } from './support/helpers';

/**
 * Ask to join and the studio waiting room (studio-ask-to-join; backend
 * services/askToJoin.ts, services/meetingLobby.ts; frontend
 * components/studio/askToJoin):
 *
 * 1. A signed-in stranger opens the studio address: no session details, an
 *    "Ask to join" button naming them. They ask and wait; the host gets the
 *    corner prompt "<name> wants to join", presses Let in, and the stranger
 *    goes through the green room into the studio as a guest, backstage.
 * 2. Deny: the stranger is told "The host didn't let you in", and a reload
 *    still says so (they cannot ask again for a while).
 * 3. Waiting room on: a guest by the link waits, the host lets them in from
 *    the same prompt, and they land in the studio.
 *
 * Two browser contexts each (host + stranger/guest). Uses the shared E2E
 * session and the E2E producer account as the stranger; the room is put back
 * to walk-in afterwards so other specs are unaffected.
 */

const SID = E2E.sessionId;
const strangerId = () => mongo(`const u=db.users.findOne({email:"${E2E_PRODUCER.email}"}); print(u?String(u._id):"")`);

function clearRoom(): void {
  const id = strangerId();
  mongo(`db.sessions.updateOne({_id:ObjectId("${SID}")},{$set:{"meetingRoom.locked":false,"meetingRoom.waitingRoom":false,"meetingRoom.askToJoin":true,waiting:[],askDenied:[],lobbyDenied:[]}${id ? `,$pull:{removed:ObjectId("${id}")}` : ''}})`);
}

test.beforeEach(() => { ensureProducerAccount(); resetSession(); clearRoom(); });
test.afterAll(() => { resetSession(); clearRoom(); });

async function strangerOpensStudio(page: Page): Promise<void> {
  await page.goto('/signin');
  await page.getByPlaceholder('you@example.com').fill(E2E_PRODUCER.email);
  await page.getByPlaceholder('Enter your password').fill(E2E_PRODUCER.password);
  await page.getByPlaceholder('Enter your password').press('Enter');
  await page.waitForURL((u) => !u.pathname.startsWith('/signin'), { timeout: 120_000 });
  await page.goto(`/studio/${SID}`);
  await expect(page.getByTestId('ask-idle')).toBeVisible({ timeout: 120_000 });
}

test('a stranger asks to join, the host lets them in, they land backstage as a guest', async ({ page, browser }) => {
  test.setTimeout(420_000);
  await hostEntersStudio(page);
  const s = await newPerson(browser);
  try {
    await strangerOpensStudio(s.page);
    const name = mongo(`print(db.sessions.findOne({_id:ObjectId("${SID}")}).name)`);
    await expect(s.page.getByText(`Asking as ${E2E_PRODUCER.name}`)).toBeVisible();
    // Nothing about the session before they are let in.
    if (name) await expect(s.page.locator('body')).not.toContainText(name);

    await s.page.getByTestId('ask-to-join').click();
    await expect(s.page.getByTestId('ask-waiting')).toContainText('Waiting for the host to let you in', { timeout: 30_000 });

    const prompt = page.getByTestId('join-request');
    await expect(prompt).toContainText(`${E2E_PRODUCER.name} wants to join`, { timeout: 30_000 });
    await expect(prompt).toContainText('Asked from the studio address');
    await prompt.getByTestId('join-request-let-in').click();
    await expect(prompt).toBeHidden({ timeout: 30_000 });

    await guestLeavesGreenRoom(s.page);
    const id = strangerId();
    expect(mongo(`const s=db.sessions.findOne({_id:ObjectId("${SID}")}); const c=(s.crew||[]).find(x=>String(x.userId)==="${id}"); print(c?c.role:"none")`)).toBe('guest');
    // Backstage: let in is never brought on stage.
    expect(mongo(`const s=db.sessions.findOne({_id:ObjectId("${SID}")}); print((s.stage||[]).some(x=>String(x.userId||x)==="${id}")?"on":"off")`)).toBe('off');
  } finally {
    await s.ctx.close();
  }
});

test('deny: the stranger is told, and cannot ask again for a while', async ({ page, browser }) => {
  test.setTimeout(300_000);
  await hostEntersStudio(page);
  const s = await newPerson(browser);
  try {
    await strangerOpensStudio(s.page);
    await s.page.getByTestId('ask-to-join').click();
    await expect(s.page.getByTestId('ask-waiting')).toBeVisible({ timeout: 30_000 });
    const prompt = page.getByTestId('join-request');
    await expect(prompt).toContainText(`${E2E_PRODUCER.name} wants to join`, { timeout: 30_000 });
    await prompt.getByTestId('join-request-deny').click();
    await expect(s.page.getByTestId('ask-denied')).toContainText('The host didn’t let you in', { timeout: 30_000 });
    await s.page.reload();
    await expect(s.page.getByTestId('ask-denied')).toBeVisible({ timeout: 60_000 });
    expect(mongo(`const s=db.sessions.findOne({_id:ObjectId("${SID}")}); print((s.crew||[]).some(x=>String(x.userId)==="${strangerId()}")?"seated":"out")`)).toBe('out');
  } finally {
    await s.ctx.close();
  }
});

test('waiting room on: a guest by the link waits, the host lets them in, they land in the studio', async ({ page, browser }) => {
  test.setTimeout(420_000);
  mongo(`db.sessions.updateOne({_id:ObjectId("${SID}")},{$set:{"meetingRoom.waitingRoom":true}})`);
  await hostEntersStudio(page);
  const g = await newPerson(browser);
  try {
    await g.page.goto(E2E.guestLink);
    await g.page.getByLabel('Your name').fill('Waiting Wendy', { timeout: 120_000 });
    await g.page.getByRole('button', { name: /Join now/i }).click();
    await expect(g.page.getByTestId('waiting-room')).toContainText('Waiting for the host to let you in', { timeout: 60_000 });

    const prompt = page.getByTestId('join-request');
    await expect(prompt).toContainText('Waiting Wendy wants to join', { timeout: 30_000 });
    await expect(prompt).toContainText('Came by the guest link');
    await prompt.getByTestId('join-request-let-in').click();

    await guestLeavesGreenRoom(g.page);
    expect(mongo(`const s=db.sessions.findOne({_id:ObjectId("${SID}")}); const c=(s.crew||[]).find(x=>x.name==="Waiting Wendy"); print(c?c.role:"none")`)).toBe('guest');
  } finally {
    await g.ctx.close();
  }
});
