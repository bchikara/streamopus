import mongoose from 'mongoose';
import Registrant from '../../models/Registrant';
import Tip from '../../models/Tip';
import Purchase from '../../models/Purchase';
import Product from '../../models/Product';
import MemberPayment from '../../models/MemberPayment';
import Membership from '../../models/Membership';
import MemberTier from '../../models/MemberTier';
import Session from '../../models/Session';
import { memberStats, report, toCsv, type CurrencyReport, type MemberStats, type MoneyRow, type Range } from '../../utils/payments/revenueRules';

/**
 * The creator's revenue in one place (Settings > Revenue): paid webinar
 * tickets and replays, tips, membership payments, and products and
 * pay-per-view, read from Cue's own rows of what Stripe confirmed (only
 * real payments: nothing estimated, nothing pending). Sums and the CSV are
 * pure in utils/payments/revenueRules.ts. Only the signed-in creator's own
 * rows are ever read.
 */

const COUNTED = ['paid', 'refunded', 'disputed'];
type Id = mongoose.Types.ObjectId;

/** Rows paid before the range's end and either paid or ended inside it. */
const window = (paidAt: string, endedAt: string, r: Range) => ({
  [paidAt]: { $lt: new Date(r.to) },
  $or: [{ [paidAt]: { $gte: new Date(r.from) } }, { [endedAt]: { $gte: new Date(r.from) } }],
});

const ms = (d?: Date | null): number | null => (d ? d.getTime() : null);
const sid = (v?: Id | null): string | null => (v ? String(v) : null);

async function ticketRows(uid: Id, r: Range): Promise<MoneyRow[]> {
  type Row = { sessionId: Id; payment: { status: string; amount: number; fee: number; currency: string; paidAt?: Date; endedAt?: Date } };
  const rows = await Registrant.find({ userId: uid, 'payment.status': { $in: COUNTED }, ...window('payment.paidAt', 'payment.endedAt', r) })
    .select('sessionId payment.status payment.amount payment.fee payment.currency payment.paidAt payment.endedAt').lean<Row[]>();
  return rows.filter((x) => x.payment.paidAt).map((x) => ({
    source: 'tickets', at: (x.payment.paidAt as Date).getTime(), amount: x.payment.amount, fee: x.payment.fee ?? 0, currency: x.payment.currency,
    refundedAt: x.payment.status === 'refunded' ? ms(x.payment.endedAt) : null, show: sid(x.sessionId), item: 'Ticket', status: x.payment.status,
  }));
}

async function tipRows(uid: Id, r: Range): Promise<MoneyRow[]> {
  type Row = { status: string; amount: number; fee: number; currency: string; paidAt?: Date; endedAt?: Date; source?: { sessionId?: Id | null } };
  const rows = await Tip.find({ userId: uid, status: { $in: COUNTED }, ...window('paidAt', 'endedAt', r) }).select('status amount fee currency paidAt endedAt source').lean<Row[]>();
  return rows.filter((x) => x.paidAt).map((x) => ({
    source: 'tips', at: (x.paidAt as Date).getTime(), amount: x.amount, fee: x.fee, currency: x.currency,
    refundedAt: x.status === 'refunded' ? ms(x.endedAt) : null, show: sid(x.source?.sessionId), item: 'Tip', status: x.status,
  }));
}

async function productRows(uid: Id, r: Range): Promise<MoneyRow[]> {
  type Row = { productId: Id; status: string; amount: number; fee: number; currency: string; paidAt?: Date; endedAt?: Date; sessionId?: Id | null };
  const rows = await Purchase.find({ userId: uid, status: { $in: COUNTED }, ...window('paidAt', 'endedAt', r) }).select('productId status amount fee currency paidAt endedAt sessionId').lean<Row[]>();
  const titles = new Map((await Product.find({ userId: uid }).select('title').lean<Array<{ _id: Id; title: string }>>()).map((p) => [String(p._id), p.title]));
  return rows.filter((x) => x.paidAt).map((x) => ({
    source: 'products', at: (x.paidAt as Date).getTime(), amount: x.amount, fee: x.fee, currency: x.currency,
    refundedAt: x.status === 'refunded' ? ms(x.endedAt) : null, show: sid(x.sessionId), product: String(x.productId), item: titles.get(String(x.productId)) ?? 'Product', status: x.status,
  }));
}

