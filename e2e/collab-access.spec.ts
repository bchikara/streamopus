import { test, expect, type Page } from './support/test';
import { E2E, E2E_PRODUCER, ensureProducerAccount, mongo, newPerson, signIn } from './support/helpers';

/**
 * Collaboration access end to end (branch collab-access):
 * 1. Show guests: the host shares one show with the second account as a
 *    commenter. The guest finds it under "Shared with you", opens its
 *    sessions, and can NOT reach the host's other show (Request access in
 *    place; its API answers 404), cannot edit, and is refused AI (403
 *    guest-no-ai).
 * 2. Request access: on the other show the guest asks; the host is told,
 *    opens /dashboard/access/<id>, lets them in as a commenter; the guest can
 *    now open it.
 * 3. Approval before posting: with "Require approval before posting" on in
 *    Settings > Team, an editor's post (seeded in Mongo, held for approval)
 *    shows "Waiting for approval" in Publish > Posts; the editor cannot
 *    approve it; the host approves in place and the hold is gone.
 *
 * Server rules: backend services/access/, services/approvals/postGate.ts.
 * The backend MUST run with EMAIL_MODE=outbox. Everything made is removed.
 */

const API = process.env.E2E_API_URL ?? 'https://localhost:8000';
const PREFIX = 'E2E collab-access';

