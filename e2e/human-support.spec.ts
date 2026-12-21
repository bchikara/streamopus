import fs from 'node:fs';
import path from 'node:path';
import { test, expect, type Page } from './support/test';
import { E2E, E2E_PRODUCER, mongo, newPerson, signIn, API_URL } from './support/helpers';

/**
 * Fast human support, no bot wall (prod-human-support): the creator opens
 * "Talk to a person" from the app bar in one click, writes, and is told when
 * to expect a reply. A person on the support team (E2E_PRODUCER, listed in
 * the backend's SUPPORT_STAFF_IDS) sees the conversation overdue (its clock is
 * moved back past the promise), the reply-time summary, replies, and then
 * sees the first response time. The creator sees the reply with how long it
 * took, and the reply email lands in the outbox (the existing support_reply
 * kind) at the account's own address: a signed-in creator is never asked for
 * an email.
 *
 * Needs the backend with EMAIL_MODE=outbox (E2E_OUTBOX_DIR = its outbox) and
 * SUPPORT_STAFF_IDS naming the E2E producer account.
 */

const OUTBOX = process.env.E2E_OUTBOX_DIR ?? path.resolve(__dirname, '../backend/.outbox');

interface Mail { to: string; subject: string; text?: string; kind?: string }
function outbox(to: string): Mail[] {
  if (!fs.existsSync(OUTBOX)) return [];
  return fs.readdirSync(OUTBOX).filter((f) => f.endsWith('.json')).sort()
    .map((f) => JSON.parse(fs.readFileSync(path.join(OUTBOX, f), 'utf8')) as Mail)
    .filter((m) => m.to.toLowerCase() === to.toLowerCase());
}

async function api(page: Page, url: string): Promise<Record<string, unknown>> {
  return page.evaluate(async ({ url, api }) => {
    const r = await fetch(`${api}${url}`, { credentials: 'include', headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } });
    return r.json() as Promise<Record<string, unknown>>;
  }, { url, api: API_URL });
}

test('a creator talks to a person: expected reply time, staff reply, email, reply time shown', async ({ page, browser }) => {
  test.setTimeout(300_000);
  await signIn(page);
  await page.goto('/dashboard');
  const stamp = Date.now();
  const message = `My export is stuck at 90% (${stamp})`;
  // Signed in: no email field, the reply goes to the account's own address (outbox mode only writes files).
  const replyTo = E2E.email;
  const mailedBefore = outbox(replyTo).filter((m) => m.kind === 'support_reply').length;
  // A fresh conversation: an earlier run's thread for this account would be continued otherwise.
  mongo(`db.supportthreads.deleteMany({userId:db.users.findOne({email:"${E2E.email}"})._id})`);
  const answer = `Hi! A person here (${stamp}): the export restarts from 90% if you press Try again. Sorry for the wait.`;

  // One click from the app bar, no bot in front.
  await page.getByTestId('appbar-talk-to-person').click();
  const panel = page.getByRole('dialog', { name: 'Talk to a person' });
  await expect(panel).toBeVisible();
  await expect(panel.getByText('A real person on the Cue team reads every message, never a bot.', { exact: false })).toBeVisible();
  await panel.getByLabel('Your message').fill(message);
  // Signed in: never asked for an email, not even for a moment while the panel loads.
  await expect(panel.getByLabel('Leave an email so we can reply')).toHaveCount(0);
  await panel.getByRole('button', { name: 'Send' }).click();
  await expect(panel.getByText(message)).toBeVisible({ timeout: 30_000 });
  await expect(panel.getByTestId('support-expected')).toContainText(/Expect a reply by .+ \(we reply within (a few hours|\d+ hours|a day|\d+ days)\)/);
  await expect(panel.getByTestId('support-expected')).toContainText(`We'll also email you at ${replyTo}`);
  await expect(panel.getByLabel('Leave an email so we can reply')).toHaveCount(0);

  // The person's conversation, and its clock moved back past the promise so the team sees it overdue.
  const threadId = mongo(`const t=db.supportthreads.findOne({"messages.body":"${message}"}); print(t?t._id.toString():"")`);
  expect(threadId).toMatch(/^[a-f0-9]{24}$/);
  mongo(`db.supportthreads.updateOne({_id:ObjectId("${threadId}")},{$set:{waitingSince:new Date(Date.now()-30*3600*1000),createdAt:new Date(Date.now()-30*3600*1000),"messages.0.createdAt":new Date(Date.now()-30*3600*1000)}})`);

  const staff = await newPerson(browser);
  try {
    await staff.page.goto('/signin');
    await staff.page.getByPlaceholder('you@example.com').fill(E2E_PRODUCER.email);
    await staff.page.getByPlaceholder('Enter your password').fill(E2E_PRODUCER.password);
    await staff.page.getByPlaceholder('Enter your password').press('Enter');
    await staff.page.waitForURL((u) => !u.pathname.startsWith('/signin'), { timeout: 120_000 });
    await staff.page.goto('/support/inbox');

    const summary = staff.page.getByTestId('inbox-summary');
    await expect(summary).toBeVisible({ timeout: 60_000 });
    await expect(Number(await summary.getByTestId('inbox-overdue').textContent())).toBeGreaterThanOrEqual(1);
    const row = staff.page.getByRole('button', { name: new RegExp(`Overdue\\..*${stamp}`) });
    await expect(row).toHaveAttribute('data-overdue', 'true');
    await row.click();
    await staff.page.getByPlaceholder('Write a reply').fill(answer);
    await staff.page.getByRole('button', { name: 'Send', exact: true }).click();
    // The team sees the first response time on the row.
    await staff.page.getByRole('button', { name: 'Answered' }).click();
    await expect(staff.page.getByTestId('inbox-row-times').first()).toContainText(/First reply \d+ h/, { timeout: 30_000 });
  } finally {
    await staff.ctx.close();
  }

  // The creator gets the reply in the open panel, with how long it took, and by email.
  await expect(panel.getByText(answer)).toBeVisible({ timeout: 30_000 });
  await expect(panel.getByTestId('support-replied-in')).toContainText(/The Cue team replied in \d+ h/);
  const replies = () => outbox(replyTo).filter((m) => m.kind === 'support_reply');
  await expect.poll(() => replies().length, { timeout: 30_000, message: `reply email in ${OUTBOX}` }).toBe(mailedBefore + 1);
  const mail = replies().at(-1);
  expect(mail?.text ?? '').toContain(answer);
  const mine = await api(page, '/api/support/threads') as { threads: Array<{ id: string; lastReplyMins: number | null }> };
  expect(mine.threads.find((t) => t.id === threadId)?.lastReplyMins).toBeGreaterThanOrEqual(30 * 60 - 5);
  mongo(`db.supportthreads.deleteOne({_id:ObjectId("${threadId}")})`);
});
