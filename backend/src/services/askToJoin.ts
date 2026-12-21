import User from '../models/User';
import type { ISession } from '../models/Session';
import { logger } from '../utils/logger';
import { meetingRoomOf, type KnockStatus } from '../utils/meetingRoom';
import { recordingNow } from '../utils/recordingAnnounce';
import { roleInSession } from './sessionAccess';
import { findByIdOrSlug } from './sessionSlug';
import { ownerSuspended } from './trust/holds';
import { knock, statusOf, withdraw } from './meetingLobby';

/**
 * Ask to join (studio-ask-to-join, owner 2026-12-20): a signed-in person who
 * opens a studio address they have no seat in may knock, as in Google Meet.
 * The knock goes on the session's one waiting list (services/meetingLobby.ts,
 * `source: 'ask'`), so the host, co-hosts and producers let them in or turn
 * them away with the same Admit / Deny as a link knock, and admitting seats
 * them as a guest.
 *
 * Nothing about the session is said before they are let in: every refusal
 * (no such address, ended, asking off, locked, removed by the host, the host
 * suspended) reads the same 'unavailable', and the answers carry no id, name
 * or title. Who may ask: a full Cue account (a link guest identity is told to
 * sign in), not suspended. Rules for lapsing (10 min), the cooldown after a
 * denial and the per-session switch live in utils/meetingRoom.ts.
 */

export type AskOutcome =
  | { code: 200 | 202; status: KnockStatus; recording?: boolean }
  | { code: 403 | 503; status: 'denied' | 'unavailable' | 'needs-account' | 'full' };

interface Asker { id: string; name: string; guest: boolean; suspended: boolean }

async function askerOf(userId: string): Promise<Asker | null> {
  const u = await User.findById(userId).select('name provider suspension').lean<{ _id: unknown; name?: string; provider?: string; suspension?: { at?: Date | null } }>();
  if (!u) return null;
  return { id: userId, name: (u.name ?? '').trim() || 'Someone', guest: u.provider === 'guest', suspended: Boolean(u.suspension?.at) };
}

/** Whether this person may knock at this session now; false never says why. */
async function askOpen(s: ISession, userId: string): Promise<boolean> {
  if (s.status === 'ended' || s.status === 'cancelled') return false;
  const room = meetingRoomOf(s.meetingRoom);
  if (!room.askToJoin || (s.kind === 'meeting' && room.locked)) return false;
  if ((s.removed ?? []).some((r) => String(r) === userId)) return false;
  return !(await ownerSuspended(s.userId));
}

/** Knock from the studio address. */
export async function askToJoin(ref: string, userId: string): Promise<AskOutcome> {
  const asker = await askerOf(userId);
  if (!asker || asker.suspended) return { code: 403, status: 'unavailable' };
  if (asker.guest) return { code: 403, status: 'needs-account' };
  const s = await findByIdOrSlug(ref);
  if (!s) return { code: 403, status: 'unavailable' };
  if (roleInSession(s, userId)) return { code: 200, status: 'admitted' };
  if (!(await askOpen(s, userId))) return { code: 403, status: 'unavailable' };
  const status = await knock(String(s._id), { userId, name: asker.name, role: 'guest', source: 'ask' });
  if (status === 'full') return { code: 503, status: 'full' };
  if (status === 'denied') return { code: 403, status: 'denied' };
  if (status === 'none' || status === 'locked') return { code: 403, status: 'unavailable' };
  logger.info('Ask to join', { sessionId: String(s._id), userId });
  return { code: 202, status, recording: recordingNow(s) };
}

/** The asker's own status ('none' also for an address that does not exist, or a knock that lapsed). */
export async function askStatus(ref: string, userId: string): Promise<{ status: KnockStatus; recording?: boolean }> {
  const s = await findByIdOrSlug(ref);
  if (!s) return { status: 'none' };
  const status = await statusOf(String(s._id), userId);
  // Told before they come in that the session records (Teams tells the lobby too).
  return status === 'waiting' ? { status, recording: recordingNow(s) } : { status };
}

/** Cancel: take back their knock. */
export async function cancelAsk(ref: string, userId: string): Promise<boolean> {
  const s = await findByIdOrSlug(ref);
  return s ? withdraw(String(s._id), userId) : false;
}