async function api(page: Page, method: string, url: string, body?: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
  return page.evaluate(async ({ api, method, url, body }) => {
    const r = await fetch(`${api}${url}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, json: (await r.json().catch(() => ({}))) as Record<string, unknown> };
  }, { api: API, method, url, body });
}

const userId = (email: string): string => mongo(`print(String(db.users.findOne({email:"${email}"})._id))`);

function clean(): void {
  const host = userId(E2E.email);
  mongo(`const shows = db.projects.find({userId:ObjectId("${host}"), name:/^${PREFIX}/}).toArray().map((p) => p._id);
db.showguests.deleteMany({projectId:{$in:shows}}); db.accessrequests.deleteMany({projectId:{$in:shows}});
db.recordings.deleteMany({projectId:{$in:shows}}); db.approvals.deleteMany({projectId:{$in:shows}}); db.socialposts.deleteMany({projectId:{$in:shows}});
db.projects.deleteMany({_id:{$in:shows}});
const teams = db.workspaces.find({ownerId:ObjectId("${host}"), name:/^${PREFIX}/}).toArray().map((w) => w._id);
db.workspaces.deleteMany({_id:{$in:teams}}); db.users.updateMany({}, {$unset:{currentWorkspaceId:1}})`);
}

function seedShow(name: string, hostId: string): { showId: string; takeId: string } {
  const out = mongo(`const now = new Date(); const ws = db.workspaces.findOne({personalOf:ObjectId("${hostId}")});
const show = db.projects.insertOne({userId:ObjectId("${hostId}"), workspaceId: ws ? ws._id : null, name:"${name}", createdAt:now, updatedAt:now}).insertedId;
const take = db.recordings.insertOne({projectId:show, name:"${name} take", duration:12, status:"ready", trackIds:[], tracks:[], createdAt:now, updatedAt:now}).insertedId;
print(String(show) + " " + String(take))`);
  const [showId, takeId] = out.trim().split(/\s+/);
  return { showId, takeId };
}

async function mateSignsIn(mate: Page): Promise<void> {
  await mate.goto('/signin');
  await mate.getByPlaceholder('you@example.com').fill(E2E_PRODUCER.email);
  await mate.getByPlaceholder('Enter your password').fill(E2E_PRODUCER.password);
  await mate.getByPlaceholder('Enter your password').press('Enter');
  await mate.waitForURL((u) => u.pathname.startsWith('/dashboard'), { timeout: 120_000 });
}

test.beforeAll(() => { ensureProducerAccount(); clean(); });
test.afterAll(() => clean());

test('a show guest sees only that show, asks for another, and the host lets them in', async ({ page, browser }) => {
  await signIn(page);
  const hostId = userId(E2E.email);
  const shared = seedShow(`${PREFIX} shared`, hostId);
  const other = seedShow(`${PREFIX} private`, hostId);
  const mate = await newPerson(browser);
  try {
    await mateSignsIn(mate.page);
    // The host shares one show from the Library.
    await page.goto(`/dashboard/library?show=${shared.showId}`);
    await page.getByTestId('share-show').click({ timeout: 120_000 });
    await page.getByTestId('share-email').fill(E2E_PRODUCER.email);
    await page.getByTestId('share-role').selectOption('commenter');
    await page.getByTestId('share-send').click();
    await expect(page.getByTestId('share-guest')).toHaveCount(1);

    // The guest finds it under Shared with you and opens its sessions.
    await mate.page.goto('/dashboard/library');
    await mate.page.getByTestId('shared-with-you').getByRole('button', { name: new RegExp(`${PREFIX} shared`) }).click({ timeout: 120_000 });
    await expect(mate.page.getByTestId('shared-show')).toContainText(`${PREFIX} shared take`);
    // Never the other show: Request access in place, 404 over the API, no edit, no AI.
    await mate.page.goto(`/dashboard/library?show=${other.showId}`);
    await expect(mate.page.getByTestId('request-access')).toBeVisible({ timeout: 60_000 });
    expect((await api(mate.page, 'GET', `/api/library/rec-${other.takeId}`)).status).toBe(404);
    expect((await api(mate.page, 'GET', `/api/library/rec-${shared.takeId}`)).status).toBe(200);
    expect((await api(mate.page, 'PATCH', `/api/projects/${shared.showId}`, { name: 'hijack' })).status).toBe(403);
    const ai = await api(mate.page, 'POST', `/api/recordings/${shared.takeId}/chapters/generate`, {});
    expect(ai.status).toBe(403);
    expect(ai.json.code).toBe('guest-no-ai');

    // Request access on the other show; the host lets them in.
    await mate.page.getByTestId('request-access-note').fill('Sponsor review');
    await mate.page.getByTestId('request-access-send').click();
    await expect(mate.page.getByTestId('request-access')).toHaveAttribute('data-state', 'sent');
    const reqId = mongo(`print(String(db.accessrequests.findOne({projectId:ObjectId("${other.showId}"), status:"pending"})._id))`).trim();
    expect(Number(mongo(`print(db.notifications.countDocuments({userId:ObjectId("${hostId}"), kind:"access_request"}))`))).toBeGreaterThan(0);
    await page.goto(`/dashboard/access/${reqId}`);
    await page.getByTestId('access-role-commenter').check({ timeout: 120_000 });
    await page.getByTestId('access-approve').click();
    await expect(page.getByTestId('access-answered')).toBeVisible();
    expect((await api(mate.page, 'GET', `/api/library/rec-${other.takeId}`)).status).toBe(200);
  } finally {
    await mate.ctx.close();
  }
});

test('a post waits for approval and the owner approves it in place', async ({ page, browser }) => {
  await signIn(page);
  const hostId = userId(E2E.email);
  const made = await api(page, 'POST', '/api/workspaces', { name: `${PREFIX} team ${Date.now()}` });
  expect(made.status).toBe(201);
  const teamId = String((made.json.workspace as { id: string }).id);
  const mateId = userId(E2E_PRODUCER.email);
  mongo(`db.workspaces.updateOne({_id:ObjectId("${teamId}")}, {$push:{members:{userId:ObjectId("${mateId}"), role:"editor", joinedAt:new Date()}}, $set:{"settings.requirePostApproval":true}})`);
  const showId = mongo(`const now = new Date(); print(String(db.projects.insertOne({userId:ObjectId("${hostId}"), workspaceId:ObjectId("${teamId}"), name:"${PREFIX} post show", createdAt:now, updatedAt:now}).insertedId))`).trim();
  const postId = mongo(`const now = new Date();
const p = db.socialposts.insertOne({workspaceId:ObjectId("${teamId}"), userId:ObjectId("${mateId}"), accountId:new ObjectId(), platform:"youtube", accountName:"E2E channel", projectId:ObjectId("${showId}"), source:{kind:"clip", id:new ObjectId(), name:"E2E clip"}, youtube:{title:"E2E held post", description:"", madeForKids:false, privacy:"private"}, scheduledAt:new Date(Date.now()+86400000), status:"waiting", hold:"approval", error:"Waiting for approval.", progress:0, notes:[], attempts:0, jobSeq:0, quotaUnits:0, createdAt:now, updatedAt:now}).insertedId;
db.approvals.insertOne({kind:"post", targetId:p, workspaceId:ObjectId("${teamId}"), projectId:ObjectId("${showId}"), status:"in_review", round:1, anyOne:true, requestedBy:ObjectId("${mateId}"), requestedAt:now, approvers:[], viaLink:false, links:[], history:[], createdAt:now, updatedAt:now});
print(String(p))`).trim();
  const mate = await newPerson(browser);
  try {
    await mateSignsIn(mate.page);
    await api(mate.page, 'POST', `/api/workspaces/${teamId}/switch`);
    expect((await api(mate.page, 'POST', `/api/approvals/post/${postId}/decision`, { decision: 'approved' })).status).toBe(403);

    await api(page, 'POST', `/api/workspaces/${teamId}/switch`);
    await page.goto('/dashboard/settings?s=team');
    await expect(page.getByRole('switch', { name: 'Require approval before posting' })).toHaveAttribute('aria-checked', 'true', { timeout: 120_000 });
    await page.goto(`/dashboard/publish?post=${postId}`);
    const row = page.locator(`[data-post-id="${postId}"]`);
    await expect(row).toHaveAttribute('data-hold', 'approval', { timeout: 120_000 });
    await expect(row.getByTestId(`post-status-${postId}`)).toContainText('Waiting for approval');
    await row.getByTestId('approval-approve').click();
    // The seeded account is not real, so the post itself may fail later; the approval is what this proves.
    await expect.poll(() => mongo(`print(db.approvals.findOne({targetId:ObjectId("${postId}")}).status)`).trim(), { timeout: 30_000 }).toBe('approved');
  } finally {
    await mate.ctx.close();
  }
});
