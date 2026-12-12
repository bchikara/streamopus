import { ISession } from '../models/Session';
import { IWebinar } from '../models/Webinar';
import Registrant, { IRegistrant } from '../models/Registrant';
import Certificate, { ICertificate } from '../models/Certificate';
import { StreamRun } from '../models/Usage';
import { env } from '../config/env';
import { sendEmail } from './emailService';
import { certificateMail } from './certificateEmail';
import { certificatePdf } from './certificatePdf';
import { getSmallObject } from './r2Service';
import { KEY_PREFIX, MAX_IMAGE_BYTES } from './setupAssets';
import { brandOf, hostNameOf, slotOf, unsubscribeLinkOf, webinarHome } from './webinarService';
import { whiteLabelOfHome } from './whiteLabel/whiteLabel';
import { publicBaseOf } from './customDomains/resolve';
import { bookedShowOver } from './sessionIdle';
import { endedAtOf, type Opened } from './webinarWatch';
import { pdfImageOf, type PdfImage } from '../utils/pdf/pdfImage';
import {
  attendanceOf, certificatesDue, creditBeat, defaultMinMinutes, durationText, isOwnImage, liveCapSec, newCertificateCode,
  type Attendance, type CertificateDesign, type Fill,
} from '../utils/certificateRules';
import { replayAccess } from '../utils/webinarRules';
import { logger } from '../utils/logger';

/**
 * Attendance certificates (tracker web-certificates): watch heartbeats from
 * the personal watch page, who attended, issuing a certificate with a unique
 * code, drawing its PDF and emailing it. Host actions and the public
 * verification are in controllers/certificateController.ts. Rules are pure in
 * utils/certificateRules.ts.
 */

const frontend = (): string => env.FRONTEND_URL.split(',')[0].trim().replace(/\/$/, '');
export const verifyLinkOf = (code: string, base = frontend()): string => `${base}/certificate/${code}`;

export type BeatKind = 'live' | 'replay';

/** Minutes a registrant must watch: the host's number, else 30% of the booked length. */
export function minMinutesOf(w: IWebinar, session: ISession): number {
  const slot = slotOf(session);
  return w.certificate?.minMinutes ?? defaultMinMinutes(slot.end - slot.start);
}

export function attendanceFor(w: IWebinar, session: ISession, r: Pick<IRegistrant, 'watch'>): Attendance {
  return attendanceOf({
    liveSec: r.watch?.liveSec ?? 0, replaySec: r.watch?.replaySec ?? 0,
    minMinutes: minMinutesOf(w, session), replayCounts: Boolean(w.certificate?.replayCounts),
  });
}

/** Can this kind of watching be credited right now? Live only while streaming; replay only while it is open. */
async function beatAllowed(o: Opened, kind: BeatKind, now: number): Promise<{ ok: boolean; liveStartedAt: number | null }> {
  const run = await StreamRun.findOne({ sessionId: String(o.session._id), endedAt: { $exists: false } }).select('startedAt').lean<{ startedAt: Date }>();
  if (kind === 'live') return { ok: Boolean(run), liveStartedAt: run ? new Date(run.startedAt).getTime() : null };
  const over = await bookedShowOver(o.session, slotOf(o.session), now);
  const open = replayAccess({ endedAt: endedAtOf(o.session), expiresDays: o.w.replay.expiresDays, now }).open;
  return { ok: !run && over && o.w.replay.enabled && open, liveStartedAt: null };
}

export interface BeatResult { counted: boolean; liveMinutes: number; replayMinutes: number; attended: boolean }

/**
 * One heartbeat from the watch page. Credit is decided here, never by the
 * client (utils/certificateRules.ts creditBeat), and written with a
 * compare-and-set on the last beat time so two tabs cannot both be credited.
 */
