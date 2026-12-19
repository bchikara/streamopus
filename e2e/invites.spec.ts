import fs from 'node:fs';
import path from 'node:path';
import { test, expect, type Page } from './support/test';
import { SIGNED_OUT, signIn } from './support/helpers';

/**
 * Invites by email, read back from the backend's outbox instead of a mailbox.
 *
 * The backend MUST run with EMAIL_MODE=outbox (e2e/README.md). Before anything
 * that could send, this file asks /health/live and stops unless the backend
 * says emailOutbox: true. Every address here is on example.test, which the
 * backend refuses to send to in any mode, so no real mail can go out even if
 * that check were skipped.
 *
 * Covers: invite -> REQUEST calendar file; moved time -> REQUEST with the same
 * UID and a higher SEQUENCE; one person removed -> CANCEL for them only;
 * booking cancelled -> CANCEL with the same UID and a higher SEQUENCE; delete
 * after cancel sends nothing more.
 */

const API = process.env.E2E_API_URL ?? 'https://localhost:8000';
const OUTBOX = process.env.E2E_OUTBOX_DIR ?? path.resolve(__dirname, '../backend/.outbox');

interface Mail { id: string; to: string; subject: string; text?: string; icalEvent?: { method: string; content: string } }

function outbox(to: string): Mail[] {
  if (!fs.existsSync(OUTBOX)) return [];
  return fs.readdirSync(OUTBOX).filter((f) => f.endsWith('.json')).sort()
    .map((f) => JSON.parse(fs.readFileSync(path.join(OUTBOX, f), 'utf8')) as Mail)
    .filter((m) => m.to.toLowerCase() === to.toLowerCase());
}

/** Waits for the `n`th message (1-based) to `to`. */
async function nthMail(to: string, n: number): Promise<Mail> {
  await expect.poll(() => outbox(to).length, { timeout: 30_000, message: `message ${n} to ${to} in ${OUTBOX}` }).toBeGreaterThanOrEqual(n);
  return outbox(to)[n - 1];
}

const ics = (m: Mail, name: string) => m.icalEvent?.content.replace(/\r\n /g, '').split('\r\n').find((l) => l.startsWith(`${name}:`))?.slice(name.length + 1);

