/**
 * Guest booking against a real local Mongo (services/guestBooking/): a page
 * per show, the release from Cue's draft template, open times that skip the
 * host's own sessions, a booking that makes a scheduled session with the
 * guest invited and emails both sides with a calendar invite, parallel
 * bookings of one slot where exactly one wins, manage links that only open
 * with the right token, reschedule (session moved, SEQUENCE raised, old time
 * open again), signing once and never changing the record, a new release
 * version showing as "signed an earlier version", the take warning for an
 * unsigned guest on stage, cancel, reminders sent once per start, the guest
 * list, the export leaving out link secrets, and account deletion.
 *
 *   run:   npx tsx src/services/guestBooking/__checks__/guest-booking-db.check.ts
 *   needs: a mongod (CHECK_MONGO_URI's server; its own database per run,
 *          dropped at the end). No Redis, no storage.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import dotenv from 'dotenv';
const OUTBOX = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-booking-outbox-'));
process.env.EMAIL_MODE = 'outbox';
process.env.EMAIL_OUTBOX_DIR = OUTBOX;
dotenv.config();
import mongoose from 'mongoose';
import type { Request, Response } from 'express';
import { closeCheckDb, openCheckDb } from '../../../utils/__checks__/checkDb';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}

type Mail = { to: string; kind?: string; subject: string; icalEvent?: { method: string; content: string } };
const mails = (): Mail[] => fs.readdirSync(OUTBOX).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(fs.readFileSync(path.join(OUTBOX, f), 'utf8')) as Mail);
const mailsTo = (to: string, kind: string): Mail[] => mails().filter((m) => m.to === to && m.kind === kind);

const HOST_EMAIL = 'host@example.test';
const HOUR = 3600_000;

async function setup() {
  const { default: User } = await import('../../../models/User');
  const { Project } = await import('../../../models/Project');
  const { createPage, updatePage } = await import('../pages');
  const { createForm } = await import('../releases');
  const host = await User.create({ name: 'Maya Host', email: HOST_EMAIL, password: 'x'.repeat(12), isEmailVerified: true });
  const project = await Project.create({ userId: host._id, name: 'Tape Talks' });
  const me = String(host._id);
  const page = await createPage(me, { projectId: String(project._id), timezone: 'America/New_York' });
  check(page.ok, 'page made for the show', page);
  if (!page.ok) throw new Error('no page');
  check((await createPage(me, { projectId: String(project._id) })).ok === false, 'one page per show');
  const form = await createForm(me, { fromTemplate: true, show: 'Tape Talks' });
  check(form.ok && form.value.version === 1 && form.value.text.includes('Tape Talks') && form.value.text.includes('Maya Host'), 'release from the draft template');
  if (!form.ok) throw new Error('no form');
  const allDay = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, from: '08:00', to: '20:00' }));
  const up = await updatePage(me, page.value.id, { windows: allDay, durationMin: 60, bufferMin: 0, noticeHours: 1, horizonDays: 10, releaseFormId: form.value.id, questions: [{ label: 'Pronouns', kind: 'choice', options: ['she/her', 'they/them'], required: true }] });
  check(up.ok, 'page hours, release and question saved', up);
  const stranger = await User.create({ name: 'Other', email: 'other@example.test', password: 'y'.repeat(12), isEmailVerified: true });
  check((await updatePage(String(stranger._id), page.value.id, { title: 'mine now' })).ok === false, 'someone else cannot change the page');
  const { BookingPage } = await import('../../../models/BookingPage');
  const doc = await BookingPage.findById(page.value.id);
  if (!doc || !up.ok) throw new Error('no page doc');
  return { host, project, page: doc, formId: form.value.id, qid: up.value.questions[0].id };
}

async function slotsOf(slug: string): Promise<number[]> {
  const { pageBySlug } = await import('../pages');
  const { hostBusy } = await import('../busy');
  const { slotSettingsOf } = await import('../book');
  const { openSlots } = await import('../../../utils/guestBookingRules');
  const page = await pageBySlug(slug);
  if (!page) return [];
  const now = Date.now();
  return openSlots(slotSettingsOf(page), now, await hostBusy(page.userId, now - 86_400_000, now + 12 * 86_400_000));
}

const guestBody = (start: number, n: string, qid: string, extra: Record<string, unknown> = {}) => ({
  start, guest: { name: `Guest ${n}`, email: `guest${n}@example.test`, bio: 'Writes about tape.', topics: 'Analog vs digital' }, answers: { [qid]: 'they/them' }, timezone: 'Europe/Berlin', ...extra,
});

async function main(): Promise<void> {
  await openCheckDb('guest-booking');
  const ctx = await setup();
  const { page, host, qid } = ctx;
  const { default: Session } = await import('../../../models/Session');
  const { GuestBooking } = await import('../../../models/GuestBooking');
  const { ReleaseSignature } = await import('../../../models/ReleaseSignature');
  const { bookSlot } = await import('../book');
  const { publicView } = await import('../pages');

  // The host's own session takes its hour out of the open times; the public view says nothing about it.
  const before = await slotsOf(page.slug);
  check(before.length > 20, 'open times listed', before.length);
  const own = before[3];
  const { sessionTimes } = await import('../../../utils/guestBookingRules');
  await Session.create({ userId: host._id, name: 'Secret strategy call', ...sessionTimes(own, 60, 'America/New_York'), timezone: 'America/New_York', status: 'scheduled' });
  const after = await slotsOf(page.slug);
  check(!after.includes(own) && after.length === before.length - 1, 'the host\'s own session is not offered');
  check(!JSON.stringify(await publicView(page)).includes('Secret'), 'public view never names other sessions');

  // Book one.
  const a = after[0];
  const booked = await bookSlot(page, guestBody(a, '1', qid, { signature: { agree: true, signedName: 'Guest One' } }), { country: 'DE' });
  check(booked.ok && booked.value.signed, 'booked and signed on the form', booked);
  if (!booked.ok) throw new Error('booking failed');
  const b1 = await GuestBooking.findById(booked.value.bookingId);
  const s1 = b1 ? await Session.findById(b1.sessionId) : null;
  check(Boolean(s1 && s1.status === 'scheduled' && String(s1.projectId) === String(ctx.project._id) && s1.invitees[0]?.email === 'guest1@example.test' && s1.invitees[0]?.remindersOffAt), 'scheduled session in the show with the guest invited');
  const confirm = mailsTo('guest1@example.test', 'booking_confirmed');
  check(confirm.length === 1 && confirm[0].icalEvent?.method === 'REQUEST' && confirm[0].icalEvent.content.includes(`UID:${String(s1?._id)}-guest1@example.test@cue`), 'guest confirmation with the session\'s calendar UID');
  check(mailsTo(HOST_EMAIL, 'booking_host_new').length === 1, 'host told with a calendar invite');
  check(!(await slotsOf(page.slug)).includes(a), 'booked time no longer offered');
  check((await bookSlot(page, guestBody(a, '9', qid))).ok === false, 'same time again refused');
  check((await bookSlot(page, guestBody(after[1] + 60_000, '9', qid))).ok === false, 'a start that is not a slot refused');
  check((await bookSlot(page, { ...guestBody(after[1], '9', qid), answers: { [qid]: 'it/its' } })).ok === false, 'answer outside the host\'s choices refused');

  // Two (and five) parallel bookings of one slot: exactly one wins.
  const race = await Promise.all([bookSlot(page, guestBody(after[2], 'r1', qid)), bookSlot(page, guestBody(after[2], 'r2', qid))]);
  check(race.filter((r) => r.ok).length === 1 && race.some((r) => !r.ok && r.status === 409), 'two at once: one wins, one 409', race.map((r) => r.ok));
  const five = await Promise.all(['f1', 'f2', 'f3', 'f4', 'f5'].map((n) => bookSlot(page, guestBody(after[4], n, qid))));
  check(five.filter((r) => r.ok).length === 1, 'five at once: one wins', five.map((r) => r.ok));
  check((await Session.countDocuments({ userId: host._id, status: 'scheduled' })) === 4, 'no stray sessions from the losers');

  await reviewFixes(ctx, booked.value.bookingId, after);
  await manageChecks(ctx, booked.value.token, after);
  await releaseAndWarning(ctx, booked.value.token, race.find((r) => r.ok));
  await accessChecks(ctx, after);
  await suspendedHost(ctx, after, booked.value.token);
  await lifecycle(ctx);
  await closeCheckDb();
  fs.rmSync(OUTBOX, { recursive: true, force: true });
  void ReleaseSignature;
  process.stdout.write(`${failed ? 'FAILED' : 'ALL PASS'}: ${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

interface Res { code: number; body: Record<string, unknown> }
function fakeRes(): { res: Response; out: Res } {
  const out: Res = { code: 200, body: {} };
  const res = { status(c: number) { out.code = c; return res; }, json(b: Record<string, unknown>) { out.body = b; return res; }, setHeader() { return res; } };
  return { res: res as unknown as Response, out };
}

/** While the host is suspended the page and the manage link answer 410 (like every public page); a guest can still cancel. */
async function suspendedHost(ctx: Awaited<ReturnType<typeof setup>>, after: number[], token: string): Promise<void> {
  const { default: User } = await import('../../../models/User');
  const { forgetSuspension } = await import('../../trust/holds');
  const { bookSlot } = await import('../book');
  const ctl = await import('../../../controllers/guestBookingPublicController');
  const spare = await bookSlot(ctx.page, guestBody(after[18], 'sus', ctx.qid));
  if (!spare.ok) throw new Error('spare booking failed');
  const call = async (fn: (req: Request, res: Response) => Promise<void>, params: Record<string, string>, body: unknown = {}): Promise<number> => {
    const { res, out } = fakeRes();
    await fn({ params, body, headers: {} } as unknown as Request, res);
    return out.code;
  };
  const slug = { slug: ctx.page.slug };
  check(await call(ctl.getBookingPage, slug) === 200 && await call(ctl.getManaged, { token }) === 200, 'page and manage link open before the suspension');
  await User.updateOne({ _id: ctx.host._id }, { $set: { 'suspension.at': new Date() } });
  forgetSuspension(String(ctx.host._id));
  check(await call(ctl.getBookingPage, slug) === 410 && await call(ctl.getBookingSlots, slug) === 410, 'a suspended host\'s booking page is held');
  check(await call(ctl.postBooking, slug, guestBody(after[19], 'held', ctx.qid)) === 410, 'no new booking while the host is suspended');
  check(await call(ctl.getManaged, { token }) === 410 && await call(ctl.postSign, { token }, { agree: true, signedName: 'X' }) === 410, 'manage link and signing held');
  check(await call(ctl.postGuestCancel, { token: spare.value.token }) === 200, 'a guest can still cancel');
  await User.updateOne({ _id: ctx.host._id }, { $unset: { suspension: 1 } });
  forgetSuspension(String(ctx.host._id));
  check(await call(ctl.getBookingPage, slug) === 200, 'lifting the suspension opens the page again');
}

