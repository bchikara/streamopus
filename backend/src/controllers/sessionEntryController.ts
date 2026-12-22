import { Request, Response } from 'express';
import { trashedLinkMessage } from '../services/trash/showSessions';
import { invitedAddress, rememberGuestContact } from '../services/growth/guestContact';
import { resolveJoinToken, rotateSeriesLinks } from '../services/series/seriesLink';
import { randomBytes } from 'crypto';
import mongoose from 'mongoose';
import Session, { ISession } from '../models/Session';
import User from '../models/User';
import { logger } from '../utils/logger';
import { track } from '../services/analytics/track';
import { noteActivation } from '../services/onboarding/activation';
import { startSignIn } from '../services/signInSession';
import { roleInSession, SessionRole } from '../services/sessionAccess';
import { notifyGuestJoined } from '../services/notifyEvents';
import { isInvitedProducer, producerSeat } from '../utils/producerSeat';
import { isProducerLink } from '../utils/sessionVisibility';
import { producerSeatFree } from '../services/roleChange';
import { entryVerdict, meetingRoomOf } from '../utils/meetingRoom';
import { knock } from '../services/meetingLobby';
import { holdOf } from '../services/trust/holds';
import { refuseMeetingSeat } from '../services/billing/meetingSeats';

/**
 * Entering a session through its join link (Riverside / StreamYard pattern:
 * a guest types a name and is in, no account). The link is the invitation.
 *
 * There are two links. The guest link seats people as guests, unless their
 * verified email is on the invite list as a producer. The producer link seats
 * a producer, and only for a real signed-in account (utils/producerSeat.ts):
 * signed out or an account-free guest is refused. Nobody can be made host by
 * a link; the owner enters as host.
 *
 * Signed in: the visitor is added to the session's crew with that role.
 *
 * Not signed in: a guest identity is made for them (provider 'guest', an
 * address that cannot receive mail, no password) and signed in with the
 * usual cookies, so the studio, LiveKit and uploads treat them like anyone
 * else on the crew. Reloading keeps the same identity.
 */

const MAX_NAME = 60;

function cleanName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const name = raw.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);
  return name.length > 0 ? name : null;
}

function invitedRole(invitedProducer: boolean, viaProducerLink: boolean): 'producer' | 'guest' {
  return viaProducerLink || invitedProducer ? 'producer' : 'guest';
}

export interface Seat { userId: string; name: string; email: string | undefined; viaProducerLink: boolean; invitedProducer: boolean }

export async function addToCrew(session: ISession, seat: Seat): Promise<SessionRole> {
  const existing = roleInSession(session, seat.userId);
  const role = invitedRole(seat.invitedProducer, seat.viaProducerLink);
  if (existing === 'host' || existing === 'producer') return existing;
  if (existing === 'guest') {
    // A guest who later opens the producer link is promoted, never demoted.
    if (role === 'producer') {
      await Session.updateOne({ _id: session._id, 'crew.userId': seat.userId }, { $set: { 'crew.$.role': 'producer' } });
    }
    return role === 'producer' ? 'producer' : 'guest';
  }
  await Session.updateOne(
    { _id: session._id, 'crew.userId': { $ne: seat.userId } },
    { $push: { crew: { userId: seat.userId, name: seat.name, role, joinedAt: new Date(), ...(seat.email ? { email: seat.email.toLowerCase() } : {}) } } },
  );
  if (role === 'guest') {
    noteActivation(session.userId, 'firstGuestJoinedAt');
    track(session.userId, 'guest_joined', {});
  }
  return role;
}

/** Either link resolves the session: the guest link or the producer link. */
export function findByLinkToken(token: string) {
  return Session.findOne({ $or: [{ shareToken: token }, { producerToken: token }] });
}

