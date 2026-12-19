import { Request, Response } from 'express';
import { rememberGuestContact } from '../services/growth/guestContact';
import User from '../models/User';
import Webinar from '../models/Webinar';
import { findSessionRole } from '../services/sessionAccess';
import { getIOSafe } from '../services/socketService';
import { startSignIn } from '../services/signInSession';
import { notifyGuestJoined } from '../services/notifyEvents';
import { openByToken } from '../services/webinarWatch';
import { audienceFeedConfigured, audienceSettingsOf } from '../services/audience/feed';
import { attendeeRows, chatHistory, meOf, setAudience, setHidden } from '../services/audience/attendees';
import { pushCrewPeople, pushHidden, pushMe } from '../services/audience/push';
import { cleanGuestName, inviteState } from '../utils/audienceRules';
import { addToCrew, createGuest } from './sessionEntryController';
import { logger } from '../utils/logger';
import { sendCueEvent } from '../services/streamChat/registry';

/**
 * The view-only audience over REST. Crew (host and producers of the session,
 * the studio's Audience panel): read chat, hands and mutes; hide a line; mute
 * an attendee from chat; lower a hand; invite to the stage. The attendee:
 * accept a stage invite, which seats them as a named guest exactly like the
 * guest link does (sessionEntryController), only while the invite is open.
 * Live changes reach both sides over the socket (services/audience/push.ts).
 */

const fail = (res: Response, what: string) => (error: unknown) => {
  logger.error(what, error as Error);
  res.status(500).json({ success: false, message: 'Something went wrong. Try again.' });
};

const sid = (req: Request): string => String(req.params.sessionId ?? '');

/** Host or producer of this session; answers 404 otherwise. */
async function crewOf(req: Request, res: Response): Promise<string | null> {
  const access = await findSessionRole(sid(req), req.user?.userId);
  if (access && (access.role === 'host' || access.role === 'producer')) return String(access.session._id);
  res.status(404).json({ success: false, message: 'Session not found' });
  return null;
}

/** GET /api/webinars/session/:sessionId/audience */
export const getAudience = async (req: Request, res: Response): Promise<void> => {
  try {
    const sessionId = await crewOf(req, res);
    if (!sessionId) return;
    const w = await Webinar.findOne({ sessionId }).select('audience');
    res.json({
      success: true,
      audience: {
        webinar: Boolean(w), configured: audienceFeedConfigured(), settings: audienceSettingsOf(w),
        chat: await chatHistory(sessionId, true), people: await attendeeRows(sessionId),
      },
    });
  } catch (e) { fail(res, 'Audience read failed')(e); }
};

/** POST /api/webinars/session/:sessionId/audience/messages/:messageId/hide { hidden } */
export const postHide = async (req: Request, res: Response): Promise<void> => {
  try {
    const sessionId = await crewOf(req, res);
    if (!sessionId) return;
    const hidden = (req.body as { hidden?: unknown })?.hidden !== false;
    if (!(await setHidden(sessionId, String(req.params.messageId), hidden))) { res.status(404).json({ success: false, message: 'That message is gone.' }); return; }
    const io = getIOSafe();
    if (io) {
      pushHidden(io, sessionId, String(req.params.messageId), hidden);
      // The same line in the crew's Stream chat hides too (services/streamChat/registry.ts).
      await sendCueEvent((room, event, payload) => { io.to(room).emit(event, payload); }, sessionId, { type: 'hidden', id: String(req.params.messageId), hidden })
        .catch((error: Error) => logger.warn('Watch page hide not sent to Stream chat', { sessionId, error: error.message }));
    }
    res.json({ success: true, hidden });
  } catch (e) { fail(res, 'Audience hide failed')(e); }
};

type Act = 'mute' | 'unmute' | 'lower' | 'invite' | 'uninvite';
const ACTS: ReadonlySet<string> = new Set(['mute', 'unmute', 'lower', 'invite', 'uninvite']);

