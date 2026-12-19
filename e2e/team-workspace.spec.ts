import fs from 'node:fs';
import path from 'node:path';
import { test, expect, type Page } from './support/test';
import { E2E, E2E_PRODUCER, ensureProducerAccount, mongo, newPerson, signIn } from './support/helpers';

/**
 * Team workspaces end to end: the host makes a team from the header switcher,
 * invites the second test account as Editor from Settings > Team, the invite
 * link is read from the backend's outbox, the teammate signs in with that
 * address in a second browser context and joins; as Editor they can rename
 * the team's show, as Viewer they cannot (403), and once removed the show is
 * gone for them (404). Server-side rules: backend services/workspaceAccess.ts.
 *
 * The backend MUST run with EMAIL_MODE=outbox (e2e/README.md); this file
 * checks /health/live first. It leaves the host back in their own workspace
 * and removes the team and its show at the end.
 */

const API = process.env.E2E_API_URL ?? 'https://localhost:8000';
const OUTBOX = process.env.E2E_OUTBOX_DIR ?? path.resolve(__dirname, '../backend/.outbox');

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

/** No team left over from an earlier run, and both people back in their own workspace. */
function cleanTeams(prefix: string): void {
  const host = userId(E2E.email);
  const mate = userId(E2E_PRODUCER.email);
  mongo(`const ids = db.workspaces.find({ownerId:ObjectId("${host}"), personalOf:{$exists:false}, name:/^${prefix}/}).toArray().map((w) => w._id);
db.projects.deleteMany({workspaceId:{$in:ids}}); db.workspaceinvites.deleteMany({workspaceId:{$in:ids}}); db.workspaces.deleteMany({_id:{$in:ids}});
db.users.updateMany({_id:{$in:[ObjectId("${host}"),ObjectId("${mate}")]}},{$unset:{currentWorkspaceId:1}})`);
}

test.beforeAll(async () => {
  const prev = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; // the local API uses the dev certificate
  try {
    const live = (await (await fetch(`${API}/health/live`)).json()) as { emailOutbox?: boolean };
    if (!live.emailOutbox) throw new Error('The backend is sending real email. Restart it with EMAIL_MODE=outbox (e2e/README.md) before running team-workspace.spec.ts.');
  } finally {
    if (prev === undefined) delete process.env.NODE_TLS_REJECT_UNAUTHORIZED; else process.env.NODE_TLS_REJECT_UNAUTHORIZED = prev;
  }
  ensureProducerAccount();
  cleanTeams('E2E team');
});

test.afterAll(() => cleanTeams('E2E team'));

async function makeTeam(page: Page, name: string): Promise<string> {
  await page.goto('/dashboard/settings?s=team');
  await page.getByTestId('workspace-switcher').click({ timeout: 120_000 });
  await page.getByRole('menuitem', { name: 'New team workspace' }).click();
  await page.getByLabel('Team name').fill(name);
  await page.getByRole('button', { name: 'Make team workspace' }).click();
  await expect(page.getByTestId('workspace-switcher')).toHaveAccessibleName(`Workspace: ${name}`, { timeout: 60_000 });
  const list = await api(page, 'GET', '/api/workspaces');
  return String(list.json.current);
}

async function inviteLink(page: Page, email: string, sentBefore: number): Promise<string> {
  await page.getByTestId('invite-email').fill(email);
  await page.getByTestId('invite-role').selectOption('editor');
  await page.getByTestId('invite-send').click();
  await expect(page.getByTestId('invite-note')).toContainText(`Invite sent to ${email.toLowerCase()}`);
  await expect(page.getByTestId('invite-row').filter({ hasText: email.toLowerCase() })).toBeVisible();
  await expect.poll(() => outbox(email).length, { timeout: 30_000 }).toBeGreaterThan(sentBefore);
  const mail = outbox(email)[outbox(email).length - 1];
  const link = (mail.text?.match(/https?:\/\/\S+\/team-invite\/[\w-]+/) ?? [''])[0];
  expect(link).not.toBe('');
  return new URL(link).pathname;
}

test('invite a teammate, roles reach the show, removal takes access away', async ({ page, browser }) => {
  const team = `E2E team ${Date.now()}`;
  await signIn(page);
  const teamId = await makeTeam(page, team);
  const made = await api(page, 'POST', '/api/projects', { name: 'E2E team show' });
  expect(made.status).toBe(201);
  const showId = String((made.json.show as { id: string }).id);

  const invitePath = await inviteLink(page, E2E_PRODUCER.email, outbox(E2E_PRODUCER.email).length);

  // The teammate opens the link signed out, signs in with the invited address, and joins.
  const mate = await newPerson(browser);
  try {
    await mate.page.goto(invitePath);
    await expect(mate.page.getByRole('heading', { name: team })).toBeVisible({ timeout: 120_000 });
    await mate.page.getByTestId('invite-signin').click();
    await mate.page.getByPlaceholder('you@example.com').fill(E2E_PRODUCER.email);
    await mate.page.getByPlaceholder('Enter your password').fill(E2E_PRODUCER.password);
    await mate.page.getByPlaceholder('Enter your password').press('Enter');
    await mate.page.waitForURL((u) => u.pathname === invitePath, { timeout: 120_000 });
    await mate.page.getByTestId('invite-accept').click({ timeout: 60_000 });
    await mate.page.waitForURL((u) => u.pathname === '/dashboard', { timeout: 120_000 });
    await expect(mate.page.getByTestId('workspace-switcher')).toHaveAccessibleName(`Workspace: ${team}`, { timeout: 60_000 });

    // Editor: sees and changes the team's show.
    const shows = await api(mate.page, 'GET', '/api/projects');
    expect((shows.json.shows as Array<{ id: string }>).map((s) => s.id)).toContain(showId);
    expect((await api(mate.page, 'PATCH', `/api/projects/${showId}`, { name: 'Renamed by editor' })).status).toBe(200);

    // The host makes them a Viewer: they still see it, but cannot change it.
    await page.goto('/dashboard/settings?s=team');
    const row = page.getByTestId('member-row').filter({ hasText: E2E_PRODUCER.email });
    await row.getByRole('combobox').selectOption('viewer');
    await expect.poll(async () => (await api(mate.page, 'PATCH', `/api/projects/${showId}`, { name: 'Viewer try' })).status, { timeout: 15_000 }).toBe(403);
    expect((await api(mate.page, 'GET', '/api/projects')).json.shows as Array<{ id: string }>).toEqual(expect.arrayContaining([expect.objectContaining({ id: showId })]));

    // Removed: the show is gone for them, and they are back in their own workspace.
    await row.getByRole('button', { name: 'Remove' }).click();
    await row.getByRole('button', { name: 'Yes' }).click();
    await expect(page.getByTestId('member-row').filter({ hasText: E2E_PRODUCER.email })).toHaveCount(0, { timeout: 15_000 });
    expect((await api(mate.page, 'PATCH', `/api/projects/${showId}`, { name: 'After removal' })).status).toBe(404);
    const after = await api(mate.page, 'GET', '/api/projects');
    expect((after.json.shows as Array<{ id: string }>).map((s) => s.id)).not.toContain(showId);
    const theirs = await api(mate.page, 'GET', '/api/workspaces');
    expect(theirs.json.current).not.toBe(teamId);
  } finally {
    await mate.ctx.close();
    await api(page, 'DELETE', `/api/projects/${showId}`);
  }
});
