import mongoose from 'mongoose';
import SponsorDeal, { type ISponsorDeal } from '../../models/SponsorDeal';
import Session from '../../models/Session';
import { Export, Recording } from '../../models/Project';
import { MAX_DEALS, dealState, sanitizeDeal, type DealInput, type DealState, type SponsorTag } from '../../utils/payments/sponsorRules';
import { priceText, type TicketCurrency } from '../../utils/payments/ticketRules';

/**
 * A creator's brand deals (a sponsorship tracker like the spreadsheets and
 * Notion boards creators keep today: brand, deliverables, due date, fee,
 * paid or not) and which shows each one covers. Posts made from a covered
 * show, or from an edit with a sponsor-read marker, carry the paid
 * partnership line and the sponsor's link (services/social/sponsorship.ts).
 * Every read and write is filtered by the creator's own id; a deal can only
 * name the creator's own shows.
 */

type Id = mongoose.Types.ObjectId;
export type Result<T> = { ok: true; value: T } | { ok: false; status: number; message: string };
const no = (status: number, message: string): { ok: false; status: number; message: string } => ({ ok: false, status, message });

export interface DealView {
  id: string; brand: string; deliverables: string; dueAt: number | null; amount: number; currency: string; amountText: string;
  paid: boolean; paidAt: number | null; link: string; shows: Array<{ id: string; name: string }>; state: DealState; archived: boolean;
}

async function viewOf(d: ISponsorDeal, now = Date.now()): Promise<DealView> {
  const shows = await Session.find({ _id: { $in: d.sessionIds }, userId: d.userId }).select('name').lean<Array<{ _id: Id; name: string }>>();
  const dueAt = d.dueAt ? d.dueAt.getTime() : null;
  return {
    id: String(d._id), brand: d.brand, deliverables: d.deliverables, dueAt, amount: d.amount, currency: d.currency,
    amountText: d.amount ? priceText(d.amount, d.currency) : '', paid: d.paid, paidAt: d.paidAt ? d.paidAt.getTime() : null, link: d.link,
    shows: shows.map((s) => ({ id: String(s._id), name: s.name })), state: dealState({ paid: d.paid, dueAt }, now), archived: Boolean(d.archivedAt),
  };
}

const uid = (userId: string): Id => new mongoose.Types.ObjectId(userId);

/** Open deals first by due date (unpaid and overdue on top), then paid, then archived. */
export async function dealsOf(userId: string): Promise<DealView[]> {
  const rows = await SponsorDeal.find({ userId: uid(userId) }).sort({ archivedAt: 1, paid: 1, dueAt: 1, createdAt: -1 }).limit(MAX_DEALS);
  return Promise.all(rows.map((d) => viewOf(d)));
}

/** Only the creator's own shows can be named. */
async function ownShows(userId: string, ids: string[]): Promise<Id[] | null> {
  if (!ids.length) return [];
  const found = await Session.find({ _id: { $in: ids }, userId: uid(userId) }).select('_id').lean<Array<{ _id: Id }>>();
  return found.length === ids.length ? found.map((s) => s._id) : null;
}

function toSet(d: DealInput, showIds: Id[], wasPaid: boolean): Record<string, unknown> {
  return {
    brand: d.brand, deliverables: d.deliverables, dueAt: d.dueAt === null ? null : new Date(d.dueAt), amount: d.amount, currency: d.currency,
    paid: d.paid, link: d.link, sessionIds: showIds, ...(d.paid && !wasPaid ? { paidAt: new Date() } : {}), ...(!d.paid ? { paidAt: null } : {}),
  };
}

export async function createDeal(userId: string, body: unknown): Promise<Result<DealView>> {
  if (await SponsorDeal.countDocuments({ userId: uid(userId) }) >= MAX_DEALS) return no(409, `Up to ${MAX_DEALS} deals. Delete old ones first.`);
  const d = sanitizeDeal(body, null);
  if (typeof d === 'string') return no(400, d);
  const shows = await ownShows(userId, d.sessionIds);
  if (!shows) return no(404, 'One of those shows was not found.');
  const row = await SponsorDeal.create({ userId: uid(userId), ...toSet(d, shows, false) });
  return { ok: true, value: await viewOf(row) };
}

