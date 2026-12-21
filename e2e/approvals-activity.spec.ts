import fs from 'node:fs';
import path from 'node:path';
import { test, expect, type Page } from './support/test';
import { E2E, E2E_PRODUCER, ensureProducerAccount, mongo, newPerson, signIn } from './support/helpers';

/**
 * Approvals and the activity log end to end (tracker collab-approvals,
 * collab-activity-log). The host makes a team and the second test account
 * joins as Editor (invite link read from the backend's outbox). In a show of
 * the team there is a take and a finished export (seeded straight into Mongo:
 * no render needed). The editor asks the host to approve the take from the
 * Library's Review tab; the host is told (inbox + outbox email) and approves
 * there. With "Require approval before downloading the final" switched on in
 * Settings > Team, the editor's download of the export is refused until the
 * host approves it, and the approved export cannot be deleted. Settings >
 * Activity lists it all, filtered by person and kind; the show's History tab
 * lists the show's part.
 *
 * Rules on the server: backend utils/approvalRules.ts, utils/activityRules.ts.
 * The backend MUST run with EMAIL_MODE=outbox (checked first). Everything the
 * test makes is removed at the end.
 */

const API = process.env.E2E_API_URL ?? 'https://localhost:8000';
const OUTBOX = process.env.E2E_OUTBOX_DIR ?? path.resolve(__dirname, '../backend/.outbox');
const PREFIX = 'E2E approvals';

interface Mail { to: string; subject: string; text?: string }

function outbox(to: string): Mail[] {
  if (!fs.existsSync(OUTBOX)) return [];
  return fs.readdirSync(OUTBOX).filter((f) => f.endsWith('.json')).sort()
    .map((f) => JSON.parse(fs.readFileSync(path.join(OUTBOX, f), 'utf8')) as Mail)
    .filter((m) => m.to.toLowerCase() === to.toLowerCase());
}

