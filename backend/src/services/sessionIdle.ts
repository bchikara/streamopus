import Session, { type ISession } from '../models/Session';
import { Recording } from '../models/Project';
import { StreamRun } from '../models/Usage';
import { idleClose, showOver } from '../utils/idleClose';
import { bookingSlot } from './inviteEmail';
import SessionStateService from './SessionStateService';

type OnAirFields = Pick<ISession, '_id' | 'recordingActive' | 'rehearsalTakeIds'>;

/**
 * Did this session go on air: a stream ran, or a real take was recorded (a
 * rehearsal take does not count)? With `since`, only from that moment on
 * (this studio visit); without, ever.
 */
export async function wentOnAir(session: OnAirFields, since?: Date | null): Promise<boolean> {
  if (session.recordingActive) return true;
  const sessionId = String(session._id);
  const after = since ? { $gte: since } : undefined;
  const run = await StreamRun.exists(after ? { sessionId, $or: [{ startedAt: after }, { endedAt: { $exists: false } }] } : { sessionId });
  if (run) return true;
  const rehearsal = (session.rehearsalTakeIds ?? []).filter(Boolean);
  const take = await Recording.exists({
    sessionId: session._id,
    ...(rehearsal.length ? { tempRecordingId: { $nin: rehearsal } } : {}),
    ...(after ? { createdAt: after } : {}),
  });
  return Boolean(take);
}

/** The booked start of a session, or null when it has none that can be read. */
export function scheduledStartOf(s: Pick<ISession, 'date' | 'startTime' | 'endTime' | 'timezone'>): number | null {
  if (!s.date) return null;
  const slot = bookingSlot(s.date, s.startTime, s.endTime, s.timezone || 'UTC');
  return slot?.start ?? new Date(s.date).getTime();
}

export type IdleOutcome = 'ended' | 'kept-booked' | 'gone';

/**
 * The studio emptied out (or the host never came back): end the session, or,
 * for a visit before the booked start that never went on air or recorded,
 * put it back to scheduled (utils/idleClose.ts) so the registration page,
 * reminders and the Today list carry on.
 */
export async function closeIdleSession(sessionId: string, now = Date.now()): Promise<IdleOutcome> {
  const session = await Session.findById(sessionId).select('date startTime endTime timezone status startedAt recordingActive rehearsalTakeIds');
  if (!session) return 'gone';
  if (session.status === 'ended' || session.status === 'cancelled') return 'ended';
  const onAir = await wentOnAir(session, session.startedAt ?? null);
  if (idleClose({ scheduledStart: scheduledStartOf(session), now, onAir }) === 'keep-booked') {
    await Session.updateOne({ _id: session._id, status: { $in: ['active', 'waiting'] } }, { $set: { status: 'scheduled' }, $unset: { startedAt: 1 } });
    return 'kept-booked';
  }
  await SessionStateService.updateSessionStatus(sessionId, 'ended');
  return 'ended';
}

/**
 * The `wentOnAir` input of showOver (utils/idleClose.ts): read from the
 * database only when it matters, a status of 'ended' before the booked start.
 */
export async function onAirIfEndedEarly(session: ISession, slotStart: number, now = Date.now()): Promise<boolean> {
  return session.status === 'ended' && now < slotStart ? wentOnAir(session) : false;
}

/** Is this booked show over (utils/idleClose.ts showOver)? */
export async function bookedShowOver(session: ISession, slot: { start: number; end: number }, now = Date.now()): Promise<boolean> {
  const onAir = await onAirIfEndedEarly(session, slot.start, now);
  return showOver({ status: session.status, slotStart: slot.start, slotEnd: slot.end, now, wentOnAir: onAir });
}