/** Security review 2026-12-11: no manage token in the booking answer; booking-form signatures unverified until the emailed link is used; one limiter key per page. */
async function reviewFixes(ctx: Awaited<ReturnType<typeof setup>>, firstId: string, after: number[]): Promise<void> {
  const { guestList } = await import('../guestList');
  const { unsignedOnStage } = await import('../takeWarning');
  const { GuestBooking } = await import('../../../models/GuestBooking');
  const row = (await guestList(String(ctx.host._id))).upcoming.find((g) => g.email === 'guest1@example.test');
  check(row?.release.status === 'signed-unverified' && row.release.signed?.verified === false, 'booking-form signature shows as email not verified', row?.release);
  const first = await GuestBooking.findById(firstId);
  const stageGuest = new mongoose.Types.ObjectId();
  if (first) await GuestBooking.updateOne({ _id: first._id }, { $set: { guestUserIds: [stageGuest] } });
  const warn = await unsignedOnStage(String(first?.sessionId), String(ctx.host._id), [String(stageGuest)]);
  check(Boolean(warn?.names.includes('Guest 1')), 'unverified signature still warns at take start', warn);
  const { postBooking } = await import('../../../controllers/guestBookingPublicController');
  const { res, out } = fakeRes();
  await postBooking({ params: { slug: ctx.page.slug }, body: guestBody(after[8], 'ctl', ctx.qid, { signature: { agree: true, signedName: 'Not Them' } }), headers: {} } as unknown as Request, res);
  check(out.code === 201 && !('token' in out.body) && typeof out.body.photoKey === 'string' && !JSON.stringify(out.body).includes('/booking/'), 'booking answer carries no manage token', out);
  const { bookingByPhotoKey, bookingByToken } = await import('../manage');
  const key = String(out.body.photoKey);
  check(Boolean(await bookingByPhotoKey(key)) && !(await bookingByToken(key)), 'photo key uploads a photo, never opens the booking');
  check(!(await bookingByPhotoKey(key, Date.now() + 16 * 60_000)), 'photo key ends after 15 minutes');
  const ctlRow = (await guestList(String(ctx.host._id))).upcoming.find((g) => g.email === 'guestctl@example.test');
  check(ctlRow?.release.status === 'signed-unverified', 'forged-address signature is not shown as signed');
  await noSideEffectVerify(ctx, firstId, after);
  const { canonicalSlug, pageKey } = await import('../../../middleware/bookingLimits');
  const slug = ctx.page.slug;
  check(pageKey({ params: { slug: slug.toUpperCase() } }) === pageKey({ params: { slug } }) && pageKey({ params: { slug: '..' } }) === '-invalid-', 'limiter key is the canonical slug');
  const passes = (raw: string): boolean => { let ok = false; const { res: r2 } = fakeRes(); canonicalSlug({ params: { slug: raw } } as unknown as Request, r2, () => { ok = true; }); return ok; };
  check(passes(slug) && !passes(slug.toUpperCase()) && !passes(` ${slug}`) && !passes('a'), 'only canonical slugs reach the limiters');
}