function changeOf(act: Act, now: Date): Parameters<typeof setAudience>[2] {
  switch (act) {
    case 'mute': return { mutedAt: now };
    case 'unmute': return { mutedAt: null };
    case 'lower': return { handAt: null };
    // Inviting lowers the hand: the request is answered.
    case 'invite': return { invitedAt: now, joinedAt: null, handAt: null };
    default: return { invitedAt: null };
  }
}

/** POST /api/webinars/session/:sessionId/audience/attendees/:registrantId/:act */
export const postAttendeeAct = async (req: Request, res: Response): Promise<void> => {
  try {
    const sessionId = await crewOf(req, res);
    if (!sessionId) return;
    const act = String(req.params.act);
    if (!ACTS.has(act)) { res.status(400).json({ success: false, message: 'Unknown action.' }); return; }
    const r = await setAudience(sessionId, String(req.params.registrantId), changeOf(act as Act, new Date()));
    if (!r) { res.status(404).json({ success: false, message: 'That attendee is not registered for this show.' }); return; }
    const io = getIOSafe();
    if (io) { pushMe(io, String(r._id), meOf(r)); pushCrewPeople(io, sessionId); }
    logger.info('Audience attendee changed', { sessionId, act });
    res.json({ success: true, me: meOf(r) });
  } catch (e) { fail(res, 'Audience action failed')(e); }
};

/** Who is accepting: a signed-in account keeps its own seat; anyone else becomes a named guest. */
async function seatOf(req: Request, res: Response, name: string): Promise<{ userId: string; email?: string; accessToken?: string }> {
  const signedIn = req.user?.userId ? await User.findById(req.user.userId).select('email provider') : null;
  if (signedIn) return { userId: String(signedIn._id), email: signedIn.provider === 'guest' ? undefined : signedIn.email };
  const guest = await createGuest(name);
  return { userId: String(guest._id), accessToken: await startSignIn(res, guest) };
}

/** POST /api/webinars/watch/:token/stage { name } — accept the host's invite to the stage. */
export const postAcceptStage = async (req: Request, res: Response): Promise<void> => {
  try {
    const o = await openByToken(req.params.token);
    if (!o) { res.status(404).json({ success: false, message: 'This watch link does not work.' }); return; }
    const state = inviteState(o.r.audience, Date.now());
    if (state !== 'open') { res.status(410).json({ success: false, message: state === 'used' ? 'You already joined the stage from this invite.' : 'The invite to the stage has ended. Raise your hand to ask again.' }); return; }
    if (o.session.status === 'cancelled') { res.status(410).json({ success: false, message: 'This event was cancelled.' }); return; }
    const name = cleanGuestName((req.body as { name?: unknown })?.name, o.r.name);
    const seat = await seatOf(req, res, name);
    // A new guest from a registration: their address pre-fills their own sign-up on the end screen (services/growth/guestContact.ts).
    if (seat.accessToken && !o.r.email.endsWith('.invalid')) await rememberGuestContact(seat.userId, o.r.email).catch(() => undefined);
    if (o.session.removed?.some((x) => String(x) === seat.userId)) { res.status(403).json({ success: false, message: 'The host removed you from this session.' }); return; }
    const role = await addToCrew(o.session, { userId: seat.userId, name, email: seat.email, viaProducerLink: false, invitedProducer: false });
    const sessionId = String(o.session._id);
    await setAudience(sessionId, String(o.r._id), { joinedAt: new Date(), handAt: null });
    void notifyGuestJoined(o.session, { userId: seat.userId, name, role: String(role) });
    const io = getIOSafe();
    if (io) pushCrewPeople(io, sessionId);
    res.json({ success: true, sessionId, role, name, ...(seat.accessToken ? { accessToken: seat.accessToken } : {}) });
  } catch (e) { fail(res, 'Accepting the stage invite failed')(e); }
};
