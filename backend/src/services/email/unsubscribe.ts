import mongoose from 'mongoose';
import { EMAIL_BY_DEFAULT } from '../../models/Notification';
import User from '../../models/User';
import Registrant from '../../models/Registrant';
import Session from '../../models/Session';
import type { UnsubscribeScope } from './unsubscribeToken';
import { MEETING_EMAIL_KINDS } from './catalog';
import { suppressKinds } from './suppression';

/**
 * What a one-click unsubscribe turns off (the token says which one):
 *  - notification: that kind stops emailing this account, the same as
 *    unticking it under Settings > Notifications (emailOff for kinds that
 *    email by default, removed from `email` for opt-in kinds);
 *  - registrant: every email about that event, the same as the watch page's
 *    "Stop these emails" (Registrant.unsubscribedAt);
 *  - invitee: reminders for that one booking (invitees[].remindersOffAt);
 *    a moved time or a cancellation still reaches them.
 * Repeating it is harmless. Returns what the person sees on the page.
 */

export interface UnsubscribeResult { ok: boolean; message: string }

const NOT_FOUND: UnsubscribeResult = { ok: false, message: 'This link no longer matches anything to turn off.' };

async function offNotification(userId: string, kind: string): Promise<UnsubscribeResult> {
  const update = (EMAIL_BY_DEFAULT as readonly string[]).includes(kind)
    ? { $addToSet: { 'notificationPrefs.emailOff': kind } }
    : { $pull: { 'notificationPrefs.email': kind } };
  const r = await User.updateOne({ _id: new mongoose.Types.ObjectId(userId) }, update);
  return r.matchedCount ? { ok: true, message: 'Done. Cue will not email you about this any more. You can turn it back on in Settings, under Notifications.' } : NOT_FOUND;
}

async function offRegistrant(registrantId: string): Promise<UnsubscribeResult> {
  const r = await Registrant.updateOne({ _id: new mongoose.Types.ObjectId(registrantId), unsubscribedAt: { $exists: false } }, { $set: { unsubscribedAt: new Date() } });
  if (r.matchedCount) return { ok: true, message: 'Done. You will get no more emails about this event. Your watch link still works.' };
  const exists = await Registrant.exists({ _id: new mongoose.Types.ObjectId(registrantId) });
  return exists ? { ok: true, message: 'You had already turned off emails about this event.' } : NOT_FOUND;
}

async function offInvitee(sessionId: string, email: string): Promise<UnsubscribeResult> {
  const session = await Session.findById(sessionId).select('invitees');
  const i = session?.invitees.findIndex((p) => p.email.trim().toLowerCase() === email) ?? -1;
  if (!session || i < 0) return NOT_FOUND;
  await Session.updateOne({ _id: session._id }, { $set: { [`invitees.${i}.remindersOffAt`]: new Date() } });
  return { ok: true, message: 'Done. No more reminders for this session. If the time changes or it is cancelled, you will still hear.' };
}

async function offMeetingMail(email: string): Promise<UnsubscribeResult> {
  await suppressKinds(email, MEETING_EMAIL_KINDS, 'unsubscribe-link');
  return { ok: true, message: 'Done. You will get no more meeting follow-ups or action item reminders sent through Cue.' };
}

async function offLifecycle(userId: string, topic: string): Promise<UnsubscribeResult> {
  const r = await User.updateOne({ _id: new mongoose.Types.ObjectId(userId) }, { $addToSet: { 'notificationPrefs.lifecycleOff': topic } });
  return r.matchedCount ? { ok: true, message: 'Done. Cue will not send you these emails any more. You can turn them back on in Settings, under Notifications.' } : NOT_FOUND;
}

async function offReviewer(id: string): Promise<UnsubscribeResult> {
  const { ReviewerEmail } = await import('../../models/ReviewerEmail');
  await ReviewerEmail.deleteOne({ _id: new mongoose.Types.ObjectId(id) });
  return { ok: true, message: 'Done. Your address was deleted; no more emails about replies on this review link.' };
}

async function offBatch(userId: string): Promise<UnsubscribeResult> {
  const r = await User.updateOne({ _id: new mongoose.Types.ObjectId(userId) }, { $set: { 'notificationPrefs.batch': 'off' } });
  return r.matchedCount ? { ok: true, message: 'Done. Comment and approval updates stay in your Cue inbox; no more emails about them. Mentions still email you. Change it in Settings, under Notifications.' } : NOT_FOUND;
}

export function applyUnsubscribe(scope: UnsubscribeScope): Promise<UnsubscribeResult> {
  switch (scope.t) {
    case 'notification': return offNotification(scope.userId, scope.kind);
    case 'registrant': return offRegistrant(scope.registrantId);
    case 'invitee': return offInvitee(scope.sessionId, scope.email);
    case 'meeting': return offMeetingMail(scope.email);
    case 'lifecycle': return offLifecycle(scope.userId, scope.topic);
    case 'batch': return offBatch(scope.userId);
    case 'reviewer': return offReviewer(scope.id);
  }
}

/** What the confirm page says it will turn off. */
export function describeScope(scope: UnsubscribeScope): string {
  switch (scope.t) {
    case 'notification': return 'Stop this kind of notification email from Cue?';
    case 'registrant': return 'Stop all emails about this event?';
    case 'invitee': return 'Stop reminders for this session?';
    case 'meeting': return 'Stop meeting follow-ups and action item reminders?';
    case 'reviewer': return 'Stop emails about replies to your comments on this review link?';
    case 'batch': return 'Stop batched comment and approval emails from Cue? Mentions still email you.';
    case 'lifecycle': return scope.topic === 'digest' ? 'Stop the weekly digest from Cue?' : scope.topic === 'usage' ? 'Stop plan usage alerts from Cue?' : 'Stop tips for getting started with Cue?';
  }
}
