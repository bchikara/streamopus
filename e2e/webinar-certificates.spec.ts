import fs from 'node:fs';
import path from 'node:path';
import { test, expect, type Page } from './support/test';
import { SIGNED_OUT, mongo, signIn } from './support/helpers';

/**
 * Attendance certificates end to end, emails read from the backend's outbox.
 *
 * The backend MUST run with EMAIL_MODE=outbox (e2e/README.md); beforeAll
 * stops unless /health/live says emailOutbox: true. Every address is on
 * example.test.
 *
 * Covers: host turns on certificates on the registration page and edits the
 * wording (the live preview follows); a registrant's watch heartbeats while
 * the show streams (first beat no credit, a duplicate ignored, the next one
 * credited from the server's clock); after the show Issue now issues to the
 * attendee only; the email carries a PDF (header, xref, trailer); the public
 * /certificate/<code> page verifies it; revoke shows Revoked and the PDF
 * answers 410; the attendance CSV lists minutes watched; deleting the booking
 * deletes the certificates.
 */

const API = process.env.E2E_API_URL ?? 'https://localhost:8000';
const OUTBOX = process.env.E2E_OUTBOX_DIR ?? path.resolve(__dirname, '../backend/.outbox');

interface Mail { to: string; subject: string; text?: string; attachments?: Array<{ filename: string; contentType: string; file: string }> }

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

async function beat(page: Page, token: string, kind: 'live' | 'replay'): Promise<{ counted: boolean; liveMinutes: number }> {
  return page.evaluate(async ({ api, token, kind }) => (await fetch(`${api}/api/webinars/watch/${token}/heartbeat`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind }) })).json(), { api: API, token, kind });
}