export async function recordBeat(o: Opened, kind: BeatKind, now = Date.now()): Promise<BeatResult> {
  const { w, session, r } = o;
  const allowed = await beatAllowed(o, kind, now);
  const watch = { liveSec: r.watch?.liveSec ?? 0, replaySec: r.watch?.replaySec ?? 0, beatAt: r.watch?.beatAt ?? null };
  let counted = false;
  if (allowed.ok) {
    const slot = slotOf(session);
    const cap = liveCapSec({ slotStart: slot.start, slotEnd: slot.end, liveStartedAt: allowed.liveStartedAt, now });
    const total = kind === 'live' ? watch.liveSec : watch.replaySec;
    const c = creditBeat({ lastAt: watch.beatAt ? watch.beatAt.getTime() : null, now, totalSec: total, capSec: cap });
    if (c.advance) {
      const field = kind === 'live' ? 'watch.liveSec' : 'watch.replaySec';
      const at = new Date(now);
      const span = kind === 'live' ? { first: 'watch.liveFirstAt', last: 'watch.liveLastAt' } : { first: 'watch.replayFirstAt', last: 'watch.replayLastAt' };
      // First and last beat: the join and leave times in the host's attendee analytics.
      const res = await Registrant.updateOne({ _id: r._id, 'watch.beatAt': watch.beatAt }, { $set: { 'watch.beatAt': at }, $inc: { [field]: c.credit }, $min: { [span.first]: at }, $max: { [span.last]: at } });
      counted = res.modifiedCount === 1 && c.credit > 0;
      // The first replay minute credited: the host's CRM hears "watched the replay" (services/crm/sync.ts; never throws).
      if (counted && kind === 'replay' && watch.replaySec === 0) void import('./crm/sync').then((m) => m.queueContact(r._id, 'replay', now));
      if (counted) watch[kind === 'live' ? 'liveSec' : 'replaySec'] += c.credit;
    }
  }
  const a = attendanceFor(w, session, { watch });
  if (counted && kind === 'replay' && a.attended && w.certificate?.enabled) {
    void issueOne(w, session, r._id, now).catch((e: Error) => logger.warn('Certificate after replay failed', { webinarId: String(w._id), error: e.message }));
  }
  return { counted, liveMinutes: a.liveMinutes, replayMinutes: a.replayMinutes, attended: a.attended };
}

/* Drawing. */

async function ownImage(src: string): Promise<PdfImage | null> {
  if (!isOwnImage(src)) return null;
  const buf = await getSmallObject(`${KEY_PREFIX}${src.split('/').pop()}`, MAX_IMAGE_BYTES);
  return buf ? pdfImageOf(buf) : null;
}

export function dateText(ms: number, tz: string): string {
  let zone = 'UTC';
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); zone = tz; } catch { /* stays UTC */ }
  return new Intl.DateTimeFormat('en-US', { timeZone: zone, year: 'numeric', month: 'long', day: 'numeric' }).format(new Date(ms));
}

export type CertFacts = Pick<ICertificate, 'code' | 'name' | 'event' | 'issuer' | 'eventAt' | 'minutes'>;

export const fillOf = (c: CertFacts, tz: string): Fill =>
  ({ name: c.name, event: c.event, date: dateText(c.eventAt, tz), duration: durationText(c.minutes) });

/** The PDF for a certificate (or a sample when previewing), with the brand's accent and logo and the signature. */
export async function renderPdf(c: CertFacts, w: IWebinar, session: ISession, design: CertificateDesign = w.certificate): Promise<Buffer> {
  const brand = await brandOf(w, session);
  const [logo, signature] = await Promise.all([ownImage(brand.logo), ownImage(design.signImage)]);
  return certificatePdf({
    design, fill: fillOf(c, session.timezone || 'UTC'), code: c.code, verifyUrl: verifyLinkOf(c.code),
    issuer: c.issuer, accent: brand.accent, logo, signature,
  });
}

export const pdfFileName = (c: Pick<ICertificate, 'name' | 'code'>): string =>
  `Certificate ${c.name.replace(/[^\w -]+/g, '').trim().slice(0, 40) || 'attendee'} ${c.code}.pdf`;

/* Issuing. */