/**
 * Second review (2026-12-11): opening the link, the green room's "seen" and a cancel verify nothing; only
 * "Yes, this is my signature" or a fresh signature with the link counts; a cancelled booking's form
 * signature stays unverified; the green room may sign fresh over an unconfirmed form signature.
 */
async function noSideEffectVerify(ctx: Awaited<ReturnType<typeof setup>>, firstId: string, after: number[]): Promise<void> {
  const { guestList } = await import('../guestList');
  const { bookingByToken, cancelBooking, confirmSignature, noteGuestIdentity } = await import('../manage');
  const { getManaged } = await import('../../../controllers/guestBookingPublicController');
  const { manageToken } = await import('../tokens');
  const { bookSlot } = await import('../book');
  const { signRelease } = await import('../releases');
  const { GuestBooking } = await import('../../../models/GuestBooking');
  const { ReleaseSignature } = await import('../../../models/ReleaseSignature');
  const status = async (email: string) => [...(await guestList(String(ctx.host._id))).upcoming, ...(await guestList(String(ctx.host._id))).past].find((g) => g.email === email)?.release.status;
  const first = await GuestBooking.findById(firstId);
  if (!first) return void check(false, 'first booking');
  const token = manageToken(first);
  await bookingByToken(token);
  const { res } = fakeRes();
  await getManaged({ params: { token }, headers: {} } as unknown as Request, res);
  await noteGuestIdentity(first, first.sessionId, String(new mongoose.Types.ObjectId()));
  check(await status('guest1@example.test') === 'signed-unverified', 'opening the link or the green room verifies nothing');
  // A cancelled booking's form signature stays unverified.
  const c = await bookSlot(ctx.page, guestBody(after[10], 'cx', ctx.qid, { signature: { agree: true, signedName: 'Forged Name' } }));
  const cb = c.ok ? await GuestBooking.findById(c.value.bookingId) : null;
  if (!cb) return void check(false, 'cancel booking made');
  check((await cancelBooking(cb, 'guest')).ok, 'cancel');
  const cancelled = await GuestBooking.findById(cb._id);
  check(cancelled ? (await confirmSignature(cancelled)).ok === false : false, 'confirm refused on a cancelled booking');
  check(await status('guestcx@example.test') === 'signed-unverified', 'cancelled booking keeps its form signature unverified');
  // Green room: a fresh signature replaces an unconfirmed form signature; it never confirms it.
  const g = await bookSlot(ctx.page, guestBody(after[11], 'gr', ctx.qid, { signature: { agree: true, signedName: 'Forged Name' } }));
  const gb = g.ok ? await GuestBooking.findById(g.value.bookingId) : null;
  if (!gb) return void check(false, 'green room booking made');
  const fresh = await signRelease(gb, { agree: true, signedName: 'Real Guest' }, { via: 'greenroom' });
  const rows = await ReleaseSignature.find({ bookingId: gb._id }).lean<Array<{ signedName: string; via: string }>>();
  check(fresh.ok && rows.length === 1 && rows[0].signedName === 'Real Guest' && rows[0].via === 'greenroom', 'green room signs fresh over an unconfirmed form signature', rows);
  check(!(await GuestBooking.findById(gb._id))?.signatureConfirmedAt && await status('guestgr@example.test') === 'signed', 'the fresh signature counts; the form one was never confirmed');
  check((await signRelease(gb, { agree: true, signedName: 'Third' }, { via: 'link' })).ok && (await ReleaseSignature.findOne({ bookingId: gb._id }))?.signedName === 'Real Guest', 'a verified signature is never replaced');
}

