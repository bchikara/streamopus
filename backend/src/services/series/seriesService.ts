import mongoose from 'mongoose';
import { cancelListingsOf } from '../social/scheduledStreams';
import Session, { ISession } from '../../models/Session';
import { SessionSeries, type ISessionSeries } from '../../models/SessionSeries';
import { canonicalTimeZone } from '../social/zonedTime';
import { bookingSlot } from '../inviteEmail';
import { isYmd, occurrenceDate, readRepeat, ruleBefore, ruleFrom, type RepeatRule } from '../../utils/recurrence';
import { logger } from '../../utils/logger';
import { fillSeries } from './occurrences';
import { slotOn } from './seriesIcs';
import { bumpSeriesSequence, seriesEmailed, sendSeriesCancel, sendSeriesInvites, shapeOf, type Person } from './seriesInvites';
import { readNotesChoice } from '../../utils/meetingRules';
import { bookedSetup } from '../bookingSetup';

/**
 * Booking, changing and calling off a repeating booking. Google Calendar's
 * rules: "this one" is an ordinary change to that date's Session
 * (controllers/sessionController.ts, emailed as an override of the series
 * event); "this and following" from the first date changes the series in
 * place, from a later one ends the series the day before and starts a new
 * one that takes over the dates already made (their join links and the
 * people who opened them stay); "the whole series" cancels every date to
 * come with one calendar CANCEL.
 */

const HM = /^([01]\d|2[0-3]):[0-5]\d$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ROLES = new Set(['guest', 'audience', 'producer']);
const MAX_INVITEES = 50;
const OPEN: ISession['status'][] = ['scheduled', 'waiting'];

export class SeriesInputError extends Error {}

type Invitee = { email: string; role: 'guest' | 'audience' | 'producer' };

export function readInvitees(raw: unknown): Invitee[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > MAX_INVITEES) throw new SeriesInputError(`Add up to ${MAX_INVITEES} people.`);
  const seen = new Set<string>();
  const out: Invitee[] = [];
  for (const i of raw as Array<Record<string, unknown>>) {
    const email = typeof i?.email === 'string' ? i.email.trim().toLowerCase() : '';
    if (!EMAIL.test(email) || email.length > 254) throw new SeriesInputError(`${email || 'That'} is not an email address.`);
    if (typeof i.role !== 'string' || !ROLES.has(i.role)) throw new SeriesInputError('Each person needs a role.');
    if (!seen.has(email)) { seen.add(email); out.push({ email, role: i.role as Invitee['role'] }); }
  }
  return out;
}

export interface SeriesFields { name: string; description?: string; startTime: string; endTime: string; timezone: string }

function readFields(body: Record<string, unknown>, base?: SeriesFields): SeriesFields {
  const pick = <K extends keyof SeriesFields>(k: K): unknown => (body[k] !== undefined ? body[k] : base?.[k]);
  const name = typeof pick('name') === 'string' ? (pick('name') as string).trim().slice(0, 200) : '';
  if (!name) throw new SeriesInputError('Give it a name.');
  const startTime = pick('startTime'); const endTime = pick('endTime');
  if (typeof startTime !== 'string' || !HM.test(startTime) || typeof endTime !== 'string' || !HM.test(endTime)) throw new SeriesInputError('Pick a start and end time.');
  const timezone = canonicalTimeZone(pick('timezone'));
  if (!timezone) throw new SeriesInputError('Pick a time zone.');
  const d = pick('description');
  const description = typeof d === 'string' && d.trim() ? d.trim().slice(0, 2000) : undefined;
  return { name, description, startTime, endTime, timezone };
}

function readRule(raw: unknown, startDate: unknown): RepeatRule {
  const r = readRepeat(raw, startDate);
  if (!r.ok) throw new SeriesInputError(r.error);
  return r.rule;
}

/**
 * "Streams to" on a series (ux-booking-series-setup): the single-booking rule (services/bookingSetup.ts),
 * only the booker's own setups and never on a meeting. undefined = leave as is, '' or null = none.
 */
async function seriesSetup(userId: string, raw: unknown, kind: string): Promise<{ change: false } | { change: true; id: mongoose.Types.ObjectId | null }> {
  const setup = await bookedSetup(userId, raw, kind);
  if (!setup.ok) throw new SeriesInputError(setup.message);
  return setup.change ? { change: true, id: setup.id } : { change: false };
}

const guestsOf = (list: Invitee[]): Person[] => list.filter((i) => i.role !== 'audience').map((i) => ({ email: i.email, role: i.role as Person['role'] }));

