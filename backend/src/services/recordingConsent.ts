import mongoose from 'mongoose';
import { Consent } from '../models/Consent';
import User from '../models/User';
import type { ISession } from '../models/Session';
import {
  ANONYMISED_NAME, CONSENT_VERSION, HOST_CONSENT_TEXT, HOST_CONSENT_VERSION, consentLine,
} from '../utils/recordingConsent';

/**
 * Consent records for recording (models/Consent.ts, rules in
 * utils/recordingConsent.ts): what a guest is shown, recording that they
 * agreed, who in a session has agreed, the takes each record covers, and what
 * happens to the records in a data export and an account deletion.
 */

type SessionRef = Pick<ISession, '_id' | 'userId' | 'activeRecordingId' | 'recordingActive'>;

const oid = (id: string) => new mongoose.Types.ObjectId(id);

export interface ConsentInfo { version: string; text: string; hostName: string; termsUrl: string | null; agreed: boolean }

async function hostOf(session: SessionRef): Promise<{ name: string; termsUrl: string | null }> {
  const host = await User.findById(session.userId).select('name recordingTermsUrl').lean<{ name?: string; recordingTermsUrl?: string | null }>();
  return { name: host?.name ?? 'the host', termsUrl: host?.recordingTermsUrl ?? null };
}

/** What this person is asked to agree to in this session, and whether they already did. */
export async function consentInfo(session: SessionRef, userId: string): Promise<ConsentInfo> {
  const host = await hostOf(session);
  const agreed = Boolean(await Consent.exists({ sessionId: session._id, userId: oid(userId) }));
  return { version: CONSENT_VERSION, text: consentLine(host.name), hostName: host.name, termsUrl: host.termsUrl, agreed };
}

/** A guest agrees. Once per session: agreeing again keeps the first record. */
export async function recordGuestConsent(session: SessionRef, userId: string, o: { name: string; via: 'join' | 'stage'; country?: string }): Promise<boolean> {
  const host = await hostOf(session);
  const running = session.recordingActive && session.activeRecordingId ? [session.activeRecordingId] : [];
  const r = await Consent.updateOne(
    { sessionId: session._id, userId: oid(userId) },
    { $setOnInsert: {
      hostId: session.userId, role: 'guest', name: (o.name || 'Guest').slice(0, 80), textVersion: CONSENT_VERSION,
      text: consentLine(host.name), ...(host.termsUrl ? { termsUrl: host.termsUrl } : {}), recordingIds: running,
      via: o.via, ...(o.country ? { country: o.country } : {}),
    } },
    { upsert: true },
  );
  return r.upsertedCount === 1;
}

/** The host's own record, made when a take starts in their session. */
export async function recordHostConsent(session: SessionRef): Promise<void> {
  const host = await User.findById(session.userId).select('name').lean<{ name?: string }>();
  await Consent.updateOne(
    { sessionId: session._id, userId: session.userId },
    { $setOnInsert: { hostId: session.userId, role: 'host', name: (host?.name ?? 'Host').slice(0, 80), textVersion: HOST_CONSENT_VERSION, text: HOST_CONSENT_TEXT, recordingIds: [], via: 'take-start' } },
    { upsert: true },
  );
}

/** Of these people, who has agreed to be recorded in this session. */
export async function consentedAmong(sessionId: string, userIds: string[]): Promise<Set<string>> {
  const ids = userIds.filter((id) => mongoose.Types.ObjectId.isValid(id)).map(oid);
  if (!ids.length) return new Set();
  const rows = await Consent.find({ sessionId: oid(sessionId), userId: { $in: ids } }).select('userId').lean<Array<{ userId?: mongoose.Types.ObjectId | null }>>();
  return new Set(rows.map((r) => String(r.userId)));
}

/** A take started: note it on the record of everyone on stage, so the host's log says who was in which take. */
export async function attachTake(sessionId: string, userIds: string[], recordingId: string): Promise<void> {
  const ids = userIds.filter((id) => mongoose.Types.ObjectId.isValid(id)).map(oid);
  if (!ids.length || !recordingId) return;
  await Consent.updateMany({ sessionId: oid(sessionId), userId: { $in: ids } }, { $addToSet: { recordingIds: recordingId.slice(0, 200) } });
}

/**
 * For the data export: the agreements this person gave, and the minimal log
 * of who agreed to be recorded in the sessions they host.
 */
export async function consentsForExport(uid: mongoose.Types.ObjectId) {
  const given = await Consent.find({ userId: uid }).select('-__v').sort({ createdAt: 1 }).lean();
  const forMySessions = await Consent.find({ hostId: uid, role: 'guest' })
    .select('sessionId name textVersion text termsUrl recordingIds via createdAt anonymisedAt').sort({ createdAt: 1 }).lean();
  return { given, forMySessions };
}

/**
 * Account deletion: the records of sessions this person hosted go (their
 * recordings go too); the records they gave in someone else's session stay
 * for that host, without who they were.
 */
export async function forgetConsentsOf(uid: mongoose.Types.ObjectId): Promise<{ deleted: number; anonymised: number }> {
  const del = await Consent.deleteMany({ hostId: uid });
  const anon = await Consent.updateMany(
    { userId: uid },
    { $set: { userId: null, name: ANONYMISED_NAME, anonymisedAt: new Date() }, $unset: { country: 1 } },
  );
  return { deleted: del.deletedCount ?? 0, anonymised: anon.modifiedCount ?? 0 };
}
