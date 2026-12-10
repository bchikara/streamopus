import mongoose from 'mongoose';
import Session, { ISession } from '../models/Session';
import Setup from '../models/Setup';
import Brand from '../models/Brand';
import User from '../models/User';
import Webinar, { IWebinar } from '../models/Webinar';
import Registrant, { IRegistrant } from '../models/Registrant';
import Certificate from '../models/Certificate';
import AudienceMessage from '../models/AudienceMessage';
import { CrmSync } from '../models/CrmSync';
import { FONTS } from '../utils/brandSchema';
import { isSlugShaped, pageOf } from '../utils/webinarPageRules';
import { env } from '../config/env';
import { watchSecret } from '../config/secrets';
import { bookingSlot } from './inviteEmail';
import { onAirIfEndedEarly } from './sessionIdle';
import { sendEmail } from './emailService';
import type { EmailKind } from './email/catalog';
import { webinarMail, type WebinarMailKind } from './webinarEmails';
import { webinarIcs } from './webinarIcs';
import { hashWatchToken, newNonce, watchToken } from '../utils/watchToken';
import { normalEmail, validateAnswers, registrationState, type RegistrationState, NAME_MAX } from '../utils/webinarRules';
import { logger } from '../utils/logger';
import { badgeFor } from './growth/profile';

/**
 * Webinar registration: the public page's data, registering (capacity counted
 * atomically), the personal links, and sending one registrant one email.
 * Reminders, "We're live" and the replay email are in webinarReminders.ts;
 * the watch page in webinarWatch.ts.
 */

export const CONSENT_TEXT = 'I agree to receive emails about this event (confirmation, reminders and the replay) and to the host seeing what I enter here.';

const frontend = (): string => env.FRONTEND_URL.split(',')[0].trim().replace(/\/$/, '');

/** The watch token for a registrant, rebuilt from their nonce (never stored). */
export const tokenOf = (r: Pick<IRegistrant, 'nonce'>): string => watchToken(watchSecret(), r.nonce);
export const watchLinkOf = (r: Pick<IRegistrant, 'nonce'>): string => `${frontend()}/watch/${tokenOf(r)}`;
export const unsubscribeLinkOf = (r: Pick<IRegistrant, 'nonce'>): string => `${watchLinkOf(r)}?unsubscribe=1`;
/** The page's custom address when it has one, else its random id (both open the same page). */
export const registerLinkOf = (w: Pick<IWebinar, 'publicId'> & { slug?: string | null }): string => `${frontend()}/register/${w.slug || w.publicId}`;

export function slotOf(s: Pick<ISession, 'date' | 'startTime' | 'endTime' | 'timezone'>): { start: number; end: number } {
  return bookingSlot(s.date, s.startTime, s.endTime, s.timezone || 'UTC') ?? { start: new Date(s.date).getTime(), end: new Date(s.date).getTime() + 3600000 };
}

const validZone = (tz: unknown): string | undefined => {
  if (typeof tz !== 'string' || tz.length > 64) return undefined;
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return tz; } catch { return undefined; }
};

export function whenText(start: number, tz: string): string {
  const zone = validZone(tz) ?? 'UTC';
  const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-US', { timeZone: zone, ...o }).format(new Date(start));
  return `${fmt({ weekday: 'long', month: 'long', day: 'numeric' })} at ${fmt({ hour: 'numeric', minute: '2-digit' })} ${fmt({ timeZoneName: 'short' }).split(' ').pop()}`;
}

/**
 * What the audience pages draw from the brand kit: logo, accent, the kit's
 * background and text colours (used by the "brand" page theme) and its two
 * Google Fonts. Contrast is checked where the page is drawn (frontend
 * lib/webinar/brandTheme.ts); colours here are only ever #rrggbb.
 */
export interface PageBrand { name: string; accent: string; logo: string; background: string; text: string; fonts: { heading: string; body: string } }

type BrandRow = { name: string; colors?: Record<string, string>; fonts?: { heading?: string; body?: string }; logo?: string };
const hex6 = (v: unknown, d: string): string => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : d);
const fontOf = (v: unknown): string => ((FONTS as readonly string[]).includes(String(v)) ? String(v) : 'Inter');

