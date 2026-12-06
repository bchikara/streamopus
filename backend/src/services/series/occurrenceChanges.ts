import mongoose from 'mongoose';
import type { ISession } from '../../models/Session';
import { SessionSeries, type ISessionSeries } from '../../models/SessionSeries';
import type { BookingEmailPlan } from '../bookingChanges';
import { fillSeries } from './occurrences';
import { bumpSeriesSequence, sendOccurrenceChange, seriesEmailed } from './seriesInvites';

/**
 * "This one" changes to a date of a repeating booking, as calendars expect
 * them: people who hold the series event get an override of that date (new
 * time or name), a CANCEL of that date (it was cancelled, or they were taken
 * off it), never a second event. People invited to only this date keep the
 * ordinary booking emails (services/bookingChanges.ts). A cancelled date is
 * kept as an EXDATE on the series and the rolling window makes the next one.
 */

const lower = (e: string) => e.toLowerCase();

/** Splits a booking's email plan into the series event's people and everyone else. */
export async function splitBySeries(session: ISession, plan: BookingEmailPlan): Promise<{ series: ISessionSeries | null; plan: BookingEmailPlan; seriesPlan: BookingEmailPlan | null }> {
  if (!session.seriesId) return { series: null, plan, seriesPlan: null };
  const series = await SessionSeries.findById(session.seriesId);
  if (!series) return { series: null, plan, seriesPlan: null };
  const held = new Set(seriesEmailed(series).map((p) => lower(p.email)));
  const pick = (list: BookingEmailPlan['update'], inSeries: boolean) => list.filter((p) => held.has(lower(p.email)) === inSeries);
  const split = (inSeries: boolean): BookingEmailPlan => ({ cancelAll: pick(plan.cancelAll, inSeries), removed: pick(plan.removed, inSeries), update: pick(plan.update, inSeries) });
  return { series, plan: split(false), seriesPlan: split(true) };
}

async function markCancelled(series: ISessionSeries, session: ISession): Promise<void> {
  if (!session.seriesDate) return;
  await SessionSeries.updateOne({ _id: series._id }, { $addToSet: { exdates: session.seriesDate } });
  if (!series.exdates.includes(session.seriesDate)) series.exdates.push(session.seriesDate);
  await fillSeries(series._id as mongoose.Types.ObjectId);
}

export async function afterOccurrenceChange(series: ISessionSeries, session: ISession, plan: BookingEmailPlan): Promise<void> {
  if (session.status === 'cancelled') await markCancelled(series, session);
  if (plan.cancelAll.length) {
    await bumpSeriesSequence(series);
    await sendOccurrenceChange(series, session, plan.cancelAll, 'CANCEL');
  }
  if (plan.removed.length) {
    await bumpSeriesSequence(series);
    await sendOccurrenceChange(series, session, plan.removed, 'CANCEL', true);
  }
  if (plan.update.length) {
    await bumpSeriesSequence(series);
    await sendOccurrenceChange(series, session, plan.update, 'REQUEST');
  }
}

/** A date deleted outright: the series people get that date's CANCEL. */
export async function afterOccurrenceDeleted(session: ISession): Promise<void> {
  const series = session.seriesId ? await SessionSeries.findById(session.seriesId) : null;
  if (!series) return;
  const held = new Set(seriesEmailed(series).map((p) => lower(p.email)));
  const people = session.invitees
    .filter((i) => i.invitedAt && held.has(lower(i.email)) && (i.role === 'guest' || i.role === 'producer'))
    .map((i) => ({ email: i.email, role: i.role as 'guest' | 'producer' }));
  await markCancelled(series, session);
  if (!people.length) return;
  await bumpSeriesSequence(series);
  await sendOccurrenceChange(series, session, people, 'CANCEL');
}
