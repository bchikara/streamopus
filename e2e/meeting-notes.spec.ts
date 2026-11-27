import { test, expect, type Page } from './support/test';
import { E2E, E2E_PRODUCER, ensureProducerAccount, mongo, newPerson, signIn } from './support/helpers';

/**
 * Meeting notes and Ask across meetings end to end (tracker mtg-notes-actions,
 * mtg-memory). A finished meeting with a known transcript is seeded straight
 * into Mongo (no transcription service needed). Run against the e2e database
 * only (E2E_MONGO_DB=opus-e2e).
 *
 * 1. Notes from the transcript without an AI key: summary, the decision,
 *    action items with owners matched to participants and due dates; "Write
 *    with AI" is off with the calm not-set-up line.
 * 2. Ticks and in-place edits persist across a reload; Markdown download has
 *    the ticked item.
 * 3. Clicking an item's time opens the transcript at that line.
 * 4. Share: the host makes a link; the second test account opens it, reads
 *    the meeting, can tick but not edit, and sees it in Meetings as Shared.
 * 5. Ask: the keyword search finds the line in the host's meeting, the AI
 *    answer says not set up, the hit opens the meeting at that moment; a
 *    meeting of another account with the same words is never shown.
 */

const TAG = 'e2e-mtg-notes';
const SAM = '6b0000000000000000000a01';

function userId(email: string): string {
  return mongo(`print(String(db.users.findOne({email:"${email}"})._id))`);
}

/** A finished meeting owned by `ownerId`, 40 minutes long, held on Wednesday 2026-11-25. */
function seedMeeting(ownerId: string, ownerName: string, name: string, lines: Array<[string, string, string]>): string {
  const ls = lines.map(([uid, who, text], i) => ({ id: `${TAG}-l${i}`, userId: uid, name: who, startMs: i * 15_000, endMs: i * 15_000 + 12_000, text }));
  const people = [...new Map(ls.map((l) => [l.userId, { userId: l.userId, name: l.name }])).values()];
  return mongo(`const r = db.meetings.insertOne({sessionId:new ObjectId(), userId:ObjectId("${ownerId}"), name:${JSON.stringify(name)}, status:"ended",
startedAt:ISODate("2026-11-25T15:00:00Z"), endedAt:ISODate("2026-11-25T15:40:00Z"), paused:false, pauses:[], optedOut:[], sharedWith:[],
people:${JSON.stringify(people)}, lines:${JSON.stringify(ls)}, createdAt:new Date(), updatedAt:new Date(), tag:"${TAG}"}); print(String(r.insertedId))`);
}

let hostMeeting = '';
let otherMeeting = '';

test.beforeEach(() => {
  ensureProducerAccount();
  mongo(`db.meetings.deleteMany({tag:"${TAG}"})`);
  const host = userId(E2E.email);
  hostMeeting = seedMeeting(host, 'E2E Host', `${TAG} weekly sync`, [
    [host, 'E2E Host', 'Good morning everyone. The mobile app launch plan is almost ready and the budget review is the main topic today.'],
    [SAM, 'Sam Lee', "Okay, I'll send the updated budget spreadsheet by Friday."],
    [host, 'E2E Host', 'Sam, can you also check the zephyrine vendor contract before the review?'],
    [SAM, 'Sam Lee', 'We decided to move the mobile app launch to January.'],
    [host, 'E2E Host', 'The mobile app launch budget depends on the vendor contract and the spreadsheet numbers.'],
  ]);
  otherMeeting = seedMeeting(userId(E2E_PRODUCER.email), E2E_PRODUCER.name, `${TAG} private`, [
    [userId(E2E_PRODUCER.email), E2E_PRODUCER.name, 'The zephyrine vendor contract is secret here.'],
  ]);
});

test.afterEach(() => { mongo(`db.meetings.deleteMany({tag:"${TAG}"})`); });

async function openMeeting(page: Page, id: string): Promise<void> {
  await page.goto(`/dashboard/library/meeting/${id}`);
  await expect(page.getByTestId('meeting-notes')).toBeVisible({ timeout: 60_000 });
}