/** One access rule (security review 2026-12-11): whoever may edit the show manages its page; a maker who lost the show stops bookings. */
async function accessChecks(ctx: Awaited<ReturnType<typeof setup>>, after: number[]): Promise<void> {
  const { default: User } = await import('../../../models/User');
  const { Project } = await import('../../../models/Project');
  const { ownPage, updatePage, publicView, listPages } = await import('../pages');
  const { bookSlot } = await import('../book');
  const { hostBooking } = await import('../guestList');
  const { GuestBooking } = await import('../../../models/GuestBooking');
  const owner = await User.create({ name: 'Show Owner', email: 'owner@example.test', password: 'z'.repeat(12), isEmailVerified: true });
  await Project.updateOne({ _id: ctx.project._id }, { $set: { userId: owner._id } });
  const me = String(ctx.host._id);
  const anyBooking = await GuestBooking.findOne({ pageId: ctx.page._id });
  check(!(await ownPage(me, String(ctx.page._id))) && (await listPages(me)).pages.length === 0, 'maker without the show no longer manages the page');
  check(!(await hostBooking(me, String(anyBooking?._id))), 'maker without the show no longer sees its guests');
  check((await updatePage(String(owner._id), String(ctx.page._id), { title: 'Owner title' })).ok, 'the show owner manages a page someone else made');
  const { createForm } = await import('../releases');
  const other = await createForm(me, { name: 'Private other release', text: 'x'.repeat(60) });
  check(other.ok && (await updatePage(String(owner._id), String(ctx.page._id), { releaseFormId: other.value.id })).ok === false, 'cannot attach a release the caller does not own');
  check((await updatePage(String(owner._id), String(ctx.page._id), { releaseFormId: ctx.formId, title: 'Again' })).ok, 'keeping the page\'s existing release is fine');
  const mine = await createForm(String(owner._id), { name: 'Owner release', text: 'y'.repeat(60) });
  check(mine.ok && (await updatePage(String(owner._id), String(ctx.page._id), { releaseFormId: mine.value.id })).ok, 'attaching the caller\'s own release is fine');
  check(Boolean(await hostBooking(String(owner._id), String(anyBooking?._id))), 'the show owner sees its guests');
  const { BookingPage } = await import('../../../models/BookingPage');
  const page = await BookingPage.findById(ctx.page._id);
  if (!page) return void check(false, 'page still there');
  check((await publicView(page)).open === false, 'public page closed when its maker lost the show');
  const r = await bookSlot(page, guestBody(after[9], 'lost', ctx.qid));
  check(!r.ok && r.status === 409, 'booking refused when the maker lost the show', r);
  await Project.updateOne({ _id: ctx.project._id }, { $set: { userId: ctx.host._id } });
}

