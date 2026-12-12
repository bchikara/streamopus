import mongoose from 'mongoose';
import AudienceMessage from '../../models/AudienceMessage';
import Registrant, { IRegistrant } from '../../models/Registrant';
import { AUDIENCE_LIMITS, cleanChatText, inviteState } from '../../utils/audienceRules';
import type { AttendeeMe, ChatLine, CrewChatLine } from './push';
import { memberBadge } from '../money/memberAccess';

/**
 * The view-only audience's stored side: chat lines, mutes, raised hands and
 * stage invites. Each call names the session it acts in, and a registrant is
 * only ever found inside that session, so a host cannot reach another
 * show's audience by id.
 */

const oid = (v: string): boolean => mongoose.Types.ObjectId.isValid(v);

interface MessageRow { _id: unknown; registrantId: unknown; name: string; text: string; createdAt: Date; hiddenAt?: Date | null; badge?: string }

const crewLine = (m: MessageRow): CrewChatLine => ({
  id: String(m._id), registrantId: String(m.registrantId), name: m.name, text: m.text, at: new Date(m.createdAt).getTime(), hidden: Boolean(m.hiddenAt),
  ...(m.badge ? { badge: m.badge } : {}),
});

/** The latest lines, oldest first. Attendees never get hidden lines. */
export async function chatHistory(sessionId: string, crew: boolean): Promise<CrewChatLine[] | ChatLine[]> {
  if (!oid(sessionId)) return [];
  const rows = await AudienceMessage.find({ sessionId, ...(crew ? {} : { hiddenAt: null }) })
    .sort({ createdAt: -1 }).limit(AUDIENCE_LIMITS.history).lean<MessageRow[]>();
  const lines = rows.reverse().map(crewLine);
  return crew ? lines : lines.map(({ id, name, text, at, badge }) => ({ id, name, text, at, ...(badge ? { badge } : {}) }));
}

export type ChatPosted = { ok: true; line: CrewChatLine } | { ok: false; message: string };

export async function postChat(r: Pick<IRegistrant, '_id' | 'webinarId' | 'sessionId' | 'userId' | 'name' | 'memberId'>, raw: unknown): Promise<ChatPosted> {
  const text = cleanChatText(raw);
  if (!text) return { ok: false, message: 'Write a message first.' };
  // Read the mute now, not from the socket's copy: a host's mute takes effect on the next line.
  const fresh = await Registrant.findById(r._id).select('audience.mutedAt').lean<{ audience?: { mutedAt?: Date | null } }>();
  if (!fresh) return { ok: false, message: 'This watch link no longer works.' };
  if (fresh.audience?.mutedAt) return { ok: false, message: 'The host turned off chat for you.' };
  // A member's line carries their tier as a badge (YouTube's member badge), only while the membership grants access.
  const badge = await memberBadge(r.memberId);
  const m = await AudienceMessage.create({ webinarId: r.webinarId, sessionId: r.sessionId, userId: r.userId, registrantId: r._id, name: r.name, text, ...(badge ? { badge } : {}) });
  return { ok: true, line: crewLine(m.toObject() as MessageRow) };
}

/** Hide or show one line. False when it is not in this session. */
export async function setHidden(sessionId: string, messageId: string, hidden: boolean): Promise<boolean> {
  if (!oid(sessionId) || !oid(messageId)) return false;
  const r = await AudienceMessage.updateOne({ _id: messageId, sessionId }, { $set: { hiddenAt: hidden ? new Date() : null } });
  return r.matchedCount > 0;
}

export async function registrantIn(sessionId: string, registrantId: string): Promise<IRegistrant | null> {
  if (!oid(sessionId) || !oid(registrantId)) return null;
  return Registrant.findOne({ _id: registrantId, sessionId });
}

export function meOf(r: Pick<IRegistrant, 'audience'>, now = Date.now()): AttendeeMe {
  return { muted: Boolean(r.audience?.mutedAt), hand: Boolean(r.audience?.handAt), invite: inviteState(r.audience, now) };
}

type AudiencePath = 'mutedAt' | 'handAt' | 'invitedAt' | 'joinedAt';

/** Sets or clears audience fields on one registrant of this session; the row after, or null. */
export async function setAudience(sessionId: string, registrantId: string, change: Partial<Record<AudiencePath, Date | null>>, inc?: Record<'audience.hands', number>): Promise<IRegistrant | null> {
  if (!oid(sessionId) || !oid(registrantId)) return null;
  const set = Object.fromEntries(Object.entries(change).map(([k, v]) => [`audience.${k}`, v]));
  return Registrant.findOneAndUpdate({ _id: registrantId, sessionId }, { $set: set, ...(inc ? { $inc: inc } : {}) }, { new: true });
}

export interface AttendeeRow { registrantId: string; name: string; handAt: number | null; muted: boolean; invite: AttendeeMe['invite'] }

/** People with a hand up, an invite, or a mute: what the crew panel lists. Hands first, oldest first. */
export async function attendeeRows(sessionId: string, now = Date.now()): Promise<AttendeeRow[]> {
  if (!oid(sessionId)) return [];
  const rows = await Registrant.find({
    sessionId,
    $or: [{ 'audience.handAt': { $ne: null } }, { 'audience.mutedAt': { $ne: null } }, { 'audience.invitedAt': { $ne: null } }],
  }).select('name audience').limit(500).lean<Array<Pick<IRegistrant, '_id' | 'name' | 'audience'>>>();
  return rows
    .map((r) => ({ registrantId: String(r._id), name: r.name, handAt: r.audience?.handAt ? new Date(r.audience.handAt).getTime() : null, muted: Boolean(r.audience?.mutedAt), invite: inviteState(r.audience, now) }))
    .sort((a, b) => (a.handAt === null ? 1 : 0) - (b.handAt === null ? 1 : 0) || (a.handAt ?? 0) - (b.handAt ?? 0) || a.name.localeCompare(b.name));
}

/** Account export and deletion helpers live with the webinar ones (services/webinarService.ts). */
export const deleteAudienceMessages = async (filter: Record<string, unknown>): Promise<void> => {
  await AudienceMessage.deleteMany(filter);
};
