import fs from 'node:fs';
import path from 'node:path';
import { test, expect, type Page } from './support/test';
import { SIGNED_OUT, mongo, signIn } from './support/helpers';

/**
 * Webinar registration end to end, emails read from the backend's outbox.
 *
 * The backend MUST run with EMAIL_MODE=outbox (e2e/README.md); beforeAll
 * stops unless /health/live says emailOutbox: true. Every address is on
 * example.test, which the backend never sends to in any mode.
 *
 * Covers: host turns on registration with custom questions and a capacity;
 * a signed-out visitor registers (required question enforced); the
 * confirmation with a PUBLISH calendar file and a personal watch link lands in
 * the outbox; the watch link before the show (countdown) and after it (ended,
 * then replay once a finished-show recording exists, then expired); the host's
 * table and CSV export; closed registration refuses new sign-ups.
 */

const API = process.env.E2E_API_URL ?? 'https://localhost:8000';
const OUTBOX = process.env.E2E_OUTBOX_DIR ?? path.resolve(__dirname, '../backend/.outbox');

interface Mail { to: string; subject: string; text?: string; icalEvent?: { method: string; content: string } }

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

test.beforeAll(async () => {
  const prev = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
  try {
    const live = (await (await fetch(`${API}/health/live`)).json()) as { emailOutbox?: boolean };
    if (!live.emailOutbox) throw new Error('The backend is sending real email. Restart it with EMAIL_MODE=outbox before running webinar-registration.spec.ts.');
  } finally {
    if (prev === undefined) delete process.env.NODE_TLS_REJECT_UNAUTHORIZED; else process.env.NODE_TLS_REJECT_UNAUTHORIZED = prev;
  }
});