/** Host and producers: the two links to share, making the producer link on first ask. */
export const getInviteLinks = async (req: Request, res: Response): Promise<void> => {
  try {
    const session = await Session.findById(req.params.id).select('userId crew shareToken producerToken');
    const role = session ? roleInSession(session, req.user?.userId) : null;
    if (!session || (role !== 'host' && role !== 'producer')) {
      res.status(404).json({ success: false, message: 'Session not found' });
      return;
    }
    if (!session.producerToken) {
      session.producerToken = randomBytes(9).toString('base64url');
      await session.save();
    }
    res.status(200).json({ success: true, guest: session.shareToken, producer: session.producerToken });
  } catch (error) {
    logger.error('Invite links error', error as Error);
    res.status(500).json({ success: false, message: 'Could not load invite links' });
  }
};

/**
 * Host and producers: replace one link with a new one (Riverside's "reset
 * link"). The old link stops working at once; people already in the session
 * keep their seat. This is how a removed guest is kept out for good: being
 * removed bars their account, but with the old link they could come back as a
 * new guest under another name.
 */
export const resetInviteLink = async (req: Request, res: Response): Promise<void> => {
  try {
    const which = req.body?.which;
    if (which !== 'guest' && which !== 'producer') {
      res.status(400).json({ success: false, message: "Say which link: 'guest' or 'producer'" });
      return;
    }
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      res.status(404).json({ success: false, message: 'Session not found' });
      return;
    }
    const session = await Session.findById(req.params.id).select('userId crew shareToken producerToken seriesId');
    const role = session ? roleInSession(session, req.user?.userId) : null;
    if (!session || (role !== 'host' && role !== 'producer')) {
      res.status(404).json({ success: false, message: 'Session not found' });
      return;
    }
    const fresh = randomBytes(9).toString('base64url');
    if (which === 'guest') session.shareToken = fresh; else session.producerToken = fresh;
    await session.save();
    // A date of a repeating booking: the series link of that kind would still open it, so it is retired too.
    if (session.seriesId) await rotateSeriesLinks(session.seriesId, which);
    logger.info('Invite link reset', { sessionId: String(session._id), which, by: req.user?.userId });
    res.status(200).json({ success: true, guest: session.shareToken, producer: session.producerToken, ...(session.seriesId ? { seriesLinkReset: true } : {}) });
  } catch (error) {
    logger.error('Invite link reset error', error as Error);
    res.status(500).json({ success: false, message: 'Could not make a new link' });
  }
};

export async function createGuest(name: string) {
  const id = randomBytes(9).toString('hex');
  return User.create({
    name,
    email: `guest-${id}@guest.cue.invalid`,
    provider: 'guest',
    emailVerified: true,
  });
}

interface Caller { userId: string; name: string; email?: string; provider?: string; emailVerified?: boolean }

async function signedInCaller(req: Request): Promise<Caller | null> {
  const userId = req.user?.userId;
  if (!userId) return null;
  const user = await User.findById(userId).select('name email provider emailVerified');
  if (!user) return null;
  return { userId: String(user._id), name: user.name, email: user.email, provider: user.provider, emailVerified: user.emailVerified };
}

/** The producer link needs a real account; false once the refusal is sent. */
function producerLinkAllowed(res: Response, session: ISession, caller: Caller | null): boolean {
  const seat = producerSeat({ signedIn: Boolean(caller), provider: caller?.provider, email: caller?.email, emailVerified: caller?.emailVerified }, session.invitees);
  if (!seat.allow) {
    res.status(seat.status).json({ success: false, message: seat.message, needsAccount: true });
    return false;
  }
  if (seat.via === 'shared-link') logger.info('Producer seat via shared link', { sessionId: String(session._id), userId: caller?.userId });
  return true;
}

/**
 * The host's plan caps producers per session (config/plans.ts, only while
 * USAGE_ENFORCE is on). Someone already seated as producer keeps the seat.
 * Over the cap the producer link is refused; an invited producer coming in
 * through the guest link is seated as a guest instead. Null once refused.
 */
