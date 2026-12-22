import mongoose from 'mongoose';
import { IN_TRASH } from '../../utils/trashRules';
import { cancelListingsOf } from '../social/scheduledStreams';
import Session, { ISession } from '../../models/Session';
import Webinar from '../../models/Webinar';
import Setup from '../../models/Setup';
import { Project } from '../../models/Project';
import { projectAccess } from '../workspaceAccess';
import { SessionSeries, type ISessionSeries } from '../../models/SessionSeries';
import { occurrenceDate } from '../../utils/recurrence';
import { logger } from '../../utils/logger';
import { ensureSlug } from '../sessionSlug';
import { bookingSlot } from '../inviteEmail';
import { bumpSeriesSequence, seriesEmailed, sendSeriesCancel, shapeOf } from './seriesInvites';
import { slotOn } from './seriesIcs';
import { startingRoom } from '../../utils/meetingRoom';
import { env } from '../../config/env';

/**
 * The rolling window of a repeating booking: the next WINDOW dates exist as
 * real Sessions (each with its own join link, invite list and reminders, the
 * way Zoom makes each occurrence joinable and Livestorm lists each session of
 * a series), made when the series is booked and topped up by the
 * `session-series` queue. Making one is idempotent: the unique index on
 * (seriesId, seriesIndex) refuses a second copy, and `lastIndex` only grows.
 * A date whose time has already passed is skipped, never made.
 */

export const WINDOW = 4;
const LIVE_STATES: ISession['status'][] = ['scheduled', 'waiting', 'active'];

/** Webinar settings worth carrying to the next date; counts, links, keys, sends and replays stay with their own date. */
const WEBINAR_SKIP = ['_id', 'id', '__v', 'sessionId', 'publicId', 'registered', 'exportedAt', 'sent', 'liveSentFor', 'replaySentAt', 'purgedAt', 'watchUrl', 'createdAt', 'updatedAt', 'slug', 'crmAfterShowFor'];

/** Copies the registration page of the latest earlier date with one (fresh address, nobody registered). */
async function copyWebinar(series: ISessionSeries, session: ISession): Promise<void> {
  const earlier = await Session.find({ seriesId: series._id, seriesIndex: { $lt: session.seriesIndex ?? 0 } }).sort({ seriesIndex: -1 }).limit(WINDOW * 2).select('_id').lean<Array<{ _id: mongoose.Types.ObjectId }>>();
  if (!earlier.length) return;
  const source = await Webinar.findOne({ sessionId: { $in: earlier.map((e) => e._id) } }).sort({ createdAt: -1 }).lean<Record<string, unknown>>();
  if (!source) return;
  const copy: Record<string, unknown> = { ...source };
  for (const k of WEBINAR_SKIP) delete copy[k];
  const audience = copy.audience as Record<string, unknown> | undefined;
  if (audience) copy.audience = { ...audience, streamKey: undefined };
  const replay = copy.replay as Record<string, unknown> | undefined;
  if (replay) copy.replay = { ...replay, exportId: null };
  try {
    await Webinar.create({ ...copy, userId: series.userId, sessionId: session._id });
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
  }
}

/**
 * The series' "Streams to" for a new date, while it is still one of the booker's own setups (the
 * rule of services/bookingSetup.ts, asked again because a setup can be deleted after booking).
 */
export async function occurrenceSetup(series: Pick<ISessionSeries, 'kind' | 'setupId' | 'userId'>): Promise<mongoose.Types.ObjectId | undefined> {
  if (series.kind === 'meeting' || !series.setupId) return undefined;
  return (await Setup.exists({ _id: series.setupId, userId: series.userId })) ? series.setupId : undefined;
}

/** One date of the series as a Session. Null when it already exists. */
export async function createOccurrence(series: ISessionSeries, index: number, day: string): Promise<ISession | null> {
  const invitees = series.invitees.map((i) => ({ email: i.email, role: i.role, ...(i.invitedAt ? { invitedAt: i.invitedAt } : {}) }));
  const setupId = await occurrenceSetup(series);
  try {
    const session = await Session.create({
      userId: series.userId, projectId: series.projectId, name: series.name, kind: series.kind,
      meetingRoom: startingRoom(series.kind, undefined, env.STUDIO_WAITING_ROOM_DEFAULT, env.ASK_TO_JOIN_DEFAULT),
      ...(series.meetingNotes ? { meetingNotes: series.meetingNotes } : {}),
      ...(setupId ? { live: { setupId } } : {}),
      date: new Date(day), startTime: series.startTime, endTime: series.endTime, timezone: series.timezone,
      description: series.description, invitees, status: 'scheduled',
      seriesId: series._id, seriesIndex: index, seriesDate: day,
    });
    await ensureSlug(session);
    await copyWebinar(series, session).catch((e: Error) => logger.warn('Series: registration page not copied', { seriesId: String(series._id), error: e.message }));
    return session;
  } catch (error) {
    if ((error as { code?: number }).code === 11000) return null;
    throw error;
  }
}