async function manageChecks(ctx: Awaited<ReturnType<typeof setup>>, token: string, after: number[]): Promise<void> {
  const { bookingByToken, reschedule, guestView } = await import('../manage');
  const { default: Session } = await import('../../../models/Session');
  const b = await bookingByToken(token);
  check(Boolean(b), 'manage link opens');
  const flipped = token.slice(0, -1) + (token.endsWith('A') ? 'B' : 'A');
  check(!(await bookingByToken(flipped)) && !(await bookingByToken('nope')) && !(await bookingByToken(`${'a'.repeat(24)}.${token.split('.')[1]}`)), 'tampered or foreign tokens do not open');
  if (!b) return;
  const { confirmSignature } = await import('../manage');
  const confirmed = await confirmSignature(b);
  const { guestList } = await import('../guestList');
  check(confirmed.ok && (await guestList(String(ctx.host._id))).upcoming.find((x) => x.email === 'guest1@example.test')?.release.status === 'signed', '"Yes, this is my signature" verifies it');
  const view = await guestView(b);
  check(view.status === 'booked' && view.canChange && view.release?.signed?.signedName === 'Guest One' && Boolean(view.joinLink?.includes('?b=')), 'guest view: booked, signed, join link carries the booking');
  const seqBefore = (await Session.findById(b.sessionId))?.inviteSequence ?? 0;
  const target = after[6];
  const moved = await reschedule(b, target);
  check(moved.ok, 'rescheduled', moved);
  const s = await Session.findById(b.sessionId);
  const { bookingSlot } = await import('../../inviteEmail');
  check(Boolean(s && bookingSlot(s.date, s.startTime, s.endTime, s.timezone)?.start === target && (s.inviteSequence ?? 0) === seqBefore + 1), 'session moved and SEQUENCE raised');
  const moveMail = mailsTo('guest1@example.test', 'booking_moved');
  check(moveMail.length === 1 && Boolean(moveMail[0].icalEvent?.content.includes(`SEQUENCE:${seqBefore + 1}`)), 'guest told with the updated calendar event');
  check(mailsTo(HOST_EMAIL, 'booking_moved').length === 1, 'host told of the move');
  check((await slotsOf(ctx.page.slug)).includes(after[0]), 'the old time is open again');
  const fresh = await bookingByToken(token);
  check(Boolean(fresh) && (await reschedule(fresh!, after[2])).ok === false, 'cannot move onto a taken time');
}

