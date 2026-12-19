import { createHash } from 'crypto';
import mongoose from 'mongoose';
import { BookingPage } from '../../models/BookingPage';
import { ReleaseForm, currentVersion, type IReleaseForm } from '../../models/ReleaseForm';
import { ReleaseSignature, type IReleaseSignature } from '../../models/ReleaseSignature';
import type { IGuestBooking } from '../../models/GuestBooking';
import User from '../../models/User';
import { line, readReleaseText, readSignature, signatureVerified } from '../../utils/guestBookingRules';
import { RELEASE_TEMPLATE, TEMPLATE_NAME, fillTemplate } from './releaseTemplate';
import type { Done, Fail } from './pages';
import { logger } from '../../utils/logger';

/**
 * Guest releases: the host's forms (versioned text) and the guests'
 * signatures (write once, models/ReleaseSignature.ts). A guest signs the
 * version current when they sign; the record keeps that exact text.
 */

type Id = mongoose.Types.ObjectId;
const fail = (status: number, message: string): Fail => ({ ok: false, status, message });
const asId = (v: unknown): Id | null => (typeof v === 'string' && mongoose.Types.ObjectId.isValid(v) ? new mongoose.Types.ObjectId(v) : null);

export function formView(f: IReleaseForm) {
  const cur = currentVersion(f);
  return { id: String(f._id), name: f.name, version: cur?.v ?? 0, text: cur?.text ?? '', versions: f.versions.map((v) => ({ v: v.v, at: v.at.getTime() })), archived: Boolean(f.archivedAt) };
}

export async function listForms(userId: string) {
  const forms = await ReleaseForm.find({ userId: new mongoose.Types.ObjectId(userId), archivedAt: null }).sort({ createdAt: 1 });
  return forms.map(formView);
}

/** A new release: the host's own text, or Cue's draft template filled with their names. */
export async function createForm(userId: string, body: Record<string, unknown>): Promise<Done<ReturnType<typeof formView>>> {
  const uid = new mongoose.Types.ObjectId(userId);
  if ((await ReleaseForm.countDocuments({ userId: uid, archivedAt: null })) >= 20) return fail(409, 'Up to 20 releases. Archive one first.');
  let text: string;
  if (body.fromTemplate === true) {
    const host = await User.findById(uid).select('name').lean<{ name?: string }>();
    text = fillTemplate(RELEASE_TEMPLATE, { show: line(body.show, 80) || 'my show', host: host?.name || 'the host' });
  } else {
    const t = readReleaseText(body.text);
    if (!t.ok) return fail(400, t.message);
    text = t.value;
  }
  const name = line(body.name, 80) || TEMPLATE_NAME;
  const form = await ReleaseForm.create({ userId: uid, name, versions: [{ v: 1, text, at: new Date() }] });
  return { ok: true, value: formView(form) };
}

/** Renames, or adds a version when the text changed (earlier versions never change). */
export async function updateForm(userId: string, id: unknown, body: Record<string, unknown>): Promise<Done<ReturnType<typeof formView>>> {
  const fid = asId(id);
  const form = fid ? await ReleaseForm.findOne({ _id: fid, userId: new mongoose.Types.ObjectId(userId), archivedAt: null }) : null;
  if (!form) return fail(404, 'Release not found');
  if (body.name !== undefined) { const n = line(body.name, 80); if (!n) return fail(400, 'The release needs a name.'); form.name = n; }
  if (body.text !== undefined) {
    const t = readReleaseText(body.text);
    if (!t.ok) return fail(400, t.message);
    const cur = currentVersion(form);
    if (t.value !== cur?.text) form.versions.push({ v: (cur?.v ?? 0) + 1, text: t.value, at: new Date() });
  }
  await form.save();
  return { ok: true, value: formView(form) };
}

/** Archived, never deleted: signatures keep pointing at it. Pages using it stop asking for it. */
export async function archiveForm(userId: string, id: unknown): Promise<boolean> {
  const fid = asId(id);
  if (!fid) return false;
  const r = await ReleaseForm.updateOne({ _id: fid, userId: new mongoose.Types.ObjectId(userId), archivedAt: null }, { $set: { archivedAt: new Date() } });
  if (!r.modifiedCount) return false;
  await BookingPage.updateMany({ releaseFormId: fid }, { $set: { releaseFormId: null } });
  return true;
}

export const sha256 = (s: string): string => createHash('sha256').update(s, 'utf8').digest('hex');

export type SignInput = { agree?: unknown; signedName?: unknown };

/**
 * The guest signs the release their booking asks for, in its current
 * version. Once only: signing again answers the first record unchanged,
 * except over an unconfirmed booking-form signature (anyone could have typed
 * it under this address): a signature with the emailed link (booking link or
 * green room) replaces it, and the replaced one is logged and removed
 * (security review 2026-12-11).
 */
export async function signRelease(b: Pick<IGuestBooking, '_id' | 'hostId' | 'sessionId' | 'releaseFormId' | 'guest' | 'signatureConfirmedAt'>, input: SignInput, o: { via: IReleaseSignature['via']; country?: string; userId?: string | null }): Promise<Done<IReleaseSignature>> {
  const existing = await ReleaseSignature.findOne({ bookingId: b._id });
  if (existing && !(o.via !== 'booking' && !signatureVerified(existing.via, b.signatureConfirmedAt))) return { ok: true, value: existing };
  if (!b.releaseFormId) return fail(400, 'This booking has no release to sign.');
  const signed = readSignature(input as Record<string, unknown>);
  if (!signed.ok) return fail(400, signed.message);
  if (existing) {
    // Validated above; only now is the unconfirmed form signature replaced by one made with the link.
    await ReleaseSignature.deleteOne({ _id: existing._id });
    logger.info('Guest release: unconfirmed booking-form signature replaced by one made with the emailed link', { bookingId: String(b._id) });
  }
  const form = await ReleaseForm.findById(b.releaseFormId).select('name versions').lean<Pick<IReleaseForm, 'name' | 'versions'>>();
  const cur = form ? currentVersion(form) : null;
  if (!form || !cur) return fail(409, 'The host removed this release.');
  try {
    const row = await ReleaseSignature.create({
      hostId: b.hostId, bookingId: b._id, sessionId: b.sessionId, formId: b.releaseFormId, formName: form.name, version: cur.v, text: cur.text, textSha256: sha256(cur.text),
      signedName: signed.value, guestEmail: b.guest.email, userId: o.userId && mongoose.Types.ObjectId.isValid(o.userId) ? new mongoose.Types.ObjectId(o.userId) : null,
      via: o.via, ...(o.country ? { country: o.country } : {}), signedAt: new Date(),
    });
    return { ok: true, value: row };
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
    const first = await ReleaseSignature.findOne({ bookingId: b._id });
    return first ? { ok: true, value: first } : fail(409, 'Try again.');
  }
}

/** `signatureConfirmedAt` of the booking: a booking-form signature counts as verified only once the emailed link was used. */
export function signatureView(s: IReleaseSignature | null, signatureConfirmedAt?: Date | null) {
  return s ? {
    signedName: s.signedName, signedAt: s.signedAt.getTime(), version: s.version, formName: s.formName, via: s.via, country: s.country ?? null, sha256: s.textSha256,
    verified: signatureVerified(s.via, signatureConfirmedAt),
  } : null;
}