/** Dates of the series still to come and not cancelled. */
export async function upcomingCount(seriesId: mongoose.Types.ObjectId, now = Date.now()): Promise<number> {
  const rows = await Session.find({ seriesId, status: { $in: LIVE_STATES }, date: { $gte: new Date(now - 2 * 86_400_000) } }).select('date startTime endTime timezone').lean<Array<Pick<ISession, 'date' | 'startTime' | 'endTime' | 'timezone'>>>();
  return rows.filter((r) => (bookingSlot(r.date, r.startTime, r.endTime, r.timezone)?.end ?? 0) > now).length;
}

/**
 * The show still exists and the person who booked the series may still edit it. A database error
 * throws (the pass tries again later); it never reads as "no access" and never stops a series.
 */
export async function stillAllowed(series: Pick<ISessionSeries, 'userId' | 'projectId'>): Promise<boolean> {
  if (!(await Project.exists({ _id: series.projectId }))) return false;
  return (await projectAccess(String(series.userId), series.projectId, 'edit')).ok;
}

/** Ends a series whose booker lost the show: dates to come cancelled, one calendar CANCEL to the people invited. */
export async function stopSeries(series: ISessionSeries, now = Date.now()): Promise<void> {
  const claimed = await SessionSeries.updateOne({ _id: series._id, status: 'active' }, { $set: { status: 'cancelled' } });
  if (claimed.modifiedCount !== 1) return;
  series.status = 'cancelled';
  const open = await Session.find({ seriesId: series._id, status: 'scheduled' }).select('date startTime endTime timezone').lean<Array<Pick<ISession, '_id' | 'date' | 'startTime' | 'endTime' | 'timezone'>>>();
  const ahead = open.filter((s) => (bookingSlot(s.date, s.startTime, s.endTime, s.timezone)?.start ?? 0) > now).map((s) => s._id);
  await Session.updateMany({ _id: { $in: ahead } }, { $set: { status: 'cancelled' } });
  for (const id of ahead) void cancelListingsOf(id).catch((e: Error) => logger.warn('Stream listings not removed', { error: e.message }));
  logger.info('Series stopped: its show is gone or its booker lost access', { seriesId: String(series._id), cancelled: ahead.length });
  const people = seriesEmailed(series);
  if (!people.length) return;
  await bumpSeriesSequence(series);
  await sendSeriesCancel(series, people).catch((e: Error) => logger.warn('Series stop emails failed', { seriesId: String(series._id), error: e.message }));
}

/** Tops the series up to WINDOW dates ahead. Returns how many were made. */
export async function fillSeries(seriesId: mongoose.Types.ObjectId | string, now = Date.now()): Promise<number> {
  let made = 0;
  for (let guard = 0; guard < WINDOW * 3; guard++) {
    const series = await SessionSeries.findById(seriesId);
    if (!series || series.status !== 'active') break;
    // The show was deleted (Library), or whoever booked it may no longer edit that show (removed from the
    // workspace, made a viewer): the series makes no more dates and its dates to come are called off.
    // A show in the Trash pauses its series: nothing made, nothing called off, until it is restored or purged.
    if (await Project.exists({ _id: series.projectId, ...IN_TRASH })) break;
    if (!(await stillAllowed(series))) {
      await stopSeries(series, now);
      break;
    }
    if ((await upcomingCount(series._id as mongoose.Types.ObjectId, now)) >= WINDOW) break;
    const index = series.lastIndex + 1;
    const day = occurrenceDate(shapeOf(series).rule, index);
    if (!day) break;
    const passed = slotOn(series, day).end <= now || series.exdates.includes(day);
    if (!passed && (await createOccurrence(series, index, day))) made++;
    await SessionSeries.updateOne({ _id: series._id }, { $max: { lastIndex: index } });
  }
  return made;
}

/** The queue's pass: every active series, topped up. */
export async function fillAllSeries(now = Date.now()): Promise<{ series: number; made: number }> {
  const ids = await SessionSeries.find({ status: 'active' }).select('_id').lean<Array<{ _id: mongoose.Types.ObjectId }>>();
  let made = 0;
  for (const { _id } of ids) {
    try { made += await fillSeries(_id, now); } catch (error) { logger.error('Series: dates not made', { seriesId: String(_id), error: (error as Error).message }); }
  }
  return { series: ids.length, made };
}
