import { randomBytes } from 'crypto';
import Session, { ISession } from '../../models/Session';
import User from '../../models/User';
import { SessionSeries, type ISessionSeries } from '../../models/SessionSeries';
import { senderAddress, sendEmail } from '../emailService';
import { appUrl } from '../email/links';
import { bookingSlot, cancelEmail, inviteEmail, type InviteRole } from '../inviteEmail';
import { seriesLabel } from '../../utils/recurrence';
import { logger } from '../../utils/logger';
import { occurrenceIcs, seriesCancelIcs, seriesIcs, slotOn, type SeriesIcsPerson, type SeriesOverride, type SeriesShape } from './seriesIcs';

/**
 * Emails for a repeating booking. One invite per person for the whole series
 * (one calendar event with an RRULE), then: a changed date is an override of
 * that event, a cancelled date or a person taken off one date a CANCEL of
 * that date, a cancelled series a CANCEL of the whole event. Reminders stay
 * per date (services/inviteReminders.ts, each date's own join link). Links
 * are the server's own; only the escaped names, note and addresses come from
 * people.
 */

export type Person = { email: string; role: InviteRole };

export const shapeOf = (s: ISessionSeries): SeriesShape => ({
  id: String(s._id), name: s.name, description: s.description || undefined, timezone: s.timezone,
  startTime: s.startTime, endTime: s.endTime, rule: { freq: s.rule.freq, startDate: s.rule.startDate, ...(s.rule.until ? { until: s.rule.until } : {}), ...(s.rule.count ? { count: s.rule.count } : {}) },
  exdates: s.exdates ?? [],
});

const hostName = async (userId: unknown): Promise<string> =>
  (await User.findById(userId).select('name').lean<{ name?: string }>())?.name || 'Your host';

/** The series link that opens whichever date is current (services/series/seriesLink.ts). */
export async function seriesLinkFor(series: ISessionSeries, role: InviteRole): Promise<string> {
  if (role === 'producer' && !series.producerToken) {
    const token = randomBytes(12).toString('base64url');
    await SessionSeries.updateOne({ _id: series._id, producerToken: { $exists: false } }, { $set: { producerToken: token } });
    series.producerToken = (await SessionSeries.findById(series._id).select('producerToken').lean<{ producerToken?: string }>())?.producerToken ?? token;
  }
  return appUrl(`/join/${role === 'producer' ? series.producerToken : series.shareToken}`);
}

function clockText(series: ISessionSeries, at: number): string {
  const f = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-US', { timeZone: series.timezone, ...o }).format(new Date(at));
  return `${f({ hour: 'numeric', minute: '2-digit' })} ${f({ timeZoneName: 'short' }).split(' ').pop()}`;
}

/** "Weekly on Tuesday, 10 times, at 10:00 AM EST. First: Tuesday, December 8." */
export function seriesWhen(series: ISessionSeries): string {
  const shape = shapeOf(series);
  const first = slotOn(shape, shape.rule.startDate).start;
  const day = new Intl.DateTimeFormat('en-US', { timeZone: series.timezone, weekday: 'long', month: 'long', day: 'numeric' }).format(new Date(first));
  return `${seriesLabel(shape.rule)}, at ${clockText(series, first)}. First: ${day}.`;
}

/** Dates changed on their own, as overrides of the series event. */
export async function overridesOf(series: ISessionSeries): Promise<SeriesOverride[]> {
  const rows = await Session.find({ seriesId: series._id, seriesDetached: true, status: { $ne: 'cancelled' } }).select('name date startTime endTime timezone seriesDate').lean<Array<Pick<ISession, 'name' | 'date' | 'startTime' | 'endTime' | 'timezone' | 'seriesDate'>>>();
  return rows.flatMap((r) => {
    const slot = bookingSlot(r.date, r.startTime, r.endTime, r.timezone || series.timezone);
    return slot && r.seriesDate ? [{ day: r.seriesDate, start: slot.start, end: slot.end, title: r.name }] : [];
  });
}

export async function bumpSeriesSequence(series: ISessionSeries): Promise<number> {
  const r = await SessionSeries.findOneAndUpdate({ _id: series._id }, { $inc: { inviteSequence: 1 } }, { new: true, projection: { inviteSequence: 1 } }).lean<{ inviteSequence?: number }>();
  series.inviteSequence = r?.inviteSequence ?? (series.inviteSequence ?? 0) + 1;
  return series.inviteSequence;
}