async function memberRows(uid: Id, r: Range): Promise<MoneyRow[]> {
  type Row = { membershipId: Id; amount: number; fee: number; currency: string; paidAt: Date; refundedAt?: Date | null };
  const rows = await MemberPayment.find({ userId: uid, ...window('paidAt', 'refundedAt', r) }).select('membershipId amount fee currency paidAt refundedAt').lean<Row[]>();
  const tierOf = new Map((await Membership.find({ userId: uid }).select('tierId').lean<Array<{ _id: Id; tierId: Id }>>()).map((m) => [String(m._id), String(m.tierId)]));
  const tiers = new Map((await MemberTier.find({ userId: uid }).select('name').lean<Array<{ _id: Id; name: string }>>()).map((t) => [String(t._id), t.name]));
  return rows.map((x) => ({
    source: 'memberships', at: x.paidAt.getTime(), amount: x.amount, fee: x.fee, currency: x.currency, refundedAt: ms(x.refundedAt),
    show: null, item: `${tiers.get(tierOf.get(String(x.membershipId)) ?? '') ?? 'Member'} membership`, status: x.refundedAt ? 'refunded' : 'paid',
  }));
}

export async function moneyRowsOf(userId: string, r: Range): Promise<MoneyRow[]> {
  const uid = new mongoose.Types.ObjectId(userId);
  const parts = await Promise.all([ticketRows(uid, r), tipRows(uid, r), productRows(uid, r), memberRows(uid, r)]);
  return parts.flat();
}

async function showNames(uid: Id, rows: MoneyRow[]): Promise<Map<string, string>> {
  const ids = [...new Set(rows.map((x) => x.show).filter((x): x is string => Boolean(x)))];
  const found = await Session.find({ _id: { $in: ids }, userId: uid }).select('name').lean<Array<{ _id: Id; name: string }>>();
  return new Map(found.map((s) => [String(s._id), s.name]));
}

export interface RevenueView {
  range: Range;
  currencies: CurrencyReport[];
  members: MemberStats[];
  shows: Record<string, string>;
  /** Product titles for the per-product table (archived ones included; a sold product is never deleted). */
  products: Record<string, string>;
  /** Anything at all was ever sold (the empty state differs from "nothing in this range"). */
  everSold: boolean;
}

export async function revenueOf(userId: string, r: Range, now = Date.now()): Promise<RevenueView> {
  const uid = new mongoose.Types.ObjectId(userId);
  const rows = await moneyRowsOf(userId, r);
  const members = await Membership.find({ userId: uid, startedAt: { $exists: true } }).select('status amount currency startedAt endedAt')
    .lean<Array<{ status: string; amount: number; currency: string; startedAt?: Date; endedAt?: Date }>>();
  const names = await showNames(uid, rows);
  const productIds = [...new Set(rows.map((x) => x.product).filter((x): x is string => Boolean(x)))];
  const titles = await Product.find({ _id: { $in: productIds }, userId: uid }).select('title').lean<Array<{ _id: Id; title: string }>>();
  const everSold = rows.length > 0 || members.length > 0 || Boolean(
    await Tip.exists({ userId: uid, status: { $in: COUNTED } }) ?? await Purchase.exists({ userId: uid, status: { $in: COUNTED } })
    ?? await Registrant.exists({ userId: uid, 'payment.status': { $in: COUNTED } }),
  );
  return {
    range: r,
    currencies: report(rows, r),
    members: memberStats(members.map((m) => ({ status: m.status, amount: m.amount, currency: m.currency, startedAt: ms(m.startedAt), endedAt: ms(m.endedAt) })), r, now),
    shows: Object.fromEntries(names),
    products: Object.fromEntries(titles.map((p) => [String(p._id), p.title])),
    everSold,
  };
}

export async function revenueCsv(userId: string, r: Range): Promise<string> {
  const rows = await moneyRowsOf(userId, r);
  const names = await showNames(new mongoose.Types.ObjectId(userId), rows);
  return toCsv(rows, r, (id) => names.get(id) ?? 'Deleted show');
}