/** POST /api/series: the series, its first dates, and one invite per guest or producer. */
export async function createSeries(userId: string, projectId: string, body: Record<string, unknown>, now = Date.now()): Promise<{ series: ISessionSeries; sessions: ISession[] }> {
  const fields = readFields(body);
  const rule = readRule(body.repeat, body.date);
  if (slotOn({ ...fields }, rule.startDate).end <= now) throw new SeriesInputError('That time has already passed. Pick a later time.');
  const invitees = readInvitees(body.invitees);
  const kind = body.kind === 'meeting' ? 'meeting' : 'show';
  const setup = await seriesSetup(userId, body.setupId, kind);
  const series = await SessionSeries.create({
    userId, projectId, ...fields, kind, rule, invitees, ...(setup.change && setup.id ? { setupId: setup.id } : {}),
    ...(body.kind === 'meeting' ? { meetingNotes: readNotesChoice(body.meetingNotes) } : {}),
  });
  const people = guestsOf(invitees);
  if (people.length) await sendSeriesInvites(series, people);
  await fillSeries(series._id as mongoose.Types.ObjectId, now);
  const sessions = await Session.find({ seriesId: series._id }).sort({ seriesIndex: 1 });
  return { series, sessions };
}

/** The open dates from `fromIndex` on, oldest first. */
async function openFrom(seriesId: unknown, fromIndex: number): Promise<ISession[]> {
  return Session.find({ seriesId, seriesIndex: { $gte: fromIndex }, status: { $in: OPEN } }).sort({ seriesIndex: 1 });
}

function mergeInvitees(next: Invitee[], was: ISessionSeries['invitees']): ISessionSeries['invitees'] {
  return next.map((i) => {
    const old = was.find((w) => w.email.toLowerCase() === i.email);
    return { ...i, ...(old?.invitedAt ? { invitedAt: old.invitedAt } : {}) };
  });
}

/**
 * Lays the series' rule over its open dates (the k-th open date becomes the
 * k-th date of the rule): new day and time, name, note and invite list;
 * dates the rule no longer has are cancelled (the series emails cover them).
 * With `laySetup` (the change named "Streams to") each date also takes the
 * series' setup; otherwise a date keeps the one it has.
 * Indices go through negative values first so the unique index never sees
 * two dates with the same number.
 */
async function reshape(series: ISessionSeries, dates: ISession[], now: number, laySetup = false): Promise<void> {
  const shape = shapeOf(series);
  for (let k = 0; k < dates.length; k++) await Session.updateOne({ _id: dates[k]._id }, { $set: { seriesIndex: -(k + 1), seriesId: series._id } });
  let last = -1;
  for (let k = 0; k < dates.length; k++) {
    const s = dates[k];
    const day = occurrenceDate(shape.rule, k);
    if (!day || slotOn(shape, day).end <= now) {
      await Session.updateOne({ _id: s._id }, { $set: { status: 'cancelled', seriesIndex: 100_000 + k } });
      continue;
    }
    const invitees = series.invitees.map((i) => ({ email: i.email, role: i.role, ...(i.invitedAt ? { invitedAt: i.invitedAt } : {}) }));
    const moved = s.seriesDate !== day || s.startTime !== series.startTime || s.timezone !== series.timezone;
    const setup = !laySetup ? {} : series.setupId ? { set: { 'live.setupId': series.setupId } } : { unset: { 'live.setupId': '' } };
    await Session.updateOne({ _id: s._id }, {
      $set: { seriesIndex: k, seriesDate: day, date: new Date(day), name: series.name, description: series.description ?? '', startTime: series.startTime, endTime: series.endTime, timezone: series.timezone, invitees, seriesDetached: false, ...(moved ? { remindersSent: {} } : {}), ...('set' in setup ? setup.set : {}) },
      ...('unset' in setup ? { $unset: setup.unset } : {}),
    });
    last = k;
  }
  await SessionSeries.updateOne({ _id: series._id }, { $set: { lastIndex: last } });
  series.lastIndex = last;
}

interface FollowingChange { fields: SeriesFields; rule?: RepeatRule; invitees?: Invitee[] }

function readChange(series: ISessionSeries, from: ISession, body: Record<string, unknown>): FollowingChange {
  const fields = readFields(body, { name: series.name, description: series.description, startTime: series.startTime, endTime: series.endTime, timezone: series.timezone });
  // A new first day moves the following dates (to Wednesdays from now on); never into the past.
  const startDate = isYmd(body.date) ? body.date : from.seriesDate;
  if (startDate !== from.seriesDate && slotOn(fields, startDate as string).end <= Date.now()) throw new SeriesInputError('That time has already passed. Pick a later day.');
  const moved = startDate !== from.seriesDate ? { ...ruleFrom(shapeOf(series).rule, from.seriesIndex ?? 0), startDate: startDate as string } : undefined;
  const rule = body.repeat !== undefined ? readRule(body.repeat, startDate) : moved;
  const invitees = body.invitees !== undefined ? readInvitees(body.invitees) : undefined;
  return { fields, rule, invitees };
}

