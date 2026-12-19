import { Request, Response } from 'express';
import mongoose from 'mongoose';
import Session, { ISession } from '../models/Session';
import { membersPatch } from '../services/money/memberGate';
import Webinar, { IWebinar } from '../models/Webinar';
import Registrant from '../models/Registrant';
import AudienceMessage from '../models/AudienceMessage';
import { audiencePatch, audienceOf } from '../utils/audienceRules';
import Brand from '../models/Brand';
import { Export } from '../models/Project';
import { brandOf, registerLinkOf, stateOf, webinarHome, webinarKitHome } from '../services/webinarService';
import { kitInHome } from '../services/brandKits';
import { versionAfterChange, type DocRef } from '../services/docVersions';
import { pageSnapshot } from '../services/docSnapshots';
import { homeFilter } from '../services/workspaceAccess';
import { CrmSync } from '../models/CrmSync';
import { pageOf, readSlug, sanitizePage, type PageDesign } from '../utils/webinarPageRules';
import { registrantsCsv } from '../services/webinarIcs';
import {
  sanitizeCapacity, sanitizeExpiresDays, sanitizeFields, sanitizeOffsets, sanitizeRetentionDays,
} from '../utils/webinarRules';
import { sanitizeWatchUrl } from '../utils/watchEmbed';
import { logger } from '../utils/logger';
import { holdsSeat, sanitizeTickets, TICKET_DEFAULTS, type PaymentStatus, type TicketSettings } from '../utils/payments/ticketRules';
import { paymentsConfig, SELLING_NOT_SET_UP } from '../config/payments';
import PayoutAccount from '../models/PayoutAccount';
import { SoundFile } from '../models/SoundFile';
import { waitingRoomOf, waitingRoomPatch } from '../utils/waitingRoomRules';
import { analyticsCsv, webinarAnalytics } from '../services/webinarAnalytics';
import { recordingPolicyOf, recordingPolicyPatch } from '../utils/recordingPolicy';
import { getIOSafe } from '../services/socketService';

/**
 * The host's side of registration: settings (fields, capacity, reminders,
 * where to watch live, the replay, how long registrants are kept), the
 * registrant table, the CSV export, and closing registration. Owner only:
 * registrants' details are the host's, not their producers'.
 */

async function ownSession(req: Request): Promise<ISession | null> {
  const id = String(req.params.sessionId ?? '');
  if (!mongoose.Types.ObjectId.isValid(id) || !req.user?.userId) return null;
  return Session.findOne({ _id: id, userId: req.user.userId });
}

const notFound = (res: Response) => res.status(404).json({ success: false, message: 'Session not found' });
const fail = (res: Response, what: string) => (error: unknown) => {
  logger.error(what, error as Error);
  res.status(500).json({ success: false, message: 'Something went wrong. Try again.' });
};

async function settingsOf(w: IWebinar, session: ISession) {
  return {
    publicId: w.publicId, url: registerLinkOf(w), open: w.open, state: await stateOf(w, session), capacity: w.capacity ?? null, registered: w.registered,
    fields: w.fields, brandId: w.brandId ? String(w.brandId) : null, watchUrl: w.watchUrl ?? '', reminderOffsets: w.reminderOffsets,
    liveEmail: w.liveEmail, replay: { enabled: w.replay.enabled, exportId: w.replay.exportId ? String(w.replay.exportId) : null, expiresDays: w.replay.expiresDays ?? null },
    retentionDays: w.retentionDays, exportedAt: w.exportedAt ?? null, purgedAt: w.purgedAt ?? null,
    audience: audienceOf(w.audience),
    tickets: w.tickets ?? TICKET_DEFAULTS,
    members: { only: Boolean(w.members?.only), tierIds: (w.members?.tierIds ?? []).map(String) },
    waitingRoom: waitingRoomOf(w.waitingRoom),
    recordingPolicy: recordingPolicyOf(w.recordingPolicy),
    slug: w.slug ?? null, page: pageOf(w.page), brand: await brandOf(w, session),
  };
}