/** PATCH {brand?, deliverables?, dueAt?, amount?, currency?, paid?, link?, sessionIds?, archived?} */
export async function updateDeal(userId: string, id: string, body: unknown): Promise<Result<DealView>> {
  if (!mongoose.Types.ObjectId.isValid(id)) return no(404, 'Deal not found.');
  const row = await SponsorDeal.findOne({ _id: id, userId: uid(userId) });
  if (!row) return no(404, 'Deal not found.');
  const b = body && typeof body === 'object' && !Array.isArray(body) ? { ...(body as Record<string, unknown>) } : {};
  const archived = b.archived;
  delete b.archived;
  if (archived !== undefined && typeof archived !== 'boolean') return no(400, 'archived is on or off.');
  const prev: DealInput = {
    brand: row.brand, deliverables: row.deliverables, dueAt: row.dueAt ? row.dueAt.getTime() : null, amount: row.amount,
    currency: row.currency as TicketCurrency, paid: row.paid, link: row.link, sessionIds: row.sessionIds.map(String),
  };
  const d = sanitizeDeal(b, prev);
  if (typeof d === 'string') return no(400, d);
  const shows = await ownShows(userId, d.sessionIds);
  if (!shows) return no(404, 'One of those shows was not found.');
  const set = { ...toSet(d, shows, row.paid), ...(archived !== undefined ? { archivedAt: archived ? new Date() : null } : {}) };
  const saved = await SponsorDeal.findOneAndUpdate({ _id: row._id, userId: row.userId }, { $set: set }, { new: true });
  return saved ? { ok: true, value: await viewOf(saved) } : no(404, 'Deal not found.');
}

export async function deleteDeal(userId: string, id: string): Promise<Result<true>> {
  if (!mongoose.Types.ObjectId.isValid(id)) return no(404, 'Deal not found.');
  const r = await SponsorDeal.deleteOne({ _id: id, userId: uid(userId) });
  return r.deletedCount ? { ok: true, value: true } : no(404, 'Deal not found.');
}

/** The creator's shows to pick from (newest first). */
export async function showChoices(userId: string): Promise<Array<{ id: string; name: string }>> {
  const rows = await Session.find({ userId: uid(userId), status: { $ne: 'cancelled' } }).sort({ createdAt: -1 }).limit(100).select('name').lean<Array<{ _id: Id; name: string }>>();
  return rows.map((s) => ({ id: String(s._id), name: s.name }));
}

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** An edit document with a sponsor-read marker (utils/editSchema.ts EditMarker.sponsor). */
export function hasSponsorRead(doc: unknown): boolean {
  const markers = rec(doc).markers;
  return Array.isArray(markers) && markers.some((m) => rec(m).sponsor === true);
}

/**
 * Whether a post's source is sponsored, and by whom: a live deal covering
 * the take's show (its owner's own deal), else a sponsor-read marker in the
 * export's edit (no brand named). Derived on read, never stored.
 */
export async function sponsorTagFor(recordingId: Id, exportId?: Id | string | null): Promise<SponsorTag | null> {
  const take = await Recording.findById(recordingId).select('sessionId').lean<{ sessionId?: Id }>();
  if (take?.sessionId) {
    const show = await Session.findById(take.sessionId).select('userId').lean<{ userId: Id }>();
    const deal = show ? await SponsorDeal.findOne({ userId: show.userId, sessionIds: take.sessionId, archivedAt: null }).sort({ createdAt: -1 }).lean<{ brand: string; link: string }>() : null;
    if (deal) return { brand: deal.brand, link: deal.link };
  }
  if (exportId) {
    const ex = await Export.findById(exportId).select('doc.markers').lean<{ doc?: unknown }>();
    if (hasSponsorRead(ex?.doc)) return { brand: null, link: '' };
  }
  return null;
}
