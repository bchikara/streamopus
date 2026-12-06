import { randomBytes } from 'crypto';
import mongoose from 'mongoose';
import Session, { ISession } from '../../models/Session';
import { SessionSeries } from '../../models/SessionSeries';
import { bookingSlot } from '../inviteEmail';

/**
 * The series link in everyone's calendar (one event, one link, as Zoom's
 * recurring meeting): /join/<series token> opens the date that is on now, or
 * else the next one. After a "this and following" change the old series'
 * link follows to the series that took over its dates. A cancelled series'
 * link opens nothing. Only resolves to a date's own guest or producer link,
 * so entering goes through the usual join rules.
 */

type Occ = Pick<ISession, '_id' | 'status' | 'date' | 'startTime' | 'endTime' | 'timezone' | 'shareToken' | 'producerToken'>;

async function datesOf(seriesId: mongoose.Types.ObjectId): Promise<Occ[]> {
  return Session.find({ seriesId, status: { $ne: 'cancelled' } }).sort({ seriesIndex: 1 }).select('status date startTime endTime timezone shareToken producerToken').lean<Occ[]>();
}

/** The date on now, else the next to come, else null. */
export function pickCurrent(rows: Occ[], now = Date.now()): Occ | null {
  const live = rows.find((r) => r.status === 'active' || r.status === 'waiting');
  if (live) return live;
  const ahead = rows
    .map((r) => ({ r, slot: bookingSlot(r.date, r.startTime, r.endTime, r.timezone) }))
    .filter((x) => x.r.status === 'scheduled' && x.slot && x.slot.end > now)
    .sort((a, b) => (a.slot?.start ?? 0) - (b.slot?.start ?? 0));
  return ahead[0]?.r ?? null;
}

async function currentOf(seriesId: mongoose.Types.ObjectId, depth = 0): Promise<Occ | null> {
  const hit = pickCurrent(await datesOf(seriesId));
  if (hit || depth > 5) return hit;
  const next = await SessionSeries.findOne({ splitFrom: seriesId, status: 'active' }).select('_id').lean<{ _id: mongoose.Types.ObjectId }>();
  return next ? currentOf(next._id, depth + 1) : null;
}

/** A date's own token for a series link, or null when the token is not a series link (or nothing is on). */
export async function occurrenceTokenFor(token: unknown): Promise<string | null> {
  if (typeof token !== 'string' || token.length < 10 || token.length > 40) return null;
  const series = await SessionSeries.findOne({ $or: [{ shareToken: token }, { producerToken: token }], status: 'active' }).select('_id producerToken').lean<{ _id: mongoose.Types.ObjectId; producerToken?: string }>();
  if (!series) return null;
  const occ = await currentOf(series._id);
  if (!occ) return null;
  if (series.producerToken !== token) return occ.shareToken;
  if (occ.producerToken) return occ.producerToken;
  const made = randomBytes(9).toString('base64url');
  await Session.updateOne({ _id: occ._id, producerToken: { $exists: false } }, { $set: { producerToken: made } });
  return (await Session.findById(occ._id).select('producerToken').lean<{ producerToken?: string }>())?.producerToken ?? null;
}

/** The token a join link names: a series link becomes its current date's link; anything else is itself. */
export async function resolveJoinToken(token: string): Promise<string> {
  return (await occurrenceTokenFor(token)) ?? token;
}

/** The series and every series split from it or that it was split from (each one's link leads to the same dates). */
export async function seriesFamily(seriesId: mongoose.Types.ObjectId | string): Promise<mongoose.Types.ObjectId[]> {
  const seen = new Map<string, mongoose.Types.ObjectId>();
  let back: mongoose.Types.ObjectId | undefined = new mongoose.Types.ObjectId(String(seriesId));
  for (let i = 0; back && i < 50 && !seen.has(String(back)); i++) {
    seen.set(String(back), back);
    back = (await SessionSeries.findById(back).select('splitFrom').lean<{ splitFrom?: mongoose.Types.ObjectId }>())?.splitFrom;
  }
  let frontier = [...seen.values()];
  for (let i = 0; frontier.length && i < 50; i++) {
    const next = await SessionSeries.find({ splitFrom: { $in: frontier } }).select('_id').lean<Array<{ _id: mongoose.Types.ObjectId }>>();
    frontier = next.map((n) => n._id).filter((id) => !seen.has(String(id)));
    for (const id of frontier) seen.set(String(id), id);
  }
  return [...seen.values()];
}

/**
 * New series links (security review 2026-12-06): a series link opens every
 * date, so resetting one date's link to keep someone out must also retire
 * the series link of that kind, or the old one would still open that date
 * and every later one. Covers the whole split family. A producer series link
 * is dropped and made fresh on next ask.
 */
export async function rotateSeriesLinks(seriesId: mongoose.Types.ObjectId | string, which: 'guest' | 'producer'): Promise<void> {
  for (const id of await seriesFamily(seriesId)) {
    if (which === 'guest') await SessionSeries.updateOne({ _id: id }, { $set: { shareToken: randomBytes(12).toString('base64url') } });
    else await SessionSeries.updateOne({ _id: id }, { $unset: { producerToken: 1 } });
  }
}