/** The brand kits of the webinar's workspace (default first) and finished exports of this session's takes, to pick from. */
async function choices(session: ISession) {
  const brands = await Brand.find(await homeFilter(await webinarKitHome(session, String(session.userId)))).select('name colors fonts logo isDefault').sort({ isDefault: -1, updatedAt: -1 })
    .lean<Array<{ _id: unknown; name: string; colors?: Record<string, string>; fonts?: { heading?: string; body?: string }; logo?: string; isDefault?: boolean }>>();
  const exports = await Export.find({ userId: session.userId, status: { $in: ['ready', 'completed'] }, kind: { $nin: ['still', 'gif', 'timeline', 'tracks'] } })
    .sort({ createdAt: -1 }).limit(30).select('name createdAt').lean<Array<{ _id: unknown; name: string; createdAt?: Date }>>();
  // Each kit's look, so the page editor previews a pick before it is saved.
  const look = (b: (typeof brands)[number]) => ({
    accent: b.colors?.accent ?? '#C7F000', background: b.colors?.background ?? '#FFFFFF', text: b.colors?.text ?? '#000000',
    fonts: { heading: b.fonts?.heading ?? 'Inter', body: b.fonts?.body ?? 'Inter' }, logo: typeof b.logo === 'string' && b.logo.startsWith('/api/setups/assets/') ? b.logo : '',
  });
  return { brands: brands.map((b) => ({ id: String(b._id), name: b.name, isDefault: Boolean(b.isDefault), ...look(b) })), exports: exports.map((e) => ({ id: String(e._id), name: e.name, at: e.createdAt ?? null })) };
}

/** GET /api/webinars/session/:sessionId */
export const getWebinar = async (req: Request, res: Response): Promise<void> => {
  try {
    const session = await ownSession(req);
    if (!session) { notFound(res); return; }
    const w = await Webinar.findOne({ sessionId: session._id });
    res.json({ success: true, webinar: w ? await settingsOf(w, session) : null, choices: await choices(session) });
  } catch (e) { fail(res, 'Webinar settings read failed')(e); }
};

type Patch = Record<string, unknown>;

/** Builds the $set from the body; a message when something is not allowed. */
async function patchOf(body: Record<string, unknown>, session: ISession): Promise<Patch | string> {
  const set: Patch = {};
  if (typeof body.open === 'boolean') set.open = body.open;
  if ('capacity' in body) set.capacity = sanitizeCapacity(body.capacity);
  if ('fields' in body) { const f = sanitizeFields(body.fields); if (typeof f === 'string') return f; set.fields = f; }
  if ('watchUrl' in body) { const u = sanitizeWatchUrl(body.watchUrl); if (body.watchUrl && !u) return 'The watch address must start with https://'; set.watchUrl = u; }
  if ('reminderOffsets' in body) set.reminderOffsets = sanitizeOffsets(body.reminderOffsets);
  if (typeof body.liveEmail === 'boolean') set.liveEmail = body.liveEmail;
  if ('retentionDays' in body) set.retentionDays = sanitizeRetentionDays(body.retentionDays);
  Object.assign(set, audiencePatch(body.audience));
  if ('tickets' in body) {
    const t = await ticketsPatch(body.tickets, session);
    if (typeof t === 'string') return t;
    set.tickets = t;
  }
  if ('members' in body) {
    const mo = await membersPatch(body.members, session.userId);
    if (typeof mo === 'string') return mo;
    set.members = mo;
  }
  if ('recordingPolicy' in body) {
    const prev = (await Webinar.findOne({ sessionId: session._id }).select('recordingPolicy').lean<{ recordingPolicy?: unknown }>())?.recordingPolicy;
    const rp = recordingPolicyPatch(body.recordingPolicy, prev);
    if (!rp) return 'The recording settings were not understood.';
    set.recordingPolicy = rp;
  }
  if ('waitingRoom' in body) {
    const prev = (await Webinar.findOne({ sessionId: session._id }).select('waitingRoom').lean<{ waitingRoom?: unknown }>())?.waitingRoom;
    const wr = waitingRoomPatch(body.waitingRoom, prev);
    if (typeof wr === 'string') return wr;
    if (wr.music.soundId && !(await SoundFile.exists({ _id: wr.music.soundId, userId: session.userId }))) return 'That sound is not in your library.';
    set.waitingRoom = wr;
  }
  if ('brandId' in body) {
    const id = typeof body.brandId === 'string' && mongoose.Types.ObjectId.isValid(body.brandId) ? body.brandId : null;
    if (id && !(await kitInHome(await webinarKitHome(session, String(session.userId)), id))) return 'That brand kit is not in this workspace.';
    set.brandId = id;
  }
  const design = await designPatch(body, session);
  if (typeof design === 'string') return design;
  Object.assign(set, design);
  const replay = body.replay && typeof body.replay === 'object' ? body.replay as Record<string, unknown> : null;
  if (replay) {
    if (typeof replay.enabled === 'boolean') set['replay.enabled'] = replay.enabled;
    if ('expiresDays' in replay) set['replay.expiresDays'] = sanitizeExpiresDays(replay.expiresDays);
    if ('exportId' in replay) {
      const id = typeof replay.exportId === 'string' && mongoose.Types.ObjectId.isValid(replay.exportId) ? replay.exportId : null;
      if (id && !(await Export.exists({ _id: id, userId: session.userId }))) return 'That export is not yours.';
      set['replay.exportId'] = id;
    }
  }
  return set;
}

