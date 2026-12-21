import mongoose from 'mongoose';
import User from '../models/User';
import type { ISession } from '../models/Session';
import { AskAttempt } from '../models/AskAttempt';
import { logger } from '../utils/logger';
import { ASK_TTL_MS, meetingRoomOf } from '../utils/meetingRoom';
import { roleInSession } from './sessionAccess';
import { findByIdOrSlug } from './sessionSlug';
import { ownerSuspended } from './trust/holds';
import { knock, statusOf, withdraw } from './meetingLobby';

/**
 * Ask to join (studio-ask-to-join, owner 2026-12-20): a signed-in person who
 * opens a studio address they have no seat in may knock, as in Google Meet.
 * A real knock goes on the session's one waiting list (services/meetingLobby.ts,
 * `source: 'ask'`), so the host, co-hosts and producers let them in or turn
 * them away with the same Let in / Deny as a link knock; Let in seats them as
 * a guest.
 *
 * No existence oracle (security review 2026-12-20): to the asker every ask
 * looks the same. An unknown address, an ended session, asking switched off,
 * a locked meeting, a person the host removed, a suspended host or asker, or
 * a full list all answer 202 'waiting' exactly like a real knock, and the
 * status says 'waiting' until ASK_TTL_MS, then 'expired'. Only a real host
 * decision gives 'admitted' or 'denied'. That works because every ask, real or
 * not, is kept as an AskAttempt (person + address), which also carries the
 * per-account cap on distinct addresses a day. Answers never carry the
 * session's id, name, recording state or anything else; the controller pads
 * them to the same time.
 *
 * A link guest identity is told to sign in ('needs-account'): that says
 * something about the asker, not the session.
 */

/** Distinct studio addresses one account may ask at in a day. */
export const ASK_REFS_PER_DAY = 20;
const DAY_MS = 24 * 60 * 60 * 1000;

export type AskStatus = 'waiting' | 'admitted' | 'denied' | 'expired' | 'none';
export type AskOutcome =
  | { code: 200 | 202; status: AskStatus }
  | { code: 403; status: 'needs-account' }
  | { code: 429; status: 'slow-down' };

const refKey = (ref: string): string => ref.trim().toLowerCase().slice(0, 120);

interface Asker { name: string; guest: boolean; suspended: boolean }

async function askerOf(userId: string): Promise<Asker | null> {
  if (!mongoose.Types.ObjectId.isValid(userId)) return null;
  const u = await User.findById(userId).select('name provider suspension').lean<{ name?: string; provider?: string; suspension?: { at?: Date | null } }>();
  if (!u) return null;
  return { name: (u.name ?? '').trim() || 'Someone', guest: u.provider === 'guest', suspended: Boolean(u.suspension?.at) };
}

/** Whether a real knock may go on this session's list now; false never reaches the asker. */
async function askOpen(s: ISession, userId: string): Promise<boolean> {
  if (s.status === 'ended' || s.status === 'cancelled') return false;
  const room = meetingRoomOf(s.meetingRoom);
  if (!room.askToJoin || (s.kind === 'meeting' && room.locked)) return false;
  if ((s.removed ?? []).some((r) => String(r) === userId)) return false;
  return !(await ownerSuspended(s.userId));
}

/**
 * Note the ask (real or not). False when this is a new address past the
 * day's cap. Atomic under concurrent asks (security review 2026-12-20):
 * insert-or-touch first; a new row then counts the person's rows of the last
 * day up to and including itself (ObjectId order = insert order) and, past
 * the cap, takes itself out again, so racing asks can never keep more than
 * ASK_REFS_PER_DAY. Asking again while an ask is current keeps its start
 * time; an expired or cancelled one starts again.
 */
async function noteAsk(userId: string, ref: string, now: number): Promise<boolean> {
  const uid = new mongoose.Types.ObjectId(userId);
  const at = new Date(now);
  let res;
  try {
    res = await AskAttempt.updateOne({ userId: uid, ref }, { $setOnInsert: { at, firstAt: at } }, { upsert: true });
  } catch (e) {
    // Two first asks at the same address at once: the other one inserted it.
    if ((e as { code?: number }).code !== 11000) throw e;
    return true;
  }
  const newId = res.upsertedId;
  if (!newId) {
    await AskAttempt.updateOne({ userId: uid, ref, at: { $lt: new Date(now - ASK_TTL_MS) } }, { $set: { at } });
    return true;
  }
  const upTo = await AskAttempt.countDocuments({ userId: uid, firstAt: { $gt: new Date(now - DAY_MS) }, _id: { $lte: newId } });
  if (upTo <= ASK_REFS_PER_DAY) return true;
  await AskAttempt.deleteOne({ _id: newId });
  return false;
}

/** Knock from the studio address. */
export async function askToJoin(rawRef: string, userId: string): Promise<AskOutcome> {
  const ref = refKey(rawRef);
  const asker = await askerOf(userId);
  if (asker?.guest) return { code: 403, status: 'needs-account' };
  const s = ref ? await findByIdOrSlug(ref) : null;
  if (s && roleInSession(s, userId)) return { code: 200, status: 'admitted' };
  if (!(await noteAsk(userId, ref || '-', Date.now()))) return { code: 429, status: 'slow-down' };
  if (!asker || asker.suspended || !s || !(await askOpen(s, userId))) return { code: 202, status: 'waiting' };
  const status = await knock(String(s._id), { userId, name: asker.name, role: 'guest', source: 'ask' });
  // A host's earlier No still holds (a real decision); anything else ('full', 'none') looks like waiting.
  if (status === 'denied') return { code: 200, status: 'denied' };
  if (status === 'waiting') logger.info('Ask to join', { sessionId: String(s._id), userId });
  return { code: 202, status: 'waiting' };
}

/**
 * The asker's own status. A real decision first (seated = 'admitted', turned
 * away = 'denied'), then a real knock still on the list, then their noted ask:
 * 'waiting' for ASK_TTL_MS, 'expired' after; 'none' when they never asked.
 */
export async function askStatus(rawRef: string, userId: string): Promise<{ status: AskStatus }> {
  const ref = refKey(rawRef);
  if (!mongoose.Types.ObjectId.isValid(userId)) return { status: 'none' };
  const [s, noted] = await Promise.all([
    ref ? findByIdOrSlug(ref) : null,
    AskAttempt.findOne({ userId: new mongoose.Types.ObjectId(userId), ref: ref || '-' }).lean(),
  ]);
  if (s) {
    const real = await statusOf(String(s._id), userId);
    if (real === 'admitted' || real === 'denied' || real === 'waiting') return { status: real };
  }
  // Never asked, or cancelled (Cancel moves the start to 0).
  if (!noted || noted.at.getTime() === 0) return { status: 'none' };
  return { status: Date.now() - noted.at.getTime() < ASK_TTL_MS ? 'waiting' : 'expired' };
}

/** Cancel: take back their knock (and forget the ask, so the page reads 'none'). */
export async function cancelAsk(rawRef: string, userId: string): Promise<boolean> {
  const ref = refKey(rawRef);
  if (!mongoose.Types.ObjectId.isValid(userId)) return false;
  // Kept for the day's cap: only the current ask ends (its start moves back past the lapse).
  await AskAttempt.updateOne({ userId: new mongoose.Types.ObjectId(userId), ref: ref || '-' }, { $set: { at: new Date(0) } });
  const s = ref ? await findByIdOrSlug(ref) : null;
  return s ? withdraw(String(s._id), userId) : false;
}
