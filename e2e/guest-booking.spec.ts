import fs from 'node:fs';
import path from 'node:path';
import { request as pwRequest, type APIRequestContext } from '@playwright/test';
import { test, expect } from './support/test';
import { API_URL, E2E, mongo, newPerson, signIn } from './support/helpers';

/**
 * Guest booking (backend services/guestBooking/, tracker pod-guest-booking):
 * the host makes a booking page and a release in Settings > Guest booking; a
 * guest books a slot on /book/<slug> and the session appears for the host;
 * two parallel bookings of one slot: one wins; the guest moves the booking
 * from their own link; the guest signs the release in the green room and the
 * host's guest list shows it signed.
 *
 * The guest's manage link is only ever emailed (security review 2026-12-11):
 * the specs read it from the outbox (EMAIL_MODE=outbox, E2E_OUTBOX_DIR).
 */
const OUTBOX = process.env.E2E_OUTBOX_DIR ?? path.resolve(__dirname, '../backend/.outbox');

/** The /booking/<token> link from the newest booking confirmation to this address. */
function tokenFromEmail(to: string): string | undefined {
  const mails = fs.readdirSync(OUTBOX).filter((f) => f.endsWith('.json')).sort()
    .map((f) => JSON.parse(fs.readFileSync(path.join(OUTBOX, f), 'utf8')) as { to: string; kind?: string; text?: string })
    .filter((m) => m.to === to && m.kind === 'booking_confirmed');
  const m = /\/booking\/([A-Za-z0-9_.-]+)/.exec(mails[mails.length - 1]?.text ?? '');
  return m?.[1];
}

const PROJECT = 'ObjectId("6af40471c845a38a4dc6ee18")';
const SLUG = 'e2e-guests';
const hostId = () => mongo(`print(db.users.findOne({email:"${E2E.email}"})._id.toString())`);

function cleanBookings(): void {
  const host = hostId();
  mongo(`const ids = db.guestbookings.find({hostId:ObjectId("${host}")}).toArray().map(b => b.sessionId);
    db.sessions.deleteMany({_id:{$in:ids}}); db.guestbookings.deleteMany({hostId:ObjectId("${host}")}); db.releasesignatures.deleteMany({hostId:ObjectId("${host}")});
    db.bookingpages.deleteMany({userId:ObjectId("${host}")}); db.releaseforms.deleteMany({userId:ObjectId("${host}")}); db.bookinglocks.deleteMany({})`);
}

/** Every day, all day, no notice, no buffer: the open times are predictable. */
function openAllDay(): void {
  const windows = [0, 1, 2, 3, 4, 5, 6].map((d) => `{day:${d},from:"00:00",to:"24:00"}`).join(',');
  mongo(`db.bookingpages.updateOne({projectId:${PROJECT}},{$set:{slug:"${SLUG}",windows:[${windows}],noticeHours:1,bufferMin:0,durationMin:60,horizonDays:14,timezone:"UTC",open:true}})`);
}

async function api(): Promise<APIRequestContext> {
  return pwRequest.newContext({ baseURL: API_URL, ignoreHTTPSErrors: true });
}

async function openSlots(r: APIRequestContext): Promise<number[]> {
  const res = await r.get(`/api/guest-booking/public/${SLUG}/slots`);
  expect(res.ok()).toBe(true);
  return ((await res.json()) as { slots: number[] }).slots;
}

const guest = (n: string) => ({ name: `Booked ${n}`, email: `booked-${n}@example.test`, bio: '', topics: 'Tape' });

async function bookByApi(r: APIRequestContext, start: number, n: string, signedName?: string): Promise<{ status: number; token?: string }> {
  const res = await r.post(`/api/guest-booking/public/${SLUG}/book`, { data: { start, timezone: 'Europe/Berlin', guest: guest(n), answers: {}, ...(signedName ? { signature: { agree: true, signedName } } : {}) } });
  const body = (await res.json()) as Record<string, unknown>;
  expect(body.token).toBeUndefined();
  return { status: res.status(), token: res.status() === 201 ? tokenFromEmail(guest(n).email) : undefined };
}

test.describe.configure({ mode: 'serial' });

test.beforeAll(() => { cleanBookings(); });
test.afterAll(() => { cleanBookings(); });