/**
 * The branded page (utils/webinarPageRules.ts): the custom address, unique
 * across Cue and never another page's random id, and the page design merged
 * over what was saved.
 */
async function designPatch(body: Record<string, unknown>, session: ISession): Promise<Patch | string> {
  const set: Patch = {};
  if ('slug' in body) {
    const s = readSlug(body.slug);
    if (!s.ok) return s.message;
    if (s.slug) {
      const taken = await Webinar.exists({ $or: [{ slug: s.slug }, { publicId: s.slug }], sessionId: { $ne: session._id } });
      if (taken) return 'That page address is taken. Pick another.';
    }
    set.slug = s.slug;
  }
  if ('page' in body) {
    const prev = (await Webinar.findOne({ sessionId: session._id }).select('page').lean<{ page?: Partial<PageDesign> }>())?.page;
    const p = sanitizePage(body.page, prev);
    if (typeof p === 'string') return p;
    set.page = p;
  }
  return set;
}

/** Paid tickets need selling set up on this server and the host's payout account connected (Settings > Get paid). */
async function ticketsPatch(input: unknown, session: ISession): Promise<TicketSettings | string> {
  const prev = (await Webinar.findOne({ sessionId: session._id }).select('tickets').lean<{ tickets?: TicketSettings }>())?.tickets ?? TICKET_DEFAULTS;
  const t = sanitizeTickets(input, { ...TICKET_DEFAULTS, ...prev });
  if (typeof t === 'string' || !t.enabled || prev.enabled) return t;
  if (!(await paymentsConfig()).configured) return `${SELLING_NOT_SET_UP}.`;
  if (!(await PayoutAccount.exists({ userId: session.userId }))) return 'Connect Stripe in Settings > Get paid before selling tickets.';
  return t;
}

const DESIGN_KEYS = ['slug', 'page', 'brandId'];

/**
 * Writes a registration page's address, design and brand kit through the
 * same checks as a save (version history's restore,
 * controllers/docVersionAdapters.ts). Answers the refusal in plain words.
 */
export async function applyPageDesign(session: ISession, body: { slug: string; page: unknown; brandId: string | null }): Promise<true | string> {
  const set = await patchOf(body as unknown as Record<string, unknown>, session);
  if (typeof set === 'string') return set;
  await Webinar.updateOne({ sessionId: session._id }, { $set: set });
  return true;
}

/** PUT /api/webinars/session/:sessionId — creates the registration page on first save. */
export const putWebinar = async (req: Request, res: Response): Promise<void> => {
  try {
    const session = await ownSession(req);
    if (!session) { notFound(res); return; }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const set = await patchOf(body, session);
    if (typeof set === 'string') { res.status(400).json({ success: false, message: set }); return; }
    // The page's version history (services/docVersions.ts): how it was before, when this save touches its design.
    const designed = DESIGN_KEYS.some((k) => k in body);
    const before = designed ? await Webinar.findOne({ sessionId: session._id }).select('slug brandId page').lean<IWebinar | null>() : null;
    const w = await Webinar.findOneAndUpdate(
      { sessionId: session._id },
      { $set: set, $setOnInsert: { userId: session.userId } },
      { new: true, upsert: true, setDefaultsOnInsert: true },
    );
    if (!session.audienceRegistration) await Session.updateOne({ _id: session._id }, { $set: { audienceRegistration: true } });
    // An open studio follows a new policy at once: a producer's Record turns off (or on) before it is pressed.
    if (set.recordingPolicy) getIOSafe()?.to(`studio:${String(session._id)}`).emit('recording-policy', { sessionId: String(session._id), hostOnly: recordingPolicyOf(w.recordingPolicy).hostOnly });
    if (designed && before) void pageRefOf(session, w).then((ref) => versionAfterChange(ref, pageSnapshot(before), pageSnapshot(w), String(req.user?.userId)));
    res.json({ success: true, webinar: await settingsOf(w, session) });
  } catch (e) { fail(res, 'Webinar settings save failed')(e); }
};

/** GET /api/webinars/session/:sessionId/registrants */
export const getRegistrants = async (req: Request, res: Response): Promise<void> => {
  try {
    const session = await ownSession(req);
    const w = session ? await Webinar.findOne({ sessionId: session._id }) : null;
    if (!session || !w) { notFound(res); return; }
    const rows = await Registrant.find({ webinarId: w._id, source: { $exists: false } }).sort({ createdAt: -1 }).limit(5000)
      .select('name email answers createdAt unsubscribedAt lastWatchedAt payment.status payment.amount payment.currency payment.mode')
      .lean<Array<{ _id: unknown; name: string; email: string; answers: unknown[]; createdAt: Date; unsubscribedAt?: Date; lastWatchedAt?: Date; payment?: { status: PaymentStatus; amount: number; currency: string; mode: string } }>>();
    res.json({
      success: true, fields: w.fields,
      registrants: rows.map((r) => ({ id: String(r._id), name: r.name, email: r.email, answers: r.answers, registeredAt: r.createdAt, unsubscribed: Boolean(r.unsubscribedAt), watched: Boolean(r.lastWatchedAt), payment: r.payment ?? null })),
    });
  } catch (e) { fail(res, 'Registrants read failed')(e); }
};