/** Who to tell what after the invite list changed: the new list's invites, a series CANCEL for anyone dropped. */
async function tellAfterChange(series: ISessionSeries, before: Person[], variant: 'invite' | 'update'): Promise<void> {
  const now = guestsOf(series.invitees.map((i) => ({ email: i.email, role: i.role })));
  const kept = new Set(now.map((p) => p.email));
  const dropped = before.filter((p) => !kept.has(p.email.toLowerCase()));
  await bumpSeriesSequence(series);
  if (dropped.length) await sendSeriesCancel(series, dropped);
  if (now.length) await sendSeriesInvites(series, now, variant);
}

/** PUT /api/series/:id/following {fromSessionId, ...}: "this and following". Returns the series the dates now belong to. */
export async function editFollowing(series: ISessionSeries, from: ISession, body: Record<string, unknown>, now = Date.now()): Promise<ISessionSeries> {
  if (from.seriesIndex === undefined || !from.seriesDate) throw new SeriesInputError('That date is not part of this series.');
  const change = readChange(series, from, body);
  const setup = await seriesSetup(String(series.userId), body.setupId, series.kind);
  const dates = await openFrom(series._id, from.seriesIndex);
  const before = seriesEmailed(series);
  if (from.seriesDate === series.rule.startDate) {
    Object.assign(series, change.fields);
    if (change.rule) series.rule = change.rule;
    if (change.invitees) series.invitees = mergeInvitees(change.invitees, series.invitees);
    if (setup.change) series.set('setupId', setup.id ?? undefined);
    await series.save();
    await reshape(series, dates, now, setup.change);
    await tellAfterChange(series, before, 'update');
    await syncInvitedAt(series);
    await fillSeries(series._id as mongoose.Types.ObjectId, now);
    return series;
  }
  const nextSetup = setup.change ? setup.id : series.setupId;
  const next = await SessionSeries.create({
    userId: series.userId, projectId: series.projectId, kind: series.kind, ...(series.meetingNotes ? { meetingNotes: series.meetingNotes } : {}), ...change.fields,
    ...(nextSetup ? { setupId: nextSetup } : {}),
    rule: change.rule ?? ruleFrom(shapeOf(series).rule, from.seriesIndex, series.rule.freq, from.seriesDate),
    invitees: mergeInvitees(change.invitees ?? series.invitees.map((i) => ({ email: i.email, role: i.role })), series.invitees).map((i) => ({ email: i.email, role: i.role })),
    splitFrom: series._id,
  });
  series.rule = ruleBefore(shapeOf(series).rule, from.seriesIndex);
  await series.save();
  await reshape(next, dates, now, setup.change);
  // The old event ends the day before; everyone still invited gets the new series as a new event.
  await bumpSeriesSequence(series);
  if (before.length) await sendSeriesInvites(series, before, 'update');
  const people = guestsOf(next.invitees.map((i) => ({ email: i.email, role: i.role })));
  if (people.length) await sendSeriesInvites(next, people, 'invite');
  await syncInvitedAt(next);
  await fillSeries(next._id as mongoose.Types.ObjectId, now);
  return next;
}

/** The dates already made carry the series' invite times, so their reminders go. */
async function syncInvitedAt(series: ISessionSeries): Promise<void> {
  const invitees = series.invitees.map((i) => ({ email: i.email, role: i.role, ...(i.invitedAt ? { invitedAt: i.invitedAt } : {}) }));
  await Session.updateMany({ seriesId: series._id, status: { $in: OPEN } }, { $set: { invitees } });
}

/** POST /api/series/:id/cancel: every date to come is cancelled; one CANCEL of the event for everyone invited. */
export async function cancelSeries(series: ISessionSeries, now = Date.now()): Promise<number> {
  const open = await Session.find({ seriesId: series._id, status: 'scheduled' }).select('date startTime endTime timezone');
  const ahead = open.filter((s) => (bookingSlot(s.date, s.startTime, s.endTime, s.timezone)?.start ?? 0) > now).map((s) => s._id);
  await Session.updateMany({ _id: { $in: ahead } }, { $set: { status: 'cancelled' } });
  for (const id of ahead) void cancelListingsOf(id).catch((e: Error) => logger.warn('Stream listings not removed', { error: e.message }));
  series.status = 'cancelled';
  await series.save();
  const people = seriesEmailed(series);
  if (people.length) {
    await bumpSeriesSequence(series);
    await sendSeriesCancel(series, people).catch((e: Error) => logger.warn('Series cancel emails failed', { seriesId: String(series._id), error: e.message }));
  }
  return ahead.length;
}