/** The webinar's brand kit, else the one on the session's live setup, else the host's newest one, else Cue's. */
export async function brandOf(w: IWebinar, session: ISession): Promise<PageBrand> {
  let id = w.brandId ?? null;
  if (!id && session.live?.setupId) id = (await Setup.findOne({ _id: session.live.setupId, userId: w.userId }).select('brandId').lean<{ brandId?: mongoose.Types.ObjectId }>())?.brandId ?? null;
  const brand = id
    ? await Brand.findOne({ _id: id, userId: w.userId }).lean<BrandRow>()
    : await Brand.findOne({ userId: w.userId }).sort({ updatedAt: -1 }).lean<BrandRow>();
  const logo = typeof brand?.logo === 'string' && /^(\/api\/setups\/assets\/[\w.-]+|https:\/\/\S+)$/.test(brand.logo) ? brand.logo : '';
  return {
    name: brand?.name ?? 'Cue', accent: hex6(brand?.colors?.accent, '#C7F000'), logo,
    background: hex6(brand?.colors?.background, '#FFFFFF'), text: hex6(brand?.colors?.text, '#000000'),
    fonts: brand ? { heading: fontOf(brand.fonts?.heading), body: fontOf(brand.fonts?.body) } : { heading: 'Inter', body: 'Inter' },
  };
}

/** A registration page by its random id first, then by its custom address, so a slug can never take over another page's link. */
export async function findWebinarByPublicId(idOrSlug: string): Promise<IWebinar | null> {
  const byId = await Webinar.findOne({ publicId: idOrSlug });
  if (byId) return byId;
  const slug = idOrSlug.toLowerCase();
  return isSlugShaped(slug) ? Webinar.findOne({ slug }) : null;
}

export const hostNameOf = async (userId: mongoose.Types.ObjectId): Promise<string> =>
  (await User.findById(userId).select('name').lean<{ name?: string }>())?.name || 'Your host';

/** Registration state from the schedule and whether the show really went on air, never from an idle-closed status alone. */
export async function stateOf(w: IWebinar, session: ISession, now = Date.now()): Promise<RegistrationState> {
  const slot = slotOf(session);
  const wentOnAir = await onAirIfEndedEarly(session, slot.start, now);
  return registrationState({ open: w.open, capacity: w.capacity, registered: w.registered, slotStart: slot.start, slotEnd: slot.end, status: session.status, now, wentOnAir });
}

/** The public page: no registrant data, nothing about other people. */
export async function publicPage(publicId: string) {
  const w = await findWebinarByPublicId(publicId);
  if (!w) return null;
  const session = await Session.findById(w.sessionId);
  if (!session) return null;
  const slot = slotOf(session);
  const base = await stateOf(w, session);
  const { ticketOffer } = await import('./payments/ticketSales');
  const ticket = await ticketOffer(w, session, base);
  // A paid replay keeps the page open after the show.
  const state = ticket?.onSale && ticket.mode === 'replay' ? 'open' : base;
  const left = w.capacity && ticket?.mode !== 'replay' ? Math.max(0, w.capacity - w.registered) : null;
  return {
    title: session.name, description: session.description ?? '', host: await hostNameOf(w.userId),
    start: slot.start, end: slot.end, timezone: session.timezone, state, spotsLeft: left,
    fields: w.fields, brand: await brandOf(w, session), consentText: CONSENT_TEXT, ticket,
    publicId: w.publicId, page: pageOf(w.page),
    // "Made with Cue" (services/growth/profile.ts): on Free always, on a paid plan unless the host turned it off.
    badge: await badgeFor(w.userId),
  };
}

export type RegisterResult =
  | { kind: 'new'; watchLink: string }
  /** A paid page: pay at this Stripe Checkout address; the watch link comes once paid (services/payments/ticketSales.ts). */
  | { kind: 'checkout'; url: string; key: string }
  | { kind: 'again' }
  | { kind: 'refused'; status: number; message: string; fieldId?: string };

/** Takes a seat if one is free (atomic against capacity); false when full or closed. */
async function takeSeat(w: IWebinar): Promise<boolean> {
  const capOk = { $or: [{ capacity: null }, { capacity: { $lte: 0 } }, { $expr: { $lt: ['$registered', '$capacity'] } }] };
  const r = await Webinar.updateOne({ _id: w._id, open: true, ...capOk }, { $inc: { registered: 1 } });
  return r.modifiedCount === 1;
}

const REFUSED: Record<Exclude<RegistrationState, 'open'>, string> = {
  closed: 'Registration is closed.', full: 'This event is full.', ended: 'This event has already happened.', cancelled: 'This event was cancelled.',
};