async function personIcs(series: ISessionSeries, p: Person, host: string, link: string): Promise<SeriesIcsPerson> {
  return { sequence: series.inviteSequence ?? 0, link, organizer: { name: host, email: senderAddress() }, attendee: { email: p.email, role: p.role } };
}

type Mail = Parameters<typeof sendEmail>[0];

async function each(series: ISessionSeries, people: Person[], build: (p: Person, host: string, link: string) => Promise<Mail>): Promise<{ sent: string[]; failed: string[] }> {
  const host = await hostName(series.userId);
  const sent: string[] = []; const failed: string[] = [];
  for (const p of people) {
    try {
      await sendEmail(await build(p, host, await seriesLinkFor(series, p.role)));
      sent.push(p.email);
    } catch (e) {
      failed.push(p.email);
      logger.warn('Series email failed', { seriesId: String(series._id), error: e instanceof Error ? e.message : String(e) });
    }
  }
  return { sent, failed };
}

/** The series invite (or its update after a "this and following" change): one calendar event with the RRULE. */
export async function sendSeriesInvites(series: ISessionSeries, people: Person[], variant: 'invite' | 'update' = 'invite') {
  const overrides = await overridesOf(series);
  const shape = shapeOf(series);
  const r = await each(series, people, async (p, host, link) => ({
    kind: variant === 'invite' ? 'session_invite' : 'session_update', to: p.email,
    ...inviteEmail({ host, title: series.name, role: p.role, link, when: seriesWhen(series), note: series.description || undefined, variant }),
    icalEvent: { filename: 'invite.ics', method: 'REQUEST', content: seriesIcs(shape, await personIcs(series, p, host, link), overrides) },
  }));
  if (r.sent.length) {
    const now = new Date();
    const sent = new Set(r.sent.map((e) => e.toLowerCase()));
    await SessionSeries.updateOne({ _id: series._id }, { $set: { 'invitees.$[i].invitedAt': now } }, { arrayFilters: [{ 'i.email': { $in: [...sent] } }] });
    for (const i of series.invitees) if (sent.has(i.email.toLowerCase())) i.invitedAt = now;
  }
  return r;
}

function whenOne(series: ISessionSeries, start: number): string {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: series.timezone, weekday: 'long', month: 'long', day: 'numeric' }).format(new Date(start));
  return `${f} at ${clockText(series, start)}`;
}

/** One date moved or renamed (REQUEST of its override) or cancelled / a person taken off it (CANCEL of that date). */
export async function sendOccurrenceChange(series: ISessionSeries, session: ISession, people: Person[], method: 'REQUEST' | 'CANCEL', removed = false) {
  if (!people.length || !session.seriesDate) return { sent: [] as string[], failed: [] as string[] };
  const shape = shapeOf(series);
  const slot = bookingSlot(session.date, session.startTime, session.endTime, session.timezone || series.timezone) ?? slotOn(shape, session.seriesDate);
  const o: SeriesOverride = { day: session.seriesDate, start: slot.start, end: slot.end, title: session.name };
  return each(series, people, async (p, host, link) => {
    const ics = occurrenceIcs(shape, o, await personIcs(series, p, host, link), method);
    const mail = method === 'CANCEL'
      ? cancelEmail({ host, title: session.name, when: whenOne(series, slotOn(shape, session.seriesDate as string).start), removed })
      : inviteEmail({ host, title: session.name, role: p.role, link, when: whenOne(series, slot.start), note: session.description || undefined, variant: 'update' });
    return { kind: method === 'CANCEL' ? 'session_cancelled' : 'session_update', to: p.email, ...mail, icalEvent: { filename: method === 'CANCEL' ? 'cancel.ics' : 'invite.ics', method, content: ics } };
  });
}

/** The whole series called off: one CANCEL of the event for everyone invited. */
export async function sendSeriesCancel(series: ISessionSeries, people: Person[]) {
  const shape = shapeOf(series);
  return each(series, people, async (p, host, link) => ({
    kind: 'session_cancelled', to: p.email,
    ...cancelEmail({ host, title: series.name, when: seriesWhen(series), removed: false }),
    icalEvent: { filename: 'cancel.ics', method: 'CANCEL', content: seriesCancelIcs(shape, await personIcs(series, p, host, link)) },
  }));
}

/** Guests and producers on the series who were emailed its invite. */
export const seriesEmailed = (series: Pick<ISessionSeries, 'invitees'>): Person[] =>
  series.invitees.filter((i) => i.invitedAt && (i.role === 'guest' || i.role === 'producer')).map((i) => ({ email: i.email, role: i.role as InviteRole }));
