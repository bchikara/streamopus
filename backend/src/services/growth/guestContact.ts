import mongoose from 'mongoose';
import GrowthProfile from '../../models/GrowthProfile';
import Session from '../../models/Session';
import User from '../../models/User';
import { decodeInviteHint } from '../../utils/growthRules';
import { profileOf } from './profile';

/**
 * The guest end screen's sign-up pre-fill (gap-growth-loops). A name-only
 * guest account has no real address; when they joined from their own invite
 * email (the link carries `?i=`, services/sessionInvites.ts) and that address
 * is on the session's invite list, or accepted a webinar stage invite from
 * their registration, the address is kept on their growth profile only to
 * pre-fill their own sign-up form. It goes with the guest account (90 days
 * unused, services/retention.ts) like the rest of it.
 */

export async function rememberGuestContact(userId: unknown, email: string | null | undefined): Promise<void> {
  if (!email || !mongoose.Types.ObjectId.isValid(String(userId))) return;
  const id = new mongoose.Types.ObjectId(String(userId));
  await GrowthProfile.updateOne({ userId: id }, { $set: { contactEmail: email.trim().toLowerCase().slice(0, 254) }, $setOnInsert: { userId: id } }, { upsert: true });
}

/** The invite link's hint, when it names someone this session invited as a guest. */
export function invitedAddress(hint: unknown, invitees: ReadonlyArray<{ email: string; role: string }>): string | null {
  const email = decodeInviteHint(hint);
  if (!email) return null;
  return invitees.some((i) => i.role === 'guest' && i.email.trim().toLowerCase() === email) ? email : null;
}

export interface GuestPrefill { name: string; email: string | null; ref: string | null }

/**
 * What the end screen pre-fills for the signed-in guest: their own name and,
 * when known, their own address; `ref` is the host's code, so the host is
 * credited when the guest makes their own show. Only for crew of that session.
 */
export async function guestPrefill(userId: string, sessionId: unknown): Promise<GuestPrefill | null> {
  const user = await User.findById(userId).select('name provider').lean<{ name?: string; provider?: string }>();
  if (!user || user.provider !== 'guest') return null;
  const session = mongoose.Types.ObjectId.isValid(String(sessionId))
    ? await Session.findOne({ _id: sessionId, 'crew.userId': userId }).select('userId').lean<{ userId: mongoose.Types.ObjectId }>()
    : null;
  const profile = await GrowthProfile.findOne({ userId: new mongoose.Types.ObjectId(userId) }).select('contactEmail').lean<{ contactEmail?: string }>();
  const ref = session ? (await profileOf(String(session.userId))).code ?? null : null;
  return { name: user.name ?? '', email: profile?.contactEmail ?? null, ref };
}