test('notes from the transcript: owners, due dates, ticks and edits persist, Markdown, moment links', async ({ page }) => {
  await signIn(page);
  await openMeeting(page, hostMeeting);
  await expect(page.getByTestId('meeting-notes-summary')).toContainText(/mobile app/i);
  await expect(page.getByTestId('meeting-decision')).toHaveCount(1);
  const budget = page.getByTestId('meeting-action').filter({ has: page.locator('textarea', { hasText: /budget spreadsheet/ }) });
  await expect(budget.getByTestId('meeting-action-owner')).toHaveValue(SAM);
  await expect(budget.getByTestId('meeting-action-due')).toHaveValue('2026-11-27');
  const vendor = page.getByTestId('meeting-action').filter({ has: page.locator('textarea', { hasText: /vendor contract before/ }) });
  await expect(vendor.getByTestId('meeting-action-owner')).toHaveValue(SAM);
  await expect(page.getByTestId('meeting-notes-ai')).toBeDisabled();
  await expect(page.getByTestId('meeting-notes-ai-off')).toContainText('AI writing is not set up on this server yet.');

  await budget.getByRole('checkbox').click();
  await expect(page.getByTestId('meeting-notes-save')).toHaveText('Saved');
  await page.getByRole('textbox', { name: 'Summary' }).fill('Launch moves to January; budget by Friday.');
  await expect(page.getByTestId('meeting-notes-save')).toHaveText('Saved', { timeout: 10_000 });
  await page.reload();
  await expect(page.getByRole('textbox', { name: 'Summary' })).toHaveValue('Launch moves to January; budget by Friday.', { timeout: 60_000 });
  await expect(page.getByTestId('meeting-action').filter({ has: page.locator('textarea', { hasText: /budget spreadsheet/ }) }).getByRole('checkbox')).toHaveAttribute('aria-checked', 'true');

  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '.md' }).click()]);
  const md = await (await file.createReadStream()).toArray().then((c) => Buffer.concat(c as Buffer[]).toString('utf8'));
  expect(md).toContain('## Action items');
  expect(md).toMatch(/- \[x\] \*\*Sam Lee\*\* .*budget spreadsheet.*\(due Fri, Nov 27\)/);

  await page.getByTestId('meeting-decision').getByRole('link').click();
  await expect(page).toHaveURL(/[?&]t=45000/);
  await expect(page.getByTestId('meeting-line-focus')).toContainText('We decided to move');
});

test('share by link: a teammate reads, ticks, cannot edit, and sees it as Shared', async ({ page, browser }) => {
  await signIn(page);
  await openMeeting(page, hostMeeting);
  await page.getByTestId('meeting-share').click();
  await page.getByTestId('meeting-share-on').click();
  const link = await page.getByTestId('meeting-share-link').inputValue();
  expect(link).toContain(`/dashboard/library/meeting/${hostMeeting}?share=`);

  const { ctx, page: mate } = await newPerson(browser);
  try {
    await mate.goto('/signin');
    await mate.getByPlaceholder('you@example.com').fill(E2E_PRODUCER.email);
    await mate.getByPlaceholder('Enter your password').fill(E2E_PRODUCER.password);
    await mate.getByPlaceholder('Enter your password').press('Enter');
    await mate.waitForURL((u) => u.pathname.startsWith('/dashboard'), { timeout: 120_000 });
    await mate.goto(new URL(link).pathname + new URL(link).search);
    await expect(mate.getByTestId('meeting-notes')).toBeVisible({ timeout: 60_000 });
    await expect(mate).toHaveURL(new RegExp(`/dashboard/library/meeting/${hostMeeting}$`));
    await expect(mate.getByRole('textbox', { name: 'Summary' })).toHaveCount(0);
    await expect(mate.getByTestId('meeting-share')).toHaveCount(0);
    await mate.getByTestId('meeting-action').first().getByRole('checkbox').click();
    await expect(mate.getByTestId('meeting-notes-save')).toHaveText('Saved');
    await mate.goto('/dashboard/library?tab=meetings');
    await expect(mate.getByRole('link', { name: new RegExp(`${TAG} weekly sync`) })).toContainText('Shared');
  } finally {
    await ctx.close();
  }
  expect(mongo(`print(db.meetings.findOne({_id:ObjectId("${hostMeeting}")}).sharedWith.length)`)).toBe('1');
});

test('ask across meetings: keyword hits link to the moment, AI answer not set up, others\' meetings never shown', async ({ page }) => {
  await signIn(page);
  await page.goto('/dashboard/library?tab=meetings');
  await page.getByTestId('meetings-ask-input').fill('zephyrine vendor contract');
  await page.getByTestId('meetings-ask-go').click();
  await expect(page.getByTestId('meetings-ask-ai-off')).toContainText('AI answers are not set up on this server yet.');
  const results = page.getByTestId('meetings-ask-results');
  await expect(results).toContainText(`${TAG} weekly sync`);
  await expect(results).not.toContainText(`${TAG} private`);
  await expect(results).not.toContainText('secret here');
  await results.getByTestId('meetings-ask-hit').first().click();
  await expect(page).toHaveURL(new RegExp(`/meeting/${hostMeeting}\\?t=30000&line=${TAG}-l2`));
  await expect(page.getByTestId('meeting-line-focus')).toContainText('zephyrine vendor contract');
  expect(otherMeeting).not.toBe('');
});