/** Emails one certificate with its PDF. Unsubscribed registrants are skipped (their certificate stays on their watch page). */
export async function emailCertificate(c: ICertificate, w: IWebinar, session: ISession, r: IRegistrant): Promise<boolean> {
  if (r.unsubscribedAt || c.revokedAt) return false;
  const brand = await brandOf(w, session);
  const home = await webinarHome(session);
  const [wl, base] = await Promise.all([whiteLabelOfHome(home), publicBaseOf(home)]);
  const mail = certificateMail({ host: c.issuer, title: c.event, name: c.name, code: c.code, verifyLink: verifyLinkOf(c.code, base), unsubscribeLink: unsubscribeLinkOf(r, base), accent: brand.accent, brandName: wl?.name });
  const pdf = await renderPdf(c, w, session);
  await sendEmail({ kind: 'webinar_certificate', to: r.email, ...mail, unsubscribe: { t: 'registrant', registrantId: String(r._id) }, attachments: [{ filename: pdfFileName(c), contentType: 'application/pdf', content: pdf }], ...(wl ? { fromName: wl.senderName } : {}) });
  await Certificate.updateOne({ _id: c._id }, { $set: { emailedAt: new Date() } });
  return true;
}

async function createCertificate(w: IWebinar, session: ISession, r: IRegistrant, a: Attendance, now: number): Promise<ICertificate | null> {
  const base = {
    webinarId: w._id, sessionId: session._id, userId: w.userId, registrantId: r._id, name: r.name, event: session.name,
    issuer: await hostNameOf(w.userId), eventAt: slotOf(session).start, minutes: a.minutes, via: a.via ?? 'live', issuedAt: new Date(now),
  };
  for (let tries = 0; tries < 3; tries++) {
    try { return await Certificate.create({ ...base, code: newCertificateCode() }); } catch (e) {
      if ((e as { code?: number }).code !== 11000) throw e;
      // Same registrant issued already (another server, or a replay beat), else a code collision: try a new code.
      if (await Certificate.exists({ webinarId: w._id, registrantId: r._id })) return null;
    }
  }
  return null;
}

/** Issues (and, with auto-send, emails) one registrant's certificate if they attended and have none. */
export async function issueOne(w: IWebinar, session: ISession, registrantId: unknown, now = Date.now()): Promise<ICertificate | null> {
  if (!w.certificate?.enabled) return null;
  const r = await Registrant.findOne({ _id: registrantId, webinarId: w._id });
  if (!r || (await Certificate.exists({ webinarId: w._id, registrantId: r._id }))) return null;
  const a = attendanceFor(w, session, r);
  if (!a.attended) return null;
  const c = await createCertificate(w, session, r, a, now);
  if (c && w.certificate.autoSend) await emailCertificate(c, w, session, r).catch((e: Error) => logger.warn('Certificate email failed', { webinarId: String(w._id), error: e.message }));
  return c;
}

/**
 * After the show (not streaming, ended or 15 min past the booked end), issues
 * a certificate to everyone who attended and has none. Runs on the reminder
 * tick; `force` (the host's Issue now) skips the timing. Returns how many.
 */
export async function issueDueCertificates(w: IWebinar, session: ISession, now = Date.now(), force = false): Promise<number> {
  if (!w.certificate?.enabled || session.status === 'cancelled') return 0;
  if (!force) {
    const live = Boolean(await StreamRun.exists({ sessionId: String(session._id), endedAt: { $exists: false } }));
    // An 'ended' left by a test visit before the start is not the show being over (utils/idleClose.ts).
    const status = session.status === 'ended' && !(await bookedShowOver(session, slotOf(session), now)) ? 'scheduled' : session.status;
    if (!certificatesDue({ status, live, slotEnd: slotOf(session).end, now })) return 0;
  }
  const have = new Set((await Certificate.find({ webinarId: w._id }).select('registrantId').lean<Array<{ registrantId?: unknown }>>()).map((c) => String(c.registrantId)));
  const watched = await Registrant.find({ webinarId: w._id, source: { $exists: false }, $or: [{ 'watch.liveSec': { $gt: 0 } }, { 'watch.replaySec': { $gt: 0 } }] }).select('_id watch');
  let issued = 0;
  for (const r of watched) {
    if (have.has(String(r._id)) || !attendanceFor(w, session, r).attended) continue;
    if (await issueOne(w, session, r._id, now)) issued++;
  }
  if (issued) logger.info('Certificates issued', { webinarId: String(w._id), issued });
  return issued;
}