async function api(page: Page, method: string, url: string, body?: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
  return page.evaluate(async ({ api, method, url, body }) => {
    const r = await fetch(`${api}${url}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, json: (await r.json().catch(() => ({}))) as Record<string, unknown> };
  }, { api: API, method, url, body });
}

test.beforeAll(async () => {
  const prev = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; // the local API uses the dev certificate
  try {
    const live = (await (await fetch(`${API}/health/live`)).json()) as { emailOutbox?: boolean };
    if (!live.emailOutbox) throw new Error('The backend is sending real email. Restart it with EMAIL_MODE=outbox (e2e/README.md) before running invites.spec.ts.');
  } finally {
    if (prev === undefined) delete process.env.NODE_TLS_REJECT_UNAUTHORIZED; else process.env.NODE_TLS_REJECT_UNAUTHORIZED = prev;
  }
});

test('invite, move, remove and cancel keep one calendar event per person in step', async ({ page, browser }) => {
  const stamp = Date.now();
  const name = `E2E invites ${stamp}`;
  const guest = `guest-${stamp}@example.test`;
  const producer = `producer-${stamp}@example.test`;
  const day = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
  await signIn(page);
  await page.goto('/dashboard');
  const made = await api(page, 'POST', '/api/sessions', { name, date: `${day}T00:00:00.000Z`, startTime: '10:00', endTime: '11:00', timezone: 'UTC' });
  expect(made.status).toBe(201);
  const id = String((made.json.session as { _id?: string; id?: string }).id ?? (made.json.session as { _id?: string })._id);

  try {
    // Invite from the Bookings panel.
    await page.goto(`/dashboard/schedule?invite=${id}`);
    const sheet = page.getByRole('dialog', { name: `Invite people to ${name}` });
    await sheet.getByLabel('Email them').fill(guest, { timeout: 120_000 });
    await sheet.getByRole('button', { name: 'Send invite' }).click();
    await expect(sheet.getByText(`Invite sent to ${guest}.`)).toBeVisible();
    const invite = await nthMail(guest, 1);
    expect(invite.subject).toContain(name);
    expect(invite.text).toContain('/join/');
    expect(invite.icalEvent?.method).toBe('REQUEST');
    expect(ics(invite, 'METHOD')).toBe('REQUEST');
    expect(ics(invite, 'DTSTART')).toBe(`${day.replace(/-/g, '')}T100000Z`);
    const uid = ics(invite, 'UID');
    expect(uid).toBe(`${id}-${guest}@cue`);
    const seq0 = Number(ics(invite, 'SEQUENCE'));

    // The link in the email works for someone with no session: it opens this show's join page.
    const link = (invite.text.match(/https?:\/\/\S+\/join\/[A-Za-z0-9_-]+/) ?? [''])[0];
    expect(link).not.toBe('');
    const gctx = await browser.newContext({ ignoreHTTPSErrors: true, storageState: SIGNED_OUT });
    const visitor = await gctx.newPage();
    await visitor.goto(link);
    await expect(visitor.getByLabel('Your name')).toBeVisible({ timeout: 120_000 });
    await expect(visitor.getByText(name).first()).toBeVisible();
    await gctx.close();

    // Move the time: same event, higher SEQUENCE.
    expect((await api(page, 'PUT', `/api/sessions/${id}`, { startTime: '12:00', endTime: '13:00' })).status).toBe(200);
    const update = await nthMail(guest, 2);
    expect(update.subject).toMatch(/^New time: /);
    expect(ics(update, 'METHOD')).toBe('REQUEST');
    expect(ics(update, 'UID')).toBe(uid);
    expect(ics(update, 'DTSTART')).toBe(`${day.replace(/-/g, '')}T120000Z`);
    const seq1 = Number(ics(update, 'SEQUENCE'));
    expect(seq1).toBeGreaterThan(seq0);

    // A producer invited, then removed from the panel: only they get a CANCEL.
    expect((await api(page, 'POST', `/api/sessions/${id}/invites`, { emails: [producer], role: 'producer' })).status).toBe(200);
    const pInvite = await nthMail(producer, 1);
    expect(pInvite.text).toContain('producer');
    await page.goto(`/dashboard/schedule?invite=${id}`);
    await sheet.getByRole('button', { name: `Remove ${producer}` }).click({ timeout: 120_000 });
    const pCancel = await nthMail(producer, 2);
    expect(pCancel.subject).toMatch(/^Cancelled: /);
    expect(ics(pCancel, 'METHOD')).toBe('CANCEL');
    expect(ics(pCancel, 'UID')).toBe(ics(pInvite, 'UID'));
    expect(Number(ics(pCancel, 'SEQUENCE'))).toBeGreaterThan(Number(ics(pInvite, 'SEQUENCE')));
    expect(outbox(guest)).toHaveLength(2);
    await page.keyboard.press('Escape');

    // Cancel the booking from its menu: the guest's event is cancelled.
    await page.goto('/dashboard/schedule');
    await page.getByRole('button', { name: `More for ${name}` }).click({ timeout: 120_000 });
    await page.getByRole('menuitem', { name: 'Cancel booking' }).click();
    await page.getByRole('menuitem', { name: 'Yes, cancel it' }).click();
    const cancel = await nthMail(guest, 3);
    expect(cancel.subject).toMatch(/^Cancelled: /);
    expect(cancel.icalEvent?.method).toBe('CANCEL');
    expect(ics(cancel, 'METHOD')).toBe('CANCEL');
    expect(ics(cancel, 'STATUS')).toBe('CANCELLED');
    expect(ics(cancel, 'UID')).toBe(uid);
    expect(Number(ics(cancel, 'SEQUENCE'))).toBeGreaterThan(seq1);
  } finally {
    // Already cancelled: deleting sends nothing more.
    const before = outbox(guest).length;
    await api(page, 'DELETE', `/api/sessions/${id}`);
    await page.waitForTimeout(1500);
    expect(outbox(guest)).toHaveLength(before);
  }
});