test('the host makes a page and a release; a guest books a slot and the session appears for the host', async ({ page: host, browser }) => {
  await signIn(host);
  await host.goto('/dashboard/settings?s=guests');
  await host.getByTestId('tab-releases').click();
  await host.getByTestId('release-from-template').click();
  await expect(host.getByTestId('release-text')).toHaveValue(/DRAFT: replace with your own release/);
  await host.getByTestId('tab-pages').click();
  await host.getByTestId('new-page-show').selectOption({ label: 'Testing recording and' });
  await host.getByTestId('new-page').click();
  const editor = host.getByTestId('page-editor');
  await expect(editor).toBeVisible();
  await editor.getByTestId('page-release').selectOption({ index: 1 });
  await editor.getByTestId('page-save').click();
  await expect(editor.getByRole('status')).toHaveText('Saved');
  openAllDay();

  const { ctx, page: g } = await newPerson(browser);
  try {
    await g.goto(`/book/${SLUG}`);
    await g.getByTestId('slot-picker').locator('[data-slot]').first().click();
    await g.getByTestId('guest-name').fill('Booked Page Guest');
    await g.getByTestId('guest-email').fill('booked-page@example.test');
    await g.getByTestId('guest-topics').fill('Analog tape and why it sounds warm');
    await g.getByTestId('booking-submit').click();
    await expect(g.getByTestId('booking-done')).toContainText("You're booked");
    await expect(g.getByTestId('booking-email-note')).toContainText('booked-page@example.test');
  } finally { await ctx.close(); }

  const sessionId = mongo(`print(db.guestbookings.findOne({"guest.email":"booked-page@example.test"}).sessionId.toString())`);
  expect(mongo(`const s = db.sessions.findOne({_id:ObjectId("${sessionId}")}); print(s.status + "|" + s.projectId + "|" + s.invitees[0].email)`))
    .toBe('scheduled|6af40471c845a38a4dc6ee18|booked-page@example.test');
  await host.goto('/dashboard/settings?s=guests');
  const row = host.locator('[data-guest="booked-page@example.test"]');
  await expect(row).toContainText('Booked Page Guest');
  await expect(row.getByTestId('release-status')).toHaveAttribute('data-status', 'unsigned');
  await expect(row.getByRole('link', { name: 'Session' })).toBeVisible();
});

test('two parallel bookings of one slot: one wins', async () => {
  const [a, b] = [await api(), await api()];
  try {
    const slots = await openSlots(a);
    const target = slots[3];
    const results = await Promise.all([bookByApi(a, target, 'race-a'), bookByApi(b, target, 'race-b')]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(mongo(`print(db.guestbookings.countDocuments({startAt:new Date(${target}), status:"booked"}))`)).toBe('1');
    expect(await openSlots(a)).not.toContain(target);
  } finally { await a.dispose(); await b.dispose(); }
});

test('the guest moves their booking from their own link', async ({ browser }) => {
  const r = await api();
  const slots = await openSlots(r);
  const made = await bookByApi(r, slots[5], 'mover', 'Booked Mover');
  await r.dispose();
  expect(made.status).toBe(201);
  const { ctx, page: g } = await newPerson(browser);
  try {
    await g.goto(`/booking/${made.token}`);
    const before = await g.getByTestId('booking-when').innerText();
    // Opening the link verifies nothing; the guest confirms the booking-form signature explicitly.
    const confirmedAt = () => mongo(`print(db.guestbookings.findOne({_id:ObjectId("${made.token?.split('.')[0]}")}).signatureConfirmedAt)`);
    expect(confirmedAt()).toBe('null');
    await g.getByTestId('confirm-signature-yes').click();
    await expect(g.getByTestId('release-signed')).toContainText('Signed by Booked Mover');
    expect(confirmedAt()).not.toBe('null');
    await g.getByTestId('reschedule').click();
    await g.getByTestId('slot-picker').locator('[data-slot]').nth(2).click();
    await g.getByTestId('move-confirm').click();
    await expect(g.getByTestId('booking-when')).not.toHaveText(before);
    const id = made.token?.split('.')[0];
    expect(mongo(`const b = db.guestbookings.findOne({_id:ObjectId("${id}")}); print(b.rescheduledCount + "|" + (b.startAt.getTime() !== ${slots[5]}))`)).toBe('1|true');
    expect(Number(mongo(`print(db.sessions.findOne({_id:db.guestbookings.findOne({_id:ObjectId("${id}")}).sessionId}).inviteSequence)`))).toBeGreaterThanOrEqual(1);
  } finally { await ctx.close(); }
});

test('the guest signs the release in the green room and the host sees it signed', async ({ page: host, browser }) => {
  const r = await api();
  const slots = await openSlots(r);
  const made = await bookByApi(r, slots[7], 'signer');
  await r.dispose();
  expect(made.status).toBe(201);
  const id = made.token?.split('.')[0];
  const share = mongo(`print(db.sessions.findOne({_id:db.guestbookings.findOne({_id:ObjectId("${id}")}).sessionId}).shareToken)`);
  const { ctx, page: g } = await newPerson(browser);
  try {
    await g.goto(`/join/${share}?b=${encodeURIComponent(made.token ?? '')}`);
    await g.getByLabel('Your name').fill('Booked signer', { timeout: 120_000 });
    await g.getByRole('button', { name: /Join now/i }).click();
    const card = g.getByTestId('green-room-release');
    await expect(card).toContainText('asks you to sign the guest release', { timeout: 120_000 });
    await card.getByTestId('release-agree').check();
    await card.getByTestId('release-name').fill('Booked Signer');
    await card.getByTestId('release-sign').click();
    await expect(card.getByTestId('release-signed')).toContainText('Signed by Booked Signer');
  } finally { await ctx.close(); }
  expect(mongo(`const s = db.releasesignatures.findOne({bookingId:ObjectId("${id}")}); print(s.via + "|" + s.version + "|" + (s.userId !== null))`)).toBe('greenroom|1|true');
  await signIn(host);
  await host.goto('/dashboard/settings?s=guests');
  const row = host.locator('[data-guest="booked-signer@example.test"]');
  await expect(row.getByTestId('release-status')).toHaveAttribute('data-status', 'signed');
  await expect(row.getByRole('link', { name: 'Release PDF' })).toBeVisible();
});