async function producerSeatOpen(res: Response, session: ISession, userId: string, wantsProducer: boolean, viaProducerLink: boolean): Promise<boolean | null> {
  if (!wantsProducer) return false;
  const existing = roleInSession(session, userId);
  if (existing === 'producer' || existing === 'host') return true;
  const free = await producerSeatFree(session, userId);
  if (free.ok) return true;
  logger.info('Producer seat refused: plan limit', { sessionId: String(session._id), userId, viaProducerLink });
  if (!viaProducerLink) return false;
  res.status(free.status).json({ success: false, message: free.message, limit: 'producers' });
  return null;
}

function lockedOut(session: ISession, userId: string | undefined): boolean {
  return entryVerdict({ kind: session.kind, room: meetingRoomOf(session.meetingRoom), seated: roleInSession(session, userId) !== null }) === 'locked';
}

/**
 * True once "This meeting is full" is sent. With the waiting room on, people
 * knock as usual and admitting checks the size instead. Someone coming in as
 * a co-host (producer link, or invited as producer) is never refused here.
 */
async function meetingFullAtLink(res: Response, session: ISession, caller: Caller | null, viaProducerLink: boolean): Promise<boolean> {
  if (session.kind !== 'meeting' || meetingRoomOf(session.meetingRoom).waitingRoom) return false;
  const invitedProducer = caller ? isInvitedProducer({ ...caller, signedIn: true }, session.invitees) : false;
  const role = roleInSession(session, caller?.userId) ?? (viaProducerLink || invitedProducer ? 'producer' : 'guest');
  const full = await refuseMeetingSeat(session, caller?.userId, role);
  if (!full) return false;
  res.status(full.status).json({ success: false, code: full.code, full: full.code === 'meeting-full', message: full.message });
  return true;
}