async function releaseAndWarning(ctx: Awaited<ReturnType<typeof setup>>, signedToken: string, other: { ok: boolean; value?: { token: string } } | undefined): Promise<void> {
  const { ReleaseSignature } = await import('../../../models/ReleaseSignature');
  const { bookingByToken, noteGuestIdentity } = await import('../manage');
  const { signRelease, updateForm } = await import('../releases');
  const { unsignedOnStage } = await import('../takeWarning');
  const { guestList } = await import('../guestList');
  const { default: Session } = await import('../../../models/Session');
  const b = await bookingByToken(signedToken);
  const sig = b ? await ReleaseSignature.findOne({ bookingId: b._id }) : null;
  check(Boolean(sig && sig.version === 1 && sig.country === 'DE' && sig.via === 'booking' && /^[a-f0-9]{64}$/.test(sig.textSha256)), 'signature: version, country, via, text hash');
  let changed = true;
  try { await ReleaseSignature.updateOne({ _id: sig?._id }, { $set: { signedName: 'Someone Else' } }); } catch { changed = false; }
  check(!changed && (await ReleaseSignature.findById(sig?._id))?.signedName === 'Guest One', 'a signed release cannot be changed');
  if (b) check((await signRelease(b, { agree: true, signedName: 'Again' }, { via: 'link' })).ok && (await ReleaseSignature.countDocuments({ bookingId: b._id })) === 1, 'signing again keeps the first record');
  check((await updateForm(String(ctx.host._id), ctx.formId, { text: `Version two of the release. ${'x'.repeat(60)}` })).ok, 'release edited: version 2');
  const list = await guestList(String(ctx.host._id));
  const row = list.upcoming.find((g) => g.email === 'guest1@example.test');
  check(row?.release.status === 'signed-older' && row.release.signed?.version === 1, 'guest list: signed an earlier version');
  if (!other?.ok || !other.value) return void check(false, 'race winner exists');
  const ob = await bookingByToken(other.value.token);
  if (!ob) return;
  const guestId = new mongoose.Types.ObjectId();
  check(!(await noteGuestIdentity(ob, ob.sessionId, String(guestId))), 'identity not linked unless on the crew');
  await Session.updateOne({ _id: ob.sessionId }, { $push: { crew: { userId: guestId, name: ob.guest.name, role: 'guest', joinedAt: new Date() } } });
  check(await noteGuestIdentity(ob, ob.sessionId, String(guestId)), 'green room links the guest identity');
  const warn = await unsignedOnStage(String(ob.sessionId), String(ctx.host._id), [String(ctx.host._id), String(guestId)]);
  check(Boolean(warn && warn.names.length === 1 && warn.message.includes('has not signed')), 'take warning names the unsigned guest', warn);
  check((await unsignedOnStage(String(ob.sessionId), String(ctx.host._id), [String(ctx.host._id)])) === null, 'no warning with only the host on stage');
  const signed = await signRelease(ob, { agree: true, signedName: ob.guest.name }, { via: 'greenroom', userId: String(guestId) });
  check(signed.ok && signed.value.version === 2 && String(signed.value.userId) === String(guestId), 'green room signature on the current version');
  check((await unsignedOnStage(String(ob.sessionId), String(ctx.host._id), [String(guestId)])) === null, 'no warning once signed');
  const after2 = await guestList(String(ctx.host._id));
  check(after2.upcoming.find((g) => g.email === ob.guest.email)?.release.status === 'signed', 'host sees it signed');
}

