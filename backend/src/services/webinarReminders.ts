import Session, { ISession } from '../models/Session';
import Webinar, { IWebinar } from '../models/Webinar';
import Registrant, { IRegistrant } from '../models/Registrant';
import { sendToRegistrant, slotOf, whenText } from './webinarService';
import { bookedShowOver } from './sessionIdle';
import { endedAtOf, isStreaming, replayFile } from './webinarWatch';
import { issueDueCertificates } from './certificateService';
import { afterShowPass } from './crm/sync';
import { dueReminders, liveEmailDue, reminderKey, reminderLead, replayAccess, wantsReminder } from '../utils/webinarRules';
import { logger } from '../utils/logger';
import { ACCESS_FILTER } from '../utils/payments/ticketRules';

/**
 * Registrant emails on the invite reminders' clock (services/inviteReminders.ts
 * calls this on every tick): the host's reminders (a week, a day, an hour
 * before by default, or their own offsets), "We're live" when the stream
 * starts, and "Replay is ready" once the replay exists. Each is claimed with
 * an atomic update before anything is sent, keyed by the start it is for, so
 * two servers never send it twice and a moved show gets its reminders again.
 * Unsubscribed registrants get nothing.
 */

const DAY = 86400000;
/** Replays can be chosen long after the show; reminders can be set a month ahead. */
const WINDOW_BEFORE = 32 * DAY;
const WINDOW_AFTER = 32 * DAY;

type Send = (r: IRegistrant) => Promise<void>;

async function eachSubscribed(w: IWebinar, extra: Record<string, unknown>, send: Send): Promise<number> {
  let n = 0;
  const cursor = Registrant.find({ webinarId: w._id, source: { $exists: false }, unsubscribedAt: { $exists: false }, ...ACCESS_FILTER, ...extra }).cursor();
  for await (const r of cursor) {
    try { await send(r); n++; } catch (e) {
      logger.warn('Webinar email failed', { webinarId: String(w._id), error: e instanceof Error ? e.message : String(e) });
    }
  }
  return n;
}

async function claimReminder(w: IWebinar, offset: number, start: number): Promise<boolean> {
  const key = `sent.${reminderKey(offset)}`;
  const r = await Webinar.updateOne({ _id: w._id, [key]: { $ne: start } }, { $set: { [key]: start } });
  return r.modifiedCount === 1;
}

async function reminders(w: IWebinar, session: ISession, now: number): Promise<number> {
  if (session.status !== 'scheduled' && session.status !== 'waiting') return 0;
  const { start } = slotOf(session);
  let sent = 0;
  for (const off of dueReminders({ start, now, offsets: w.reminderOffsets, sent: w.sent })) {
    if (!(await claimReminder(w, off, start))) continue;
    const before = new Date(start - off * 60000);
    sent += await eachSubscribed(w, { createdAt: { $lt: before } }, (r) => (wantsReminder(r.createdAt.getTime(), start, off)
      ? sendToRegistrant(w, session, r, 'reminder', { lead: reminderLead(off) }) : Promise.resolve()));
  }
  return sent;
}

async function liveNow(w: IWebinar, session: ISession, now: number): Promise<number> {
  const slot = slotOf(session);
  if (!w.liveEmail || w.liveSentFor === slot.start || session.status === 'cancelled') return 0;
  const live = await isStreaming(String(session._id));
  if (!liveEmailDue({ live, enabled: w.liveEmail, sentFor: w.liveSentFor, start: slot.start, end: slot.end, now })) return 0;
  const claimed = await Webinar.updateOne({ _id: w._id, liveSentFor: { $ne: slot.start } }, { $set: { liveSentFor: slot.start } });
  if (claimed.modifiedCount !== 1) return 0;
  return eachSubscribed(w, {}, (r) => sendToRegistrant(w, session, r, 'live'));
}

async function replayReady(w: IWebinar, session: ISession, now: number): Promise<number> {
  if (!w.replay.enabled || w.replaySentAt || session.status === 'cancelled') return 0;
  if (!(await bookedShowOver(session, slotOf(session), now))) return 0;
  const access = replayAccess({ endedAt: endedAtOf(session), expiresDays: w.replay.expiresDays, now });
  if (!access.open || !(await replayFile(w, session))) return 0;
  const claimed = await Webinar.updateOne({ _id: w._id, replaySentAt: { $exists: false } }, { $set: { replaySentAt: new Date(now) } });
  if (claimed.modifiedCount !== 1) return 0;
  return eachSubscribed(w, {}, (r) => sendToRegistrant(w, session, r, 'replay', access.expiresAt ? { expires: whenText(access.expiresAt, r.timezone || session.timezone) } : {}));
}

/** One pass over the webinars whose show is within the window. Returns how many emails went. */
export async function sendDueWebinarEmails(now = Date.now()): Promise<number> {
  // Webinars are few next to sessions: start from them, then keep the shows inside the window.
  const webinars = await Webinar.find({ purgedAt: { $exists: false } });
  if (!webinars.length) return 0;
  const sessions = await Session.find({
    _id: { $in: webinars.map((w) => w.sessionId) }, status: { $ne: 'cancelled' },
    date: { $gte: new Date(now - WINDOW_AFTER), $lte: new Date(now + WINDOW_BEFORE) },
  });
  const byId = new Map(sessions.map((s) => [String(s._id), s]));
  let sent = 0;
  for (const w of webinars) {
    const session = byId.get(String(w.sessionId));
    if (!session) continue;
    sent += await reminders(w, session, now);
    sent += await liveNow(w, session, now);
    sent += await replayReady(w, session, now);
    sent += await issueDueCertificates(w, session, now).catch((e: Error) => {
      logger.warn('Certificates pass failed', { webinarId: String(w._id), error: e.message });
      return 0;
    });
    // After the show: attended (live minutes) or no-show to the host's CRM and webhooks, once per start.
    await afterShowPass(w, session, now).catch((e: Error) => logger.warn('CRM after-show pass failed', { webinarId: String(w._id), error: e.message }));
  }
  return sent;
}

/** Called the moment a stream starts, so "We're live" does not wait for the next tick. Never throws. */
export async function notifyWebinarLive(sessionId: string): Promise<void> {
  try {
    const w = await Webinar.findOne({ sessionId });
    const session = w ? await Session.findById(sessionId) : null;
    if (w && session) await liveNow(w, session, Date.now());
  } catch (e) {
    logger.warn('We are live emails failed', { sessionId, error: e instanceof Error ? e.message : String(e) });
  }
}