export const enterSession = async (req: Request, res: Response): Promise<void> => {
  try {
    // A series link (services/series/seriesLink.ts) enters its current date.
    const token = await resolveJoinToken(String(req.params.token));
    const session = await findByLinkToken(token);
    const removed = session ? null : await trashedLinkMessage(token);
    if (removed) { res.status(410).json({ success: false, code: 'removed', message: removed }); return; }
    if (!session) {
      res.status(404).json({ success: false, message: 'This join link is invalid or has expired' });
      return;
    }
    if (session.status === 'cancelled') {
      res.status(410).json({ success: false, message: 'This session was cancelled' });
      return;
    }
    // The host suspended: nobody enters and no guest is made (as joinByToken, services/trust/holds.ts).
    const hold = await holdOf({ ownerId: session.userId });
    if (hold) { res.status(hold.status).json({ success: false, code: 'removed', message: hold.message }); return; }

    const typedName = cleanName(req.body?.name);
    const caller = await signedInCaller(req);
    const viaProducerLink = isProducerLink(session.producerToken, token);
    if (viaProducerLink && !producerLinkAllowed(res, session, caller)) return;

    // A locked meeting takes nobody new: refused before a guest identity is even made.
    if (lockedOut(session, caller?.userId)) {
      res.status(423).json({ success: false, locked: true, message: 'The host locked this meeting. Ask them to unlock it, then try again.' });
      return;
    }
    // A meeting at its plan's size takes nobody new, also before a guest identity is made (services/billing/meetingSeats.ts).
    if (await meetingFullAtLink(res, session, caller, viaProducerLink)) return;

    let userId = caller?.userId;
    let email = caller?.email;
    const name = typedName ?? caller?.name ?? null;
    let accessToken: string | undefined;

    if (!userId) {
      if (!typedName) {
        res.status(400).json({ success: false, message: 'Add your name so the host knows who is joining' });
        return;
      }
      const guest = await createGuest(typedName);
      // Counted by the per-connection guest limit whatever the answer turns out to be (middleware/meetingLimits.ts).
      res.locals.guestCreated = true;
      // Their own invite link names them (?i=): kept only to pre-fill their own sign-up on the end screen.
      await rememberGuestContact(guest._id, invitedAddress(session._id, req.body?.invite, session.invitees)).catch(() => undefined);
      accessToken = await startSignIn(res, guest);
      userId = String(guest._id);
      email = undefined;
    }

    if (session.removed?.some((r) => String(r) === String(userId))) {
      res.status(403).json({ success: false, message: 'The host removed you from this session' });
      return;
    }

    const invitedProducer = caller ? isInvitedProducer({ ...caller, signedIn: true }, session.invitees) : false;
    const seatProducer = await producerSeatOpen(res, session, String(userId), viaProducerLink || invitedProducer, viaProducerLink);
    if (seatProducer === null) return;
    // The waiting room (a meeting's; a studio's for guests, never the producer link): they knock instead of taking a seat (services/meetingLobby.ts).
    const seated = roleInSession(session, String(userId)) !== null;
    if (entryVerdict({ kind: session.kind, room: meetingRoomOf(session.meetingRoom), seated, producer: viaProducerLink || invitedProducer }) === 'wait') {
      // A producer seat is only asked for here; admitting checks the link (by hash) or the invite again (services/meetingLobby.ts).
      const via = viaProducerLink ? 'link' as const : invitedProducer ? 'invite' as const : undefined;
      const status = await knock(String(session._id), { userId: String(userId), name: name ?? 'Guest', role: seatProducer && via ? 'producer' : 'guest', via, linkToken: viaProducerLink ? token : undefined });
      res.status(status === 'full' ? 503 : 202).json({ success: status !== 'full', waiting: true, status, sessionId: String(session._id), name, ...(status === 'full' ? { message: 'The waiting room is full. Try again in a few minutes.' } : {}), ...(accessToken ? { accessToken } : {}) });
      return;
    }
    const role = await addToCrew(session, { userId, name: name ?? 'Guest', email, viaProducerLink: viaProducerLink && seatProducer, invitedProducer: invitedProducer && seatProducer });
    void notifyGuestJoined(session, { userId: String(userId), name: name ?? 'Guest', role: String(role) });
    // Like sign-in, the token is also returned so the app can keep it the
    // same way it keeps a signed-in user's.
    res.status(200).json({ success: true, sessionId: String(session._id), role, name, ...(accessToken ? { accessToken } : {}) });
  } catch (error) {
    logger.error('Session entry error', error as Error);
    res.status(500).json({ success: false, message: 'Could not let you into this session' });
  }
};

/**
 * The green room reports what this person's device actually did: a live
 * camera picture and sound reaching the mic. Stored on their crew entry so
 * the host's home can show who is ready before the session starts. Only the
 * person themselves can report, and only for a session they are crew on.
 */
export const reportCheck = async (req: Request, res: Response): Promise<void> => {
  try {
    const { camera, mic, headphones, uplinkMbps } = req.body ?? {};
    if (typeof camera !== 'boolean' || typeof mic !== 'boolean') {
      res.status(400).json({ success: false, message: 'camera and mic must be true or false' });
      return;
    }
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      res.status(400).json({ success: false, message: 'Invalid session ID' });
      return;
    }
    const userId = req.user?.userId;
    const result = await Session.updateOne(
      { _id: req.params.id, 'crew.userId': userId },
      { $set: { 'crew.$.check': {
        camera, mic, at: new Date(),
        // Optional: null = the browser could not tell; the upload speed is a rough one-off measurement.
        headphones: typeof headphones === 'boolean' ? headphones : null,
        ...(typeof uplinkMbps === 'number' && Number.isFinite(uplinkMbps) && uplinkMbps >= 0 ? { uplinkMbps: Math.round(uplinkMbps * 10) / 10 } : {}),
      } } },
    );
    if (result.matchedCount === 0) {
      // The host has no crew entry and needs no report; anyone else is not on this session.
      res.status(204).end();
      return;
    }
    res.status(200).json({ success: true });
  } catch (error) {
    logger.error('Device check report error', error as Error);
    res.status(500).json({ success: false, message: 'Could not save your device check' });
  }
};
