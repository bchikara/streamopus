import mongoose from 'mongoose';
import Session, { ISession } from '../models/Session';
import Setup from '../models/Setup';
import { Project } from '../models/Project';
import { DocVersion } from '../models/DocVersion';
import { kitForHome, kitInHome } from './brandKits';
import { roleForDoc } from './workspaceAccess';
import { can } from '../utils/workspaceRoles';
import User from '../models/User';
import Webinar, { IWebinar } from '../models/Webinar';
import Registrant, { IRegistrant } from '../models/Registrant';
import Certificate from '../models/Certificate';
import AudienceMessage from '../models/AudienceMessage';
import { CrmSync } from '../models/CrmSync';
import { FONTS, sanitizeFontFiles, type BrandFontFile } from '../utils/brandSchema';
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
import { badgeForHome } from './whiteLabel/badge';
import { publicWhiteLabel, whiteLabelOfHome } from './whiteLabel/whiteLabel';
import { hostServes, publicBaseOf, type HostMatch } from './customDomains/resolve';
import { purgePackages } from './lms/store';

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
/** base: the workspace's verified custom domain (customDomains/resolve.ts publicBaseOf) or, by default, the app; never a request's Host. */
export const watchLinkOf = (r: Pick<IRegistrant, 'nonce'>, base = frontend()): string => `${base}/watch/${tokenOf(r)}`;
export const unsubscribeLinkOf = (r: Pick<IRegistrant, 'nonce'>, base = frontend()): string => `${watchLinkOf(r, base)}?unsubscribe=1`;
/** The page's custom address when it has one, else its random id (both open the same page). */
export const registerLinkOf = (w: Pick<IWebinar, 'publicId'> & { slug?: string | null }, base = frontend()): string => `${base}/register/${w.slug || w.publicId}`;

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
export interface PageBrand {
  name: string; accent: string; logo: string; background: string; text: string; fonts: { heading: string; body: string };
  /** The kit's logo for dark backgrounds ('' = use `logo`), and its uploaded fonts (drawn with @font-face). */
  logoDark: string; fontFiles: BrandFontFile[];
}

const hex6 = (v: unknown, d: string): string => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : d);
const fontOf = (v: unknown, own: BrandFontFile[]): string => ((FONTS as readonly string[]).includes(String(v)) || own.some((f) => f.family === v) ? String(v) : 'Inter');
const LOGO = /^(\/api\/setups\/assets\/[\w.-]+|https:\/\/\S+)$/;

/**
 * Where the host may pick brand kits for a webinar: its show's workspace
 * while they still have a role there (any member uses kits), else their own
 * personal workspace, so someone who left a team never lists or sets that
 * team's kits (security review 2026-12-10).
 */
export async function webinarKitHome(session: Pick<ISession, 'userId' | 'projectId'>, userId: string): Promise<{ userId: unknown; workspaceId?: unknown }> {
  const home = await webinarHome(session);
  return can(await roleForDoc(userId, home), 'view') ? home : { userId: new mongoose.Types.ObjectId(userId) };
}

/** Where a webinar's documents live: its show's workspace, else the host's personal one. */
export async function webinarHome(session: Pick<ISession, 'userId' | 'projectId'>): Promise<{ userId: unknown; workspaceId?: unknown }> {
  const show = session.projectId ? await Project.findById(session.projectId).select('userId workspaceId').lean<{ userId: unknown; workspaceId?: unknown }>() : null;
  return show ?? { userId: session.userId };
}

/**
 * The webinar's brand kit, else the one on the session's live setup, else
 * its workspace's default kit (services/brandKits.ts), else Cue's. A kit
 * from another workspace is never used, even if its id was stored.
 */