async function lifecycle(ctx: Awaited<ReturnType<typeof setup>>): Promise<void> {
  const { GuestBooking } = await import('../../../models/GuestBooking');
  const { default: Session } = await import('../../../models/Session');
  const { cancelBooking } = await import('../manage');
  const { sendDueBookingReminders } = await import('../reminders');
  const { sessionSlotOf } = await import('../busy');
  const { bookingExportQueries, forgetBookingsOf } = await import('../privacy');
  const live = await GuestBooking.find({ status: 'booked' }).sort({ startAt: 1 });
  const first = live[0];
  const slot = await sessionSlotOf(first.sessionId);
  if (!slot) return void check(false, 'slot of the first booking');
  await GuestBooking.collection.updateOne({ _id: first._id as mongoose.Types.ObjectId }, { $set: { createdAt: new Date(slot.start - 3 * 86_400_000) } });
  const n1 = await sendDueBookingReminders(slot.start - 20 * HOUR);
  const n2 = await sendDueBookingReminders(slot.start - 19 * HOUR);
  check(n1 >= 1 && n2 === 0, 'day reminder once', { n1, n2 });
  check(mailsTo(first.guest.email, 'booking_reminder').length === 1 && mailsTo(HOST_EMAIL, 'booking_reminder').length >= 1, 'reminder to guest and host');
  check((await sendDueBookingReminders(slot.start - 30 * 60_000)) >= 1, 'hour reminder');
  const fresh = await GuestBooking.findById(first._id);
  const c = fresh ? await cancelBooking(fresh, 'guest') : null;
  check(Boolean(c?.ok), 'guest cancels');
  check((await Session.findById(first.sessionId))?.status === 'cancelled', 'session cancelled');
  check(mailsTo(first.guest.email, 'booking_cancelled')[0]?.icalEvent?.method === 'CANCEL', 'calendar cancel sent');
  check(fresh ? (await cancelBooking(fresh, 'guest')).ok === false : false, 'cancel twice refused');
  const q = bookingExportQueries(ctx.host._id as mongoose.Types.ObjectId);
  const rows = await q.guestBookings.lean<Array<Record<string, unknown>>>();
  check(rows.length >= 3 && rows.every((r) => !('nonce' in r)), 'export leaves the link secret out');
  await forgetBookingsOf(ctx.host._id as mongoose.Types.ObjectId);
  const { BookingPage } = await import('../../../models/BookingPage');
  const { ReleaseForm } = await import('../../../models/ReleaseForm');
  const { ReleaseSignature } = await import('../../../models/ReleaseSignature');
  const left = await Promise.all([GuestBooking.countDocuments({}), BookingPage.countDocuments({}), ReleaseForm.countDocuments({ userId: ctx.host._id }), ReleaseSignature.countDocuments({})]);
  check(left.every((x) => x === 0), 'account deletion removes pages, releases, bookings and signatures', left);
}

main().catch(async (e: Error) => {
  process.stdout.write(`FAIL crashed: ${e.stack ?? e.message}\n`);
  await closeCheckDb().catch(() => undefined);
  process.exit(1);
});