export async function register(publicIdOrSlug: string, body: Record<string, unknown>): Promise<RegisterResult> {
  const w = await findWebinarByPublicId(publicIdOrSlug);
  const publicId = w?.publicId ?? publicIdOrSlug;
  const session = w ? await Session.findById(w.sessionId) : null;
  if (!w || !session) return { kind: 'refused', status: 404, message: 'This registration page does not exist.' };
  const state = await stateOf(w, session);
  const paid = w.tickets?.enabled ? await import('./payments/ticketSales') : null;
  const mode = paid ? await paid.saleModeOf(w, session, state) : null;
  if (state !== 'open' && !mode) return { kind: 'refused', status: 409, message: REFUSED[state] };
  const email = normalEmail(body.email);
  if (!email) return { kind: 'refused', status: 400, message: 'Enter a valid email address.', fieldId: 'email' };
  const name = typeof body.name === 'string' ? body.name.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, NAME_MAX) : '';
  if (!name) return { kind: 'refused', status: 400, message: 'Enter your name.', fieldId: 'name' };
  if (body.consent !== true) return { kind: 'refused', status: 400, message: 'Tick the box to agree to the emails about this event.', fieldId: 'consent' };
  const checked = validateAnswers(w.fields, body.answers);
  if (!checked.ok) return { kind: 'refused', status: 400, message: checked.error, fieldId: checked.fieldId };

  if (paid) {
    if (!mode) return { kind: 'refused', status: 409, message: REFUSED.closed };
    return paid.startPaidRegistration(w, session, publicId, mode, { email, name, answers: checked.answers, timezone: validZone(body.timezone), checkoutKey: typeof body.checkoutKey === 'string' ? body.checkoutKey.slice(0, 128) : undefined });
  }
  const existing = await Registrant.findOne({ webinarId: w._id, email });
  if (existing) {
    // Never shows the link on screen to whoever typed this address: it goes to the mailbox again.
    await sendToRegistrant(w, session, existing, 'confirm').catch(() => undefined);
    return { kind: 'again' };
  }
  if (!(await takeSeat(w))) return { kind: 'refused', status: 409, message: w.open ? REFUSED.full : REFUSED.closed };
  const nonce = newNonce();
  let r: IRegistrant;
  try {
    r = await Registrant.create({
      webinarId: w._id, sessionId: session._id, userId: w.userId, email, name, answers: checked.answers,
      consentAt: new Date(), consentText: CONSENT_TEXT, timezone: validZone(body.timezone), nonce, tokenHash: hashWatchToken(watchToken(watchSecret(), nonce)),
    });
  } catch (e) {
    await Webinar.updateOne({ _id: w._id }, { $inc: { registered: -1 } });
    if ((e as { code?: number }).code === 11000) return { kind: 'again' };
    throw e;
  }
  await sendToRegistrant(w, session, r, 'confirm').catch((e: Error) => logger.warn('Webinar confirmation failed', { webinarId: String(w._id), error: e.message }));
  // The host's CRM and webhooks (services/crm/sync.ts): queued, never in the visitor's way; it never throws.
  await (await import('./crm/sync')).queueContact(r._id, 'registered');
  return { kind: 'new', watchLink: watchLinkOf(r) };
}

const WEBINAR_KIND: Record<WebinarMailKind, EmailKind> = { confirm: 'webinar_confirm', reminder: 'webinar_reminder', live: 'webinar_live', replay: 'webinar_replay', resume: 'webinar_ticket_resume' };

/** One email to one registrant. The confirmation carries the calendar file. */
export async function sendToRegistrant(w: IWebinar, session: ISession, r: IRegistrant, kind: WebinarMailKind, extra: { lead?: string; expires?: string; link?: string } = {}): Promise<void> {
  const slot = slotOf(session);
  const [host, brand] = await Promise.all([hostNameOf(w.userId), brandOf(w, session)]);
  // The resume email's button is the open checkout; every other kind's is the watch page.
  const watchLink = kind === 'resume' && extra.link ? extra.link : watchLinkOf(r);
  const mail = webinarMail({
    kind, host, title: session.name, name: r.name, when: whenText(slot.start, r.timezone || session.timezone),
    watchLink, unsubscribeLink: unsubscribeLinkOf(r), accent: brand.accent, ...extra,
  });
  const ics = kind === 'confirm'
    ? { icalEvent: { filename: 'event.ics', method: 'PUBLISH' as const, content: webinarIcs({ uid: `webinar-${String(r._id)}`, title: session.name, start: slot.start, end: slot.end, url: watchLink, description: session.description }) } }
    : {};
  await sendEmail({ kind: WEBINAR_KIND[kind], to: r.email, ...mail, unsubscribe: { t: 'registrant', registrantId: String(r._id) }, ...ics });
}

/** Removes a session's webinar and registrants (the session or account is being deleted). */
export async function deleteWebinarsOf(filter: { sessionId?: unknown; userId?: unknown }): Promise<void> {
  await Promise.all([Registrant.deleteMany(filter), Webinar.deleteMany(filter), Certificate.deleteMany(filter), AudienceMessage.deleteMany(filter), CrmSync.deleteMany(filter)]);
}