export async function brandOf(w: IWebinar, session: ISession): Promise<PageBrand> {
  const home = await webinarKitHome(session, String(session.userId));
  const setupBrand = !w.brandId && session.live?.setupId ? (await Setup.findById(session.live.setupId).select('brandId').lean<{ brandId?: mongoose.Types.ObjectId }>())?.brandId : null;
  // White label's kit comes before the workspace default; its name replaces Cue's when there is no kit at all.
  const wl = await whiteLabelOfHome(home);
  const brand = (await kitInHome(home, w.brandId)) ?? (await kitInHome(home, setupBrand)) ?? (await kitInHome(home, wl?.brandId)) ?? (await kitForHome(home));
  const own = sanitizeFontFiles(brand?.fontFiles);
  const logo = typeof brand?.logo === 'string' && LOGO.test(brand.logo) ? brand.logo : '';
  const logoDark = typeof brand?.logoDark === 'string' && LOGO.test(brand.logoDark) ? brand.logoDark : '';
  return {
    name: brand?.name ?? wl?.name ?? 'Cue', accent: hex6(brand?.colors?.accent, '#C7F000'), logo, logoDark,
    background: hex6(brand?.colors?.background, '#FFFFFF'), text: hex6(brand?.colors?.text, '#000000'),
    fonts: brand ? { heading: fontOf(brand.fonts?.heading, own), body: fontOf(brand.fonts?.body, own) } : { heading: 'Inter', body: 'Inter' },
    fontFiles: own,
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
export async function publicPage(publicId: string, onHost: HostMatch | null = null) {
  const w = await findWebinarByPublicId(publicId);
  if (!w) return null;
  const session = await Session.findById(w.sessionId);
  if (!session) return null;
  const home = await webinarHome(session);
  // On a custom domain only that workspace's own pages exist.
  if (!(await hostServes(onHost, home))) return null;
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
    // Members-only: the page shows the tiers and "email me my member link" instead of the form.
    members: w.members?.only ? await (await import('./money/memberGate')).memberGate(w) : null,
    // "Made with Cue" (services/growth/profile.ts): on Free always, on a paid plan unless the host turned it off; never with white label.
    badge: await badgeForHome(home),
    whiteLabel: publicWhiteLabel(await whiteLabelOfHome(home)),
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
  // Members-only: members open it from their member page (services/money/memberPortal.ts memberWatch), never by registering.
  if (w.members?.only) return { kind: 'refused', status: 403, message: 'This show is for members. Open it from your member page.' };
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
  return { kind: 'new', watchLink: watchLinkOf(r, await publicBaseOf(await webinarHome(session))) };
}

const WEBINAR_KIND: Record<WebinarMailKind, EmailKind> = { confirm: 'webinar_confirm', reminder: 'webinar_reminder', live: 'webinar_live', replay: 'webinar_replay', resume: 'webinar_ticket_resume' };

/** One email to one registrant. The confirmation carries the calendar file. */
export async function sendToRegistrant(w: IWebinar, session: ISession, r: IRegistrant, kind: WebinarMailKind, extra: { lead?: string; expires?: string; link?: string } = {}): Promise<void> {
  const slot = slotOf(session);
  const home = await webinarHome(session);
  const [host, brand, wl, base] = await Promise.all([hostNameOf(w.userId), brandOf(w, session), whiteLabelOfHome(home), publicBaseOf(home)]);
  // The resume email's button is the open checkout; every other kind's is the watch page (on the workspace's verified domain when it has one).
  const watchLink = kind === 'resume' && extra.link ? extra.link : watchLinkOf(r, base);
  const mail = webinarMail({
    kind, host, title: session.name, name: r.name, when: whenText(slot.start, r.timezone || session.timezone),
    watchLink, unsubscribeLink: unsubscribeLinkOf(r, base), accent: brand.accent, brandName: wl?.name, ...extra,
  });
  const ics = kind === 'confirm'
    ? { icalEvent: { filename: 'event.ics', method: 'PUBLISH' as const, content: webinarIcs({ uid: `webinar-${String(r._id)}`, title: session.name, start: slot.start, end: slot.end, url: watchLink, description: session.description }) } }
    : {};
  await sendEmail({ kind: WEBINAR_KIND[kind], to: r.email, ...mail, unsubscribe: { t: 'registrant', registrantId: String(r._id) }, ...ics, ...(wl ? { fromName: wl.senderName } : {}) });
}

/** Removes a session's webinar and registrants (the session or account is being deleted). */
export async function deleteWebinarsOf(filter: { sessionId?: unknown; userId?: unknown }): Promise<void> {
  // Their registration pages' version history goes with them (services/docVersions.ts).
  const ids = await Webinar.find(filter).distinct('_id');
  if (ids.length) await DocVersion.deleteMany({ kind: 'webinar-page', docId: { $in: ids } });
  // Export for LMS packages of their replays: zips deleted, streamed links stop (services/lms/).
  if (ids.length) await purgePackages({ source: 'webinar', webinarId: { $in: ids } });
  await Promise.all([Registrant.deleteMany(filter), Webinar.deleteMany(filter), Certificate.deleteMany(filter), AudienceMessage.deleteMany(filter), CrmSync.deleteMany(filter)]);
}