async function api(page: Page, method: string, url: string, body?: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
  return page.evaluate(async ({ api, method, url, body }) => {
    const r = await fetch(`${api}${url}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, json: (await r.json().catch(() => ({}))) as Record<string, unknown> };
  }, { api: API, method, url, body });
}

const userId = (email: string): string => mongo(`print(String(db.users.findOne({email:"${email}"})._id))`);

function cleanTeams(): void {
  const host = userId(E2E.email);
  const mate = userId(E2E_PRODUCER.email);
  mongo(`const ids = db.workspaces.find({ownerId:ObjectId("${host}"), personalOf:{$exists:false}, name:/^${PREFIX}/}).toArray().map((w) => w._id);
const shows = db.projects.find({workspaceId:{$in:ids}}).toArray().map((p) => p._id);
db.approvals.deleteMany({projectId:{$in:shows}}); db.activities.deleteMany({workspaceId:{$in:ids}});
db.exports.deleteMany({projectId:{$in:shows}}); db.recordings.deleteMany({projectId:{$in:shows}});
db.projects.deleteMany({_id:{$in:shows}}); db.workspaceinvites.deleteMany({workspaceId:{$in:ids}}); db.workspaces.deleteMany({_id:{$in:ids}});
db.users.updateMany({_id:{$in:[ObjectId("${host}"),ObjectId("${mate}")]}},{$unset:{currentWorkspaceId:1}})`);
}

/** A take and a finished video export in the show, made by `makerId` (no file is rendered; the key only needs to sign). */
function seedTakeAndExport(showId: string, makerId: string): { takeId: string; exportId: string } {
  const out = mongo(`const now = new Date();
const take = db.recordings.insertOne({projectId:ObjectId("${showId}"), name:"E2E approval take", duration:12, status:"ready", trackIds:[], tracks:[], createdAt:now, updatedAt:now}).insertedId;
const x = db.exports.insertOne({projectId:ObjectId("${showId}"), recordingId:take, editId:new ObjectId(), userId:ObjectId("${makerId}"), name:"E2E approval cut", format:"mp4", kind:"video", resolution:"1080p", status:"ready", progress:1, files:[{key:"uploads/exports/e2e-approval.mp4", name:"E2E approval cut.mp4", sizeBytes:1000, contentType:"video/mp4"}], createdAt:now, updatedAt:now}).insertedId;
print(String(take) + " " + String(x))`);
  const [takeId, exportId] = out.trim().split(/\s+/);
  return { takeId, exportId };
}

test.beforeAll(async () => {
  const prev = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
  try {
    const live = (await (await fetch(`${API}/health/live`)).json()) as { emailOutbox?: boolean };
    if (!live.emailOutbox) throw new Error('The backend is sending real email. Restart it with EMAIL_MODE=outbox (e2e/README.md) before running approvals-activity.spec.ts.');
  } finally {
    if (prev === undefined) delete process.env.NODE_TLS_REJECT_UNAUTHORIZED; else process.env.NODE_TLS_REJECT_UNAUTHORIZED = prev;
  }
  ensureProducerAccount();
  cleanTeams();
  // Approval emails are batched by default (backend utils/notifyBatch.ts); this spec reads them at once.
  mongo(`db.users.updateMany({email:{$in:["${E2E.email}","${E2E_PRODUCER.email}"]}},{$set:{"notificationPrefs.batch":"immediate"}})`);
});

test.afterAll(() => cleanTeams());

/** Team made by the host over REST; the teammate joins with the emailed link. Returns the team id. */
async function teamWithEditor(host: Page, mate: Page, name: string): Promise<string> {
  const made = await api(host, 'POST', '/api/workspaces', { name });
  expect(made.status).toBe(201);
  const teamId = String((made.json.workspace as { id: string }).id);
  const before = outbox(E2E_PRODUCER.email).length;
  expect((await api(host, 'POST', `/api/workspaces/${teamId}/invites`, { email: E2E_PRODUCER.email, role: 'editor' })).status).toBe(201);
  await expect.poll(() => outbox(E2E_PRODUCER.email).length, { timeout: 30_000 }).toBeGreaterThan(before);
  const mail = outbox(E2E_PRODUCER.email).at(-1) as Mail;
  const token = (mail.text?.match(/\/team-invite\/([\w-]+)/) ?? ['', ''])[1];
  expect((await api(mate, 'POST', `/api/workspaces/invites/${token}/accept`)).status).toBe(200);
  return teamId;
}

async function mateSignsIn(mate: Page): Promise<void> {
  await mate.goto('/signin');
  await mate.getByPlaceholder('you@example.com').fill(E2E_PRODUCER.email);
  await mate.getByPlaceholder('Enter your password').fill(E2E_PRODUCER.password);
  await mate.getByPlaceholder('Enter your password').press('Enter');
  await mate.waitForURL((u) => u.pathname.startsWith('/dashboard'), { timeout: 120_000 });
}

async function takeApproval(host: Page, mate: Page, takeId: string): Promise<void> {
  const hostId = userId(E2E.email);
  const asked = outbox(E2E.email).length;
  await mate.goto(`/dashboard/library/rec-${takeId}?take=${takeId}&review=1`);
  const panel = mate.getByTestId('approval-panel');
  await expect(panel).toHaveAttribute('data-status', 'draft', { timeout: 120_000 });
  await panel.getByTestId('approval-request').click();
  await panel.getByTestId('approval-candidate').first().check();
  await panel.getByTestId('approval-send').click();
  await expect(panel).toHaveAttribute('data-status', 'in_review');
  await expect.poll(() => Number(mongo(`print(db.notifications.countDocuments({userId:ObjectId("${hostId}"), kind:"approval_request"}))`)), { timeout: 15_000 }).toBeGreaterThan(0);
  await expect.poll(() => outbox(E2E.email).slice(asked).some((m) => /asked you to approve/.test(m.subject)), { timeout: 30_000 }).toBe(true);

  await host.goto(`/dashboard/library/rec-${takeId}?take=${takeId}&review=1`);
  const theirs = host.getByTestId('approval-panel');
  await expect(theirs).toHaveAttribute('data-status', 'in_review', { timeout: 120_000 });
  await theirs.getByTestId('approval-note').fill('Looks right');
  await theirs.getByTestId('approval-approve').click();
  await expect(theirs).toHaveAttribute('data-status', 'approved');
  await expect(theirs.getByTestId('approval-badge')).toHaveText('Approved');
  // An approved take is locked against deleting.
  expect((await api(mate, 'DELETE', `/api/recordings/${takeId}`)).status).toBe(409);
}

async function exportGate(host: Page, mate: Page, exportId: string): Promise<void> {
  await host.goto('/dashboard/settings?s=team');
  await host.getByRole('switch', { name: 'Require approval before downloading the final' }).click({ timeout: 120_000 });
  await expect(host.getByRole('switch', { name: 'Require approval before downloading the final' })).toHaveAttribute('aria-checked', 'true');
  const refused = await api(mate, 'GET', `/api/exports/${exportId}/download`);
  expect(refused.status).toBe(403);
  expect(refused.json.code).toBe('approval-required');

  const hostId = userId(E2E.email);
  expect((await api(mate, 'POST', `/api/approvals/export/${exportId}`, { approvers: [hostId], note: 'Final for Friday' })).status).toBe(201);
  expect((await api(mate, 'POST', `/api/approvals/export/${exportId}/decision`, { decision: 'approved' })).status).toBe(403);
  expect((await api(host, 'POST', `/api/approvals/export/${exportId}/decision`, { decision: 'changes_requested' })).status).toBe(400);
  expect((await api(host, 'POST', `/api/approvals/export/${exportId}/decision`, { decision: 'approved' })).status).toBe(200);
  expect((await api(mate, 'GET', `/api/exports/${exportId}/download`)).status).toBe(200);
  expect((await api(mate, 'DELETE', `/api/exports/${exportId}`)).status).toBe(409);
  expect((await api(mate, 'POST', `/api/approvals/export/${exportId}/reopen`)).status).toBe(403);
}

async function activity(host: Page): Promise<void> {
  await host.goto('/dashboard/settings?s=activity');
  const list = host.getByTestId('activity-list');
  await expect(list).toBeVisible({ timeout: 120_000 });
  await expect(list.getByTestId('activity-entry').filter({ hasText: 'approved' }).first()).toBeVisible();
  await expect(list.getByTestId('activity-entry').filter({ hasText: 'joined the workspace' })).toHaveCount(1);
  await host.getByTestId('activity-type').selectOption('approval');
  await expect.poll(async () => host.getByTestId('activity-entry').evaluateAll((els) => els.every((e) => (e.getAttribute('data-action') ?? '').startsWith('approval.'))), { timeout: 15_000 }).toBe(true);
  await host.getByRole('button', { name: 'Clear' }).click();
  await host.getByTestId('activity-person').selectOption(userId(E2E.email));
  await expect(host.getByTestId('activity-entry').filter({ hasText: 'changed team rules' })).toHaveCount(1, { timeout: 15_000 });
  await expect(host.getByTestId('activity-entry').filter({ hasText: 'joined the workspace' })).toHaveCount(0);
}

test('ask for approval, approve, the download gate and the activity log', async ({ page, browser }) => {
  await signIn(page);
  const mate = await newPerson(browser);
  try {
    await mateSignsIn(mate.page);
    const team = `${PREFIX} ${Date.now()}`;
    await teamWithEditor(page, mate.page, team);
    // The host's current workspace is the new team (making it switches), so the show lands there.
    const made = await api(page, 'POST', '/api/projects', { name: 'E2E approvals show' });
    expect(made.status).toBe(201);
    const showId = String((made.json.show as { id: string }).id);
    const { takeId, exportId } = seedTakeAndExport(showId, userId(E2E_PRODUCER.email));

    await takeApproval(page, mate.page, takeId);
    await exportGate(page, mate.page, exportId);
    await activity(page);

    // The show's History tab lists the show's part of the log.
    await page.goto(`/dashboard/library/rec-${takeId}?take=${takeId}`);
    await page.getByRole('tab', { name: 'History' }).click({ timeout: 120_000 });
    await expect(page.getByTestId('show-history').getByTestId('activity-entry').filter({ hasText: 'asked for approval on' }).first()).toBeVisible({ timeout: 30_000 });
  } finally {
    await mate.ctx.close();
  }
});