/** GET /api/webinars/session/:sessionId/registrants.csv — exporting keeps the list past the retention period. */
export const getRegistrantsCsv = async (req: Request, res: Response): Promise<void> => {
  try {
    const session = await ownSession(req);
    const w = session ? await Webinar.findOne({ sessionId: session._id }) : null;
    if (!session || !w) { notFound(res); return; }
    const rows = await Registrant.find({ webinarId: w._id, source: { $exists: false } }).sort({ createdAt: 1 }).lean<Array<{ name: string; email: string; answers: Array<{ fieldId: string; label: string; value: string }>; createdAt: Date; unsubscribedAt?: Date }>>();
    await Webinar.updateOne({ _id: w._id }, { $set: { exportedAt: new Date() } });
    const csv = registrantsCsv(w.fields, rows.map((r) => ({ name: r.name, email: r.email, registeredAt: r.createdAt, answers: r.answers, unsubscribed: Boolean(r.unsubscribedAt) })));
    const file = `${session.name.replace(/[^\w -]+/g, '').trim().slice(0, 60) || 'registrants'} registrants.csv`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${file}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(`﻿${csv}`);
  } catch (e) { fail(res, 'Registrants export failed')(e); }
};

/** DELETE /api/webinars/session/:sessionId/registrants/:id — frees their seat. */
export const deleteRegistrant = async (req: Request, res: Response): Promise<void> => {
  try {
    const session = await ownSession(req);
    const w = session ? await Webinar.findOne({ sessionId: session._id }) : null;
    if (!session || !w || !mongoose.Types.ObjectId.isValid(String(req.params.id))) { notFound(res); return; }
    const row = await Registrant.findOne({ _id: req.params.id, webinarId: w._id }).select('payment.status payment.mode').lean<{ payment?: { status: PaymentStatus; mode: string } }>();
    const r = await Registrant.deleteOne({ _id: req.params.id, webinarId: w._id });
    if (r.deletedCount) await Promise.all([AudienceMessage.deleteMany({ registrantId: req.params.id, webinarId: w._id }), CrmSync.deleteMany({ registrantId: req.params.id, webinarId: w._id })]);
    // Removing someone never refunds them (that is the Refund button); only a row holding a live seat frees one.
    const heldSeat = !row?.payment || (row.payment.mode === 'live' && holdsSeat(row.payment.status));
    if (r.deletedCount && heldSeat) await Webinar.updateOne({ _id: w._id, registered: { $gt: 0 } }, { $inc: { registered: -1 } });
    res.json({ success: true, removed: r.deletedCount === 1 });
  } catch (e) { fail(res, 'Registrant removal failed')(e); }
};

/** GET /api/webinars/session/:sessionId/analytics — attendee analytics, host only (services/webinarAnalytics.ts). */
export const getAnalytics = async (req: Request, res: Response): Promise<void> => {
  try {
    const session = await ownSession(req);
    const w = session ? await Webinar.findOne({ sessionId: session._id }) : null;
    if (!session || !w) { notFound(res); return; }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ success: true, analytics: await webinarAnalytics(w, session) });
  } catch (e) { fail(res, 'Webinar analytics read failed')(e); }
};

/** GET /api/webinars/session/:sessionId/analytics.csv — one row per registrant. Does not change how long registrants are kept. */
export const getAnalyticsCsv = async (req: Request, res: Response): Promise<void> => {
  try {
    const session = await ownSession(req);
    const w = session ? await Webinar.findOne({ sessionId: session._id }) : null;
    if (!session || !w) { notFound(res); return; }
    const csv = analyticsCsv(await webinarAnalytics(w, session));
    const file = `${session.name.replace(/[^\w -]+/g, '').trim().slice(0, 60) || 'webinar'} attendees.csv`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${file}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(`﻿${csv}`);
  } catch (e) { fail(res, 'Webinar analytics export failed')(e); }
};

/** The page's place in version history: the webinar, in its show's workspace. */
async function pageRefOf(session: ISession, w: IWebinar): Promise<DocRef> {
  const home = await webinarHome(session);
  const ws = home.workspaceId && mongoose.Types.ObjectId.isValid(String(home.workspaceId)) ? new mongoose.Types.ObjectId(String(home.workspaceId)) : null;
  return { kind: 'webinar-page', docId: w._id as mongoose.Types.ObjectId, workspaceId: ws, ownerId: String(session.userId) };
}
