/**
 * Editors at once per plan (tracker collab-coedit-load-test; backend
 * utils/editSeats.ts, services/editSeats.ts, socket/handlers/editRoomHandlers.ts;
 * frontend components/tape/edit/collab/useEditRoom.ts; numbers in
 * config/plans.ts `editorsPerEdit`, docs/PRICING.md, docs/COEDIT_LOAD.md).
 *
 * A team whose owner is on Creator (3 editors at once) and four editors:
 * - three open the edit and can edit; the fourth opens it view-only with the
 *   one line "3 people are editing, the most at once. ..." and the API
 *   refuses its save (403 editors-full);
 * - one of the three closes the editor: the fourth is told "A spot opened"
 *   and its save is stored.
 *
 * NEEDS the API started with USAGE_ENFORCE=1 (skipped otherwise). The take is
 * seeded with a transcript and no media, like collab-coediting.spec.ts.
 */
import { expect, test, type Browser, type BrowserContext, type Page } from './support/test';
import { E2E_PRODUCER_HASH, SIGNED_OUT, mongo } from './support/helpers';
import { api } from './support/editor';

const OWNER = 'e2e-seats-owner@test.local';
const EDITORS = ['e2e-seats-a@test.local', 'e2e-seats-b@test.local', 'e2e-seats-c@test.local', 'e2e-seats-d@test.local'];
const WS = '6b0c011a000000000000c101';
const SHOW = '6b0c011a000000000000c102';
const TAKE = '6b0c011a000000000000c103';
const EDIT = '6b0c011a000000000000c104';

function seed(): void {
  const words = JSON.stringify(Array.from({ length: 12 }, (_, i) => ({ start: i, end: i + 0.6, text: `word${i}`, confidence: 0.99, speaker: 'A' })));
  const doc = '{ v: 1, format: "landscape", clips: [{ id: "k0", start: 0, end: 12 }], people: {}, layouts: [], overlays: [], sounds: [], captions: { on: true, style: "clean" }, audio: { loudness: "-16" } }';
  mongo(`
    const now = new Date();
    for (const [i, email] of [${[OWNER, ...EDITORS].map((e) => `"${e}"`).join(', ')}].entries()) {
      db.users.updateOne({ email }, { $set: { name: i ? "Seat " + "ABCD"[i - 1] : "Seat Owner", password: "${E2E_PRODUCER_HASH}", provider: "local", emailVerified: true, tokenVersion: 0, plan: i ? "free" : "creator", "onboarding.skippedAt": now, updatedAt: now }, $setOnInsert: { createdAt: now } }, { upsert: true });
    }
    const id = (email) => db.users.findOne({ email })._id;
    const owner = id("${OWNER}");
    const members = [{ userId: owner, role: "owner" }, ${EDITORS.map((e) => `{ userId: id("${e}"), role: "editor" }`).join(', ')}];
    db.workspaces.updateOne({ _id: ObjectId("${WS}") }, { $set: { name: "Seats team", ownerId: owner, members, updatedAt: now }, $setOnInsert: { createdAt: now } }, { upsert: true });
    db.projects.updateOne({ _id: ObjectId("${SHOW}") }, { $set: { userId: owner, workspaceId: ObjectId("${WS}"), name: "Seats show", updatedAt: now }, $setOnInsert: { recordings: [], edits: [], exports: [], createdAt: now } }, { upsert: true });
    db.recordings.updateOne({ _id: ObjectId("${TAKE}") }, { $set: { projectId: ObjectId("${SHOW}"), userId: owner, name: "Seats take", status: "ready", duration: 12, audioOnly: true, updatedAt: now }, $setOnInsert: { createdAt: now } }, { upsert: true });
    db.transcripts.updateOne({ recordingId: ObjectId("${TAKE}") }, { $set: { language: "en", words: ${words}, fullText: "words", duration: 12, translations: [], speakers: [], generatedAt: now, updatedAt: now }, $setOnInsert: { createdAt: now } }, { upsert: true });
    db.edits.deleteMany({ _id: ObjectId("${EDIT}") });
    db.edits.insertOne({ _id: ObjectId("${EDIT}"), projectId: ObjectId("${SHOW}"), recordingId: ObjectId("${TAKE}"), userId: owner, name: "Seats edit", timeline: ${doc}, rev: 1, duration: 12, createdAt: now, updatedAt: now });
    print("ok")`);
}

async function signInAs(browser: Browser, email: string): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ storageState: SIGNED_OUT });
  const page = await ctx.newPage();
  await page.goto('/signin');
  await page.getByPlaceholder('you@example.com').fill(email);
  await page.getByPlaceholder('Enter your password').fill('TestPass123');
  await page.getByPlaceholder('Enter your password').press('Enter');
  await page.waitForURL((u) => !u.pathname.startsWith('/signin'), { timeout: 120_000 });
  return { ctx, page };
}

const opened = async (page: Page) => {
  await page.goto(`/dashboard/edit/${EDIT}`);
  await expect(page.getByRole('region', { name: 'Timeline' })).toBeVisible({ timeout: 120_000 });
};
const save = async (page: Page) => {
  const now = await api(page, 'GET', `/api/edits/${EDIT}/doc`);
  const doc = now.body?.edit?.doc;
  return api(page, 'PUT', `/api/edits/${EDIT}`, { rev: now.body?.edit?.rev, doc: { ...doc, clips: [{ id: 'k0', start: 0, end: 5 }, { id: 'k1', start: 6, end: 12 }] } });
};

test('editors at once: past the plan the next one watches with one line, and edits when a seat frees', async ({ browser }) => {
  test.setTimeout(480_000);
  seed();
  const people = [];
  for (const email of EDITORS) people.push(await signInAs(browser, email));
  const [a, b, c, d] = people;
  const access = await api(a.page, 'GET', '/api/billing/access');
  test.skip((access.body as { enforced?: boolean } | null)?.enforced !== true, 'the API has no plan limits (start it with USAGE_ENFORCE=1)');
  try {
    for (const p of [a, b, c]) await opened(p.page);
    await expect(a.page.locator('[data-testid="edit-peer"]')).toHaveCount(2, { timeout: 30_000 });
    await opened(d.page);
    await expect(d.page.getByText('3 people are editing, the most at once. You can edit when one leaves.')).toBeVisible({ timeout: 30_000 });
    await d.page.screenshot({ path: test.info().outputPath('full.png') });
    const refused = await save(d.page);
    expect(refused.status).toBe(403);
    expect((refused.body as { code?: string } | null)?.code).toBe('editors-full');

    await a.ctx.close();
    await expect(d.page.getByText('A spot opened: you can edit this now.')).toBeVisible({ timeout: 30_000 });
    const stored = await save(d.page);
    expect(stored.status).toBe(200);
  } finally {
    for (const p of people) await p.ctx.close().catch(() => undefined);
    mongo(`db.edits.deleteMany({ _id: ObjectId("${EDIT}") }); db.editsavelogs.deleteMany({ editId: ObjectId("${EDIT}") }); print("ok")`);
  }
});