test('register signed out, confirmation, watch link before and after, CSV, closed registration', async ({ page, browser }) => {
  test.setTimeout(240_000);
  const stamp = Date.now();
  const title = `E2E webinar ${stamp}`;
  const email = `viewer-${stamp}@example.test`;
  const day = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
  await signIn(page);
  await page.goto('/dashboard');
  const made = await api(page, 'POST', '/api/sessions', { name: title, date: `${day}T00:00:00.000Z`, startTime: '15:00', endTime: '16:00', timezone: 'UTC', description: 'Launch and Q&A' });
  expect(made.status).toBe(201);
  const sessionId = String((made.json.session as { id?: string; _id?: string }).id ?? (made.json.session as { _id?: string })._id);
  const visitor = await browser.newContext({ ignoreHTTPSErrors: true, storageState: SIGNED_OUT });
  const v = await visitor.newPage();

  try {
    // Host turns registration on from the booking, then adds questions and a capacity.
    await page.goto(`/dashboard/schedule/${sessionId}/registration`);
    await page.getByRole('button', { name: 'Turn on registration' }).click();
    await expect(page.getByRole('heading', { name: 'Registration page' })).toBeVisible();
    const saved = await api(page, 'PUT', `/api/webinars/session/${sessionId}`, {
      capacity: 5,
      fields: [
        { id: 'company', label: 'Company', type: 'text', required: true },
        { id: 'role', label: 'Role', type: 'choice', required: false, options: ['Creator', 'Marketer'] },
        { id: 'coc', label: 'I accept the code of conduct', type: 'checkbox', required: true },
      ],
    });
    expect(saved.status).toBe(200);
    const publicId = String((saved.json.webinar as { publicId: string }).publicId);

    // Signed out: the public page, time shown, a required question enforced, then registered.
    await v.goto(`/register/${publicId}`);
    await expect(v.getByRole('heading', { name: title })).toBeVisible({ timeout: 60_000 });
    await expect(v.getByText('5 spots left')).toBeVisible();
    await v.getByLabel('Your name').fill('Sam Viewer');
    await v.getByLabel('Email', { exact: true }).fill(email);
    await v.getByLabel('Role (optional)').selectOption('Creator');
    await v.getByLabel('I accept the code of conduct').check();
    await v.getByLabel(/I agree to receive emails/).check();
    await v.getByRole('button', { name: 'Register' }).click();
    await expect(v.getByText('"Company" is required.').first()).toBeVisible();
    await v.getByLabel('Company').fill('Acme');
    await v.getByRole('button', { name: 'Register' }).click();
    await expect(v.getByText('You are registered')).toBeVisible();

    // Confirmation in the outbox, with a PUBLISH calendar file and the personal watch link.
    await expect.poll(() => outbox(email).length, { timeout: 30_000 }).toBeGreaterThanOrEqual(1);
    const confirm = outbox(email)[0];
    expect(confirm.subject).toContain(title);
    expect(confirm.icalEvent?.method).toBe('PUBLISH');
    expect(confirm.text).toContain('unsubscribe=1');
    const watch = new URL((confirm.text?.match(/https?:\/\/\S+\/watch\/[A-Za-z0-9_-]{43}/) ?? [''])[0]).pathname;
    expect(watch).toMatch(/^\/watch\/[A-Za-z0-9_-]{43}$/);
    const token = watch.split('/').pop() as string;
    expect(mongo(`db.registrants.countDocuments({tokenHash:"${token}"})`)).toBe('0');

    // Before the show: the countdown.
    await v.goto(watch);
    await expect(v.getByText(/Starts in/)).toBeVisible({ timeout: 60_000 });
    await expect(v.getByText('You are registered, Sam Viewer.', { exact: false })).toBeVisible();

    // Host: the table and the CSV.
    await page.reload();
    // exact: the Attendees section (attendee analytics) also shows the person, name and email in one cell.
    await expect(page.getByRole('cell', { name: email, exact: true })).toBeVisible({ timeout: 30_000 });
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export CSV' }).click()]);
    const csv = fs.readFileSync(await download.path() as string, 'utf8');
    expect(csv).toContain('"Company"');
    expect(csv).toContain(`"${email}"`);
    expect(csv).toContain('"Acme"');

    // The host opened the studio days ahead and left: the idle close used to mark the session ended.
    // A session ended before its start without ever going on air is still upcoming (backend utils/idleClose.ts).
    const ended = new Date(Date.now() - 3600000).toISOString();
    mongo(`db.sessions.updateOne({_id:ObjectId("${sessionId}")},{$set:{status:"ended",endedAt:new Date("${ended}")}})`);
    await v.goto(`/register/${publicId}`);
    await expect(v.getByRole('button', { name: 'Register' })).toBeVisible({ timeout: 60_000 });
    await expect(v.getByText('This event has happened')).toHaveCount(0);
    await v.goto(watch);
    await expect(v.getByText(/Starts in/)).toBeVisible({ timeout: 60_000 });

    // After the show really went out (a stream ran) without a replay file: ended.
    mongo(`db.streamruns.insertOne({egressId:"e2e-run-${stamp}",sessionId:"${sessionId}",userId:ObjectId(),startedAt:new Date(Date.now()-7200000),endedAt:new Date("${ended}")})`);
    await v.goto(`/register/${publicId}`);
    await expect(v.getByText('This event has happened')).toBeVisible({ timeout: 60_000 });
    await v.goto(watch);
    await expect(v.getByText('The show has ended')).toBeVisible({ timeout: 60_000 });

    // A finished-show recording exists: the replay plays from the signed link.
    const recId = mongo(`print(db.recordings.insertOne({name:"${title}",sessionId:ObjectId("${sessionId}"),status:"ready",createdAt:new Date(),updatedAt:new Date()}).insertedId.toString())`);
    mongo(`db.tracks.insertOne({recordingId:ObjectId("${recId}"),sourceType:"program",name:"e2e program",s3Key:"program/e2e/${stamp}.mp4",createdAt:new Date(),updatedAt:new Date()})`);
    await v.goto(watch);
    await expect(v.getByLabel('Replay')).toBeVisible({ timeout: 60_000 });
    const replay = await v.evaluate(async ({ api, token }) => (await fetch(`${api}/api/webinars/watch/${token}/replay?json=1`)).json() as Promise<{ url?: string }>, { api: API, token });
    expect(replay.url).toContain(`program/e2e/${stamp}.mp4`);

    // Time-limited access: one day, the show ended two days ago.
    await api(page, 'PUT', `/api/webinars/session/${sessionId}`, { replay: { enabled: true, expiresDays: 1 } });
    mongo(`db.sessions.updateOne({_id:ObjectId("${sessionId}")},{$set:{endedAt:new Date(Date.now()-2*86400000)}})`);
    await v.goto(watch);
    await expect(v.getByText('The replay has ended')).toBeVisible({ timeout: 60_000 });

    // Unsubscribe from the email link, with undo.
    await v.goto(`${watch}?unsubscribe=1`);
    await v.getByRole('button', { name: 'Stop emails for this event' }).click();
    await expect(v.getByText('You will not get more emails about this event.')).toBeVisible();

    // Closed registration: back to scheduled, host closes, visitors see it closed.
    mongo(`db.sessions.updateOne({_id:ObjectId("${sessionId}")},{$set:{status:"scheduled"},$unset:{endedAt:1}})`);
    await page.reload();
    await page.getByRole('button', { name: 'Close registration' }).click();
    await expect(page.getByRole('button', { name: 'Reopen registration' })).toBeVisible();
    await v.goto(`/register/${publicId}`);
    await expect(v.getByText('Registration is closed')).toBeVisible({ timeout: 60_000 });
    const refused = await v.evaluate(async ({ api, publicId }) => (await fetch(`${api}/api/webinars/public/${publicId}/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Late', email: 'late@example.test', consent: true, answers: { company: 'A', coc: true } }) })).status, { api: API, publicId });
    expect(refused).toBe(409);

    mongo(`db.tracks.deleteMany({recordingId:ObjectId("${recId}")}); db.recordings.deleteOne({_id:ObjectId("${recId}")})`);
  } finally {
    await visitor.close();
    mongo(`db.streamruns.deleteMany({egressId:"e2e-run-${stamp}"})`);
    // Deleting the booking deletes its registration page and registrants.
    await api(page, 'DELETE', `/api/sessions/${sessionId}`);
    expect(mongo(`db.registrants.countDocuments({sessionId:ObjectId("${sessionId}")})`)).toBe('0');
  }
});
