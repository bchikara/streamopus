import { test, expect, type Page } from './support/test';
import { E2E, guestJoins, hostEntersStudio, mongo, newPerson, producerJoins, resetSession, SIGNED_OUT, signIn, LIVEKIT_WS } from './support/helpers';
import { dropSetups, makeSetup, rendererToken } from './support/scenes';
import { openMorePanel } from './support/studioPanels';

/**
 * Polls and Q&A (components/studio/interact, backend socket/handlers/interactHandlers.ts).
 * Host, guest and producer in their own browser contexts. The host writes and
 * launches a poll; the guest votes and the results move live for the host and
 * the producer; "Show on stream" puts the poll on the stream renderer (the page
 * LiveKit egress records). The guest asks a question, the producer upvotes it,
 * the host pins it, shows it on stream as a lower-third card, marks it answered
 * and takes it off. A guest never gets the crew's controls.
 *
 * State lives in the studio store (Redis) per session; texts carry a run stamp
 * so leftovers from an earlier run never match.
 */

const L = (id: string, type: string, name: string, p: Record<string, unknown> = {}, at: Record<string, number> = {}) => ({ id, type, name, x: 10, y: 10, w: 30, h: 20, ...at, props: p });

function producerLink(): string {
  let token = mongo(`print(db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}).producerToken || "")`);
  if (!token) {
    token = `e2eprod${Date.now().toString(36)}`;
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{producerToken:"${token}"}})`);
  }
  return `/join/${token}`;
}

/** Host and producer open it from the rail's More tab; a guest's dock has its own Q&A tab. */
async function openInteract(page: Page, guest = false): Promise<void> {
  if (guest) await page.getByRole('tab', { name: 'Q&A' }).first().click({ timeout: 60_000 });
  else await openMorePanel(page, 'Polls and Q&A', { timeout: 60_000 });
  await expect(page.getByRole('tablist', { name: 'Polls or questions' })).toBeVisible({ timeout: 15_000 });
}

async function interactTab(page: Page, name: 'Polls' | 'Q&A'): Promise<void> {
  await page.getByRole('tablist', { name: 'Polls or questions' }).getByRole('tab', { name: new RegExp(`^${name}`) }).click();
}

test.beforeEach(() => resetSession());
test.afterAll(() => {
  resetSession();
  mongo(`db.interactions.deleteMany({sessionId:ObjectId("${E2E.sessionId}")})`);
});

test('poll votes move live, Q&A is asked, upvoted, answered, and both go on the stream', async ({ page: host, browser }) => {
  test.setTimeout(420_000);
  const since = Date.now();
  const stamp = since.toString(36);
  const pollQ = `Tea or coffee ${stamp}?`;
  const question = `When is the next episode ${stamp}?`;
  await signIn(host);
  const setupId = await makeSetup(host, 'E2E polls', [{ id: 'poll1', name: 'Live', layers: [
    L('bg', 'color', 'Back', { color: '#0A0A0A' }, { x: 0, y: 0, w: 100, h: 100 }),
    L('grid', 'grid', 'Everyone', { nameTags: true, layout: 'auto', fit: 'fill' }, { x: 5, y: 5, w: 55, h: 80 }),
  ] }]);
  mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{live:{setupId:ObjectId("${setupId}"),sceneId:"poll1"}}})`);
  try {
    await hostEntersStudio(host);
    const g = await newPerson(browser);
    await guestJoins(g.page, 'Grace');
    const p = await newPerson(browser);
    await producerJoins(p.page, producerLink());

    const rctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 720 }, storageState: SIGNED_OUT });
    const egress = await rctx.newPage();
    await egress.goto(`/egress?url=${encodeURIComponent(LIVEKIT_WS)}&token=${await rendererToken(E2E.sessionId)}`);

    // Host writes and launches a poll.
    await openInteract(host);
    await host.getByRole('button', { name: 'New poll' }).click();
    await host.getByRole('textbox', { name: 'Question' }).fill(pollQ);
    await host.getByRole('textbox', { name: 'Answer 1' }).fill('Tea');
    await host.getByRole('textbox', { name: 'Answer 2' }).fill('Coffee');
    await host.getByRole('button', { name: 'Save poll' }).click();
    const hostPoll = host.getByRole('region', { name: `Poll: ${pollQ}` });
    await expect(hostPoll).toContainText('Draft');
    await hostPoll.getByRole('button', { name: 'Launch' }).click();
    await expect(hostPoll).toContainText('Live');

    // A guest never sees the crew's controls; the open poll lights their Q&A tab.
    await openInteract(g.page, true);
    const guestPoll = g.page.getByRole('region', { name: `Poll: ${pollQ}` });
    await expect(guestPoll).toBeVisible({ timeout: 15_000 });
    await expect(guestPoll.getByRole('button', { name: 'Launch' })).toHaveCount(0);
    await expect(g.page.getByRole('button', { name: 'New poll' })).toHaveCount(0);
    await guestPoll.getByRole('radio', { name: 'Coffee' }).click();
    await guestPoll.getByRole('button', { name: 'Vote' }).click();
    await expect(guestPoll).toContainText('Your vote is in', { timeout: 10_000 });

    // Live results for the crew.
    await expect(hostPoll).toContainText('1 vote', { timeout: 10_000 });
    await expect(hostPoll.getByRole('list', { name: 'Results' })).toContainText(/Coffee\s*100% · 1/);
    await openInteract(p.page);
    await expect(p.page.getByRole('region', { name: `Poll: ${pollQ}` })).toContainText('1 vote', { timeout: 10_000 });

    // Changing the vote moves it, still one vote.
    await guestPoll.getByRole('radio', { name: 'Tea' }).click();
    await guestPoll.getByRole('button', { name: 'Change my vote' }).click();
    await expect(hostPoll.getByRole('list', { name: 'Results' })).toContainText(/Tea\s*100% · 1/, { timeout: 10_000 });
    await expect(hostPoll).toContainText('1 vote');

    // Show on stream: the renderer draws the poll with live results.
    await hostPoll.getByRole('switch', { name: 'Show poll on stream' }).click();
    const airPoll = egress.locator('[data-layer^="show-poll-"]');
    await expect(airPoll).toContainText(pollQ, { timeout: 15_000 });
    await expect(airPoll).toContainText('1 vote');
    await expect(airPoll).toContainText('100%');
    await hostPoll.getByRole('button', { name: 'Close poll' }).click();
    await expect(airPoll).toContainText('Final', { timeout: 10_000 });
    await hostPoll.getByRole('switch', { name: 'Show poll on stream' }).click();
    await expect(airPoll).toHaveCount(0, { timeout: 10_000 });

    // Q&A: the guest asks, the producer upvotes, the host pins and shows it on stream.
    await interactTab(g.page, 'Q&A');
    await g.page.getByRole('textbox', { name: 'Your question' }).fill(question);
    await g.page.getByRole('button', { name: 'Ask', exact: true }).click();
    await expect(g.page.getByRole('list', { name: 'Questions' })).toContainText(question, { timeout: 10_000 });

    await interactTab(p.page, 'Q&A');
    const pRow = p.page.getByRole('listitem').filter({ hasText: question });
    await pRow.getByRole('button', { name: /^Upvote, 0/ }).click({ timeout: 15_000 });
    await expect(g.page.getByRole('listitem').filter({ hasText: question }).getByRole('button', { name: /Upvote, 1/ })).toBeVisible({ timeout: 10_000 });
    // Your own question cannot be upvoted.
    await expect(g.page.getByRole('listitem').filter({ hasText: question }).getByRole('button', { name: /Upvote/ })).toBeDisabled();

    await interactTab(host, 'Q&A');
    const hRow = host.getByRole('listitem').filter({ hasText: question });
    await hRow.getByRole('button', { name: 'Answer now' }).click({ timeout: 15_000 });
    await expect(g.page.getByRole('listitem').filter({ hasText: question })).toContainText('Now answering', { timeout: 10_000 });
    await hRow.getByRole('switch', { name: 'Show question on stream' }).click();
    const airQ = egress.locator('[data-layer^="show-qa-"]');
    await expect(airQ).toContainText(question, { timeout: 15_000 });
    await expect(airQ).toContainText('Question from Grace');

    // Unpinning takes the card off the stream; Answered moves it to the Answered filter.
    await hRow.getByRole('button', { name: 'Unpin' }).click();
    await expect(airQ).toHaveCount(0, { timeout: 10_000 });
    await hRow.getByRole('button', { name: 'Answered', exact: true }).click();
    await expect(host.getByRole('list', { name: 'Questions' }).getByText(question)).toHaveCount(0, { timeout: 10_000 });
    await host.getByRole('radiogroup', { name: 'Show questions' }).getByRole('radio', { name: 'Answered' }).click();
    await expect(host.getByRole('list', { name: 'Questions' })).toContainText(question);

    // A guest has no moderation controls and no export.
    await expect(g.page.getByRole('button', { name: 'Answer now' })).toHaveCount(0);
    await expect(g.page.getByRole('button', { name: 'Questions CSV' })).toHaveCount(0);

    // Export: the host downloads the questions as CSV.
    const [download] = await Promise.all([host.waitForEvent('download'), host.getByRole('button', { name: 'Questions CSV' }).click()]);
    const path = await download.path();
    const csv = path ? (await import('node:fs')).readFileSync(path, 'utf8') : '';
    expect(csv).toContain(question);
    expect(csv).toContain('Grace');

    await rctx.close();
    await g.ctx.close();
    await p.ctx.close();
  } finally {
    dropSetups(since);
  }
});
