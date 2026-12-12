import mongoose from 'mongoose';
import Session from '../../models/Session';
import { Project, Recording } from '../../models/Project';
import { GuestBooking, type IGuestBooking } from '../../models/GuestBooking';
import { ReleaseForm, currentVersion } from '../../models/ReleaseForm';
import { ReleaseSignature, type IReleaseSignature } from '../../models/ReleaseSignature';
import { bookingSlot } from '../inviteEmail';
import { NOT_TRASHED } from '../../utils/trashRules';
import { releaseStatus, signatureVerified } from '../../utils/guestBookingRules';
import { signatureView } from './releases';
import { managedPageIds } from './pages';
import { canInProject } from '../workspaceAccess';

/**
 * The host's guest list (Settings > Guest booking): every guest who booked
 * one of their pages, upcoming first then past, with the release status, the
 * session (studio link) and the takes recorded in it. Owner only.
 */

type Id = mongoose.Types.ObjectId;
type SessionRow = { _id: Id; slug?: string; date: Date; startTime: string; endTime: string; timezone?: string; status: string };

const MAX = 300;

function shownStatus(b: IGuestBooking, s: SessionRow | undefined, slot: { start: number; end: number } | null, now: number): 'booked' | 'cancelled' | 'over' {
  if (b.status === 'cancelled' || !s || s.status === 'cancelled') return 'cancelled';
  if (s.status === 'ended' || (slot && slot.end < now)) return 'over';
  return 'booked';
}

async function lookups(rows: IGuestBooking[]) {
  const sessionIds = rows.map((b) => b.sessionId);
  const [sessions, projects, sigs, forms, takes] = await Promise.all([
    Session.find({ _id: { $in: sessionIds } }).select('slug date startTime endTime timezone status').lean<SessionRow[]>(),
    Project.find({ _id: { $in: [...new Set(rows.map((b) => String(b.projectId)))] } }).select('name').lean<Array<{ _id: Id; name: string }>>(),
    ReleaseSignature.find({ bookingId: { $in: rows.map((b) => b._id) } }),
    ReleaseForm.find({ _id: { $in: rows.flatMap((b) => (b.releaseFormId ? [b.releaseFormId] : [])) } }).select('versions name').lean<Array<{ _id: Id; name: string; versions: Array<{ v: number; text: string; at: Date }> }>>(),
    Recording.find({ sessionId: { $in: sessionIds }, ...NOT_TRASHED }).select('sessionId name createdAt').sort({ createdAt: 1 }).lean<Array<{ _id: Id; sessionId: Id; name: string }>>(),
  ]);
  return {
    session: new Map(sessions.map((s) => [String(s._id), s])),
    show: new Map(projects.map((p) => [String(p._id), p.name])),
    sig: new Map<string, IReleaseSignature>(sigs.map((s) => [String(s.bookingId), s])),
    form: new Map(forms.map((f) => [String(f._id), { name: f.name, v: currentVersion(f)?.v ?? 0 }])),
    takes: takes.reduce((m, t) => m.set(String(t.sessionId), [...(m.get(String(t.sessionId)) ?? []), { id: String(t._id), name: t.name }]), new Map<string, Array<{ id: string; name: string }>>()),
  };
}

export async function guestList(userId: string, now = Date.now()) {
  const candidates = await GuestBooking.find({ $or: [{ hostId: new mongoose.Types.ObjectId(userId) }, { pageId: { $in: await managedPageIds(userId) } }] }).sort({ startAt: -1 }).limit(MAX);
  const allowed = new Map<string, boolean>();
  for (const p of new Set(candidates.map((b) => String(b.projectId)))) allowed.set(p, await canInProject(userId, p, 'edit'));
  const rows = candidates.filter((b) => allowed.get(String(b.projectId)));
  const l = await lookups(rows);
  const out = rows.map((b) => {
    const s = l.session.get(String(b.sessionId));
    const slot = s ? bookingSlot(s.date, s.startTime, s.endTime, s.timezone || 'UTC') : null;
    const sig = l.sig.get(String(b._id)) ?? null;
    const form = b.releaseFormId ? l.form.get(String(b.releaseFormId)) : undefined;
    return {
      id: String(b._id), name: b.guest.name, email: b.guest.email, bio: b.guest.bio, topics: b.guest.topics, answers: b.answers, hasHeadshot: Boolean(b.guest.headshotKey),
      show: l.show.get(String(b.projectId)) ?? 'Deleted show', start: slot?.start ?? b.startAt.getTime(), end: slot?.end ?? b.startAt.getTime() + b.durationMin * 60_000,
      status: shownStatus(b, s, slot, now), sessionId: s ? String(s._id) : null, sessionSlug: s?.slug ?? null, takes: l.takes.get(String(b.sessionId)) ?? [],
      release: { status: releaseStatus({ formId: b.releaseFormId ? String(b.releaseFormId) : null, currentVersion: form?.v ?? null, signedVersion: sig?.version ?? null, verified: sig ? signatureVerified(sig.via, b.signatureConfirmedAt) : undefined }), formName: sig?.formName ?? form?.name ?? null, signed: signatureView(sig, b.signatureConfirmedAt) },
    };
  });
  const upcoming = out.filter((g) => g.status === 'booked').sort((a, b) => a.start - b.start);
  const past = out.filter((g) => g.status !== 'booked');
  return { upcoming, past };
}

/** One booking on a show this person may edit, or null (anyone else's is the same null). */
export async function hostBooking(userId: string, id: unknown): Promise<IGuestBooking | null> {
  if (typeof id !== 'string' || !mongoose.Types.ObjectId.isValid(id)) return null;
  const b = await GuestBooking.findById(id);
  return b && (await canInProject(userId, b.projectId, 'edit')) ? b : null;
}