async function registerViewer(page: Page, publicId: string, name: string, email: string): Promise<string> {
  const r = await page.evaluate(async ({ api, publicId, name, email }) => (await fetch(`${api}/api/webinars/public/${publicId}/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, email, consent: true, answers: {}, timezone: 'UTC', website: '' }),
  })).json() as Promise<{ watchUrl?: string }>, { api: API, publicId, name, email });
  return (r.watchUrl ?? '').split('/watch/').pop() ?? '';
}

test.beforeAll(async () => {
  const prev = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
  try {
    const live = (await (await fetch(`${API}/health/live`)).json()) as { emailOutbox?: boolean };
    if (!live.emailOutbox) throw new Error('The backend is sending real email. Restart it with EMAIL_MODE=outbox before running webinar-certificates.spec.ts.');
  } finally {
    if (prev === undefined) delete process.env.NODE_TLS_REJECT_UNAUTHORIZED; else process.env.NODE_TLS_REJECT_UNAUTHORIZED = prev;
  }
});

test('heartbeats, attendance rule, issue, PDF email, verify, revoke, CSV', async ({ page, browser }) => {
  test.setTimeout(240_000);
  const stamp = Date.now();
  const title = `E2E certificates ${stamp}`;
  const attendee = `attendee-${stamp}@example.test`;
  const dropper = `dropper-${stamp}@example.test`;
  const today = new Date().toISOString().slice(0, 10);
  await signIn(page);
  await page.goto('/dashboard');
  const made = await api(page, 'POST', '/api/sessions', { name: title, date: `${today}T00:00:00.000Z`, startTime: '00:00', endTime: '23:59', timezone: 'UTC' });
  expect(made.status).toBe(201);
  const sessionId = String((made.json.session as { id?: string; _id?: string }).id ?? (made.json.session as { _id?: string })._id);
  const visitor = await browser.newContext({ ignoreHTTPSErrors: true, storageState: SIGNED_OUT });
  const v = await visitor.newPage();

  try {
    const saved = await api(page, 'PUT', `/api/webinars/session/${sessionId}`, {});
    const publicId = String((saved.json.webinar as { publicId: string }).publicId);

    // Host turns certificates on and edits the wording; the preview follows as they type.
    await page.goto(`/dashboard/schedule/${sessionId}/registration`);
    await page.getByRole('button', { name: 'Turn on certificates' }).click();
    await expect(page.getByLabel('Certificate preview')).toBeVisible({ timeout: 30_000 });
    await page.getByLabel('Title', { exact: true }).fill('Certificate of Completion');
    await expect(page.getByLabel('Certificate preview')).toContainText('Certificate of Completion');
    await page.getByLabel('Minimum minutes watched').fill('2');
    await page.getByRole('radio', { name: 'Modern' }).click();
    await page.getByRole('button', { name: 'Save certificate' }).click();
    await expect(page.getByText('Saved')).toBeVisible();

    // Two registrants; the show is streaming (an open stream run).
    await v.goto('/');
    const tokenA = await registerViewer(v, publicId, 'Ada Attendee', attendee);
    const tokenB = await registerViewer(v, publicId, 'Dee Dropper', dropper);
    expect(tokenA).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const runId = mongo(`print(db.streamruns.insertOne({userId:ObjectId("${'0'.repeat(24)}"),sessionId:"${sessionId}",startedAt:new Date(Date.now()-600000),createdAt:new Date(),updatedAt:new Date()}).insertedId.toString())`);

    // Heartbeats: first starts a stretch, an immediate repeat is ignored, the next 30 s later is credited.
    expect((await beat(v, tokenA, 'live')).counted).toBe(false);
    expect((await beat(v, tokenA, 'live')).counted).toBe(false);
    mongo(`db.registrants.updateOne({email:"${attendee}"},{$set:{"watch.beatAt":new Date(Date.now()-30000)}})`);
    expect((await beat(v, tokenA, 'live')).counted).toBe(true);
    expect(Number(mongo(`print(db.registrants.findOne({email:"${attendee}"}).watch.liveSec)`))).toBeGreaterThanOrEqual(29);
    // Replay beats do not count while the show is live.
    expect((await beat(v, tokenB, 'replay')).counted).toBe(false);

    // Ada reaches the 2-minute minimum; Dee watched one minute.
    mongo(`db.registrants.updateOne({email:"${attendee}"},{$set:{"watch.liveSec":150}})`);
    mongo(`db.registrants.updateOne({email:"${dropper}"},{$set:{"watch.liveSec":60}})`);

    // The show ends; Issue now gives Ada a certificate and not Dee.
    mongo(`db.streamruns.updateOne({_id:ObjectId("${runId}")},{$set:{endedAt:new Date()}})`);
    mongo(`db.sessions.updateOne({_id:ObjectId("${sessionId}")},{$set:{status:"ended",endedAt:new Date()}})`);
    await page.reload();
    await page.getByRole('button', { name: 'Issue now' }).click();
    await expect(page.getByText('Issued 1 certificate')).toBeVisible({ timeout: 30_000 });
    expect(mongo(`db.certificates.countDocuments({sessionId:ObjectId("${sessionId}")})`)).toBe('1');

    // The email carries the PDF.
    await expect.poll(() => outbox(attendee).filter((m) => m.subject.startsWith('Your certificate')).length, { timeout: 30_000 }).toBe(1);
    expect(outbox(dropper).some((m) => m.subject.startsWith('Your certificate'))).toBe(false);
    const mail = outbox(attendee).find((m) => m.subject.startsWith('Your certificate')) as Mail;
    const att = mail.attachments?.[0];
    expect(att?.contentType).toBe('application/pdf');
    const pdf = fs.readFileSync(path.join(OUTBOX, att?.file ?? '')).toString('latin1');
    expect(pdf.startsWith('%PDF-1.4')).toBe(true);
    expect(pdf).toMatch(/xref\n0 \d+\n/);
    expect(pdf).toMatch(/trailer\n<< \/Size \d+ \/Root 1 0 R/);
    expect(pdf.trimEnd().endsWith('%%EOF')).toBe(true);
    const code = (mail.text?.match(/CUE-[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}/) ?? [''])[0];
    expect(code).not.toBe('');

    // Public verification, signed out; the watch page offers the certificate.
    await v.goto(`/certificate/${code.toLowerCase()}`);
    await expect(v.getByText('Verified certificate of attendance')).toBeVisible({ timeout: 60_000 });
    await expect(v.getByText('Ada Attendee')).toBeVisible();
    await expect(v.getByText(title)).toBeVisible();
    await expect(v.getByText(attendee)).toHaveCount(0);
    await v.goto(`/watch/${tokenA}`);
    await expect(v.getByText('Your certificate of attendance')).toBeVisible({ timeout: 60_000 });

    // Host: attendance CSV with minutes.
    await page.reload();
    const [csvFile] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Attendance CSV' }).click()]);
    const csv = fs.readFileSync(await csvFile.path() as string, 'utf8');
    expect(csv).toContain(`"${attendee}","2","0","Yes","${code}"`);
    expect(csv).toContain(`"${dropper}","1","0","No"`);

    // Revoke (asks once inline), then the public page says so and the PDF is gone.
    await page.getByRole('button', { name: 'Revoke' }).click();
    await page.getByRole('button', { name: 'Confirm revoke' }).click();
    await expect(page.getByRole('button', { name: 'Restore' })).toBeVisible({ timeout: 30_000 });
    await v.goto(`/certificate/${code}`);
    await expect(v.getByText('This certificate was revoked by the host')).toBeVisible({ timeout: 60_000 });
    const gone = await v.evaluate(async ({ api, code }) => (await fetch(`${api}/api/webinars/certificates/${code}/pdf`)).status, { api: API, code });
    expect(gone).toBe(410);

    mongo(`db.streamruns.deleteOne({_id:ObjectId("${runId}")})`);
  } finally {
    await visitor.close();
    await api(page, 'DELETE', `/api/sessions/${sessionId}`);
    expect(mongo(`db.certificates.countDocuments({sessionId:ObjectId("${sessionId}")})`)).toBe('0');
  }
});
