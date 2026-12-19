/**
 * Revenue reports (YouTube Studio's Revenue tab, Patreon's earnings page,
 * Gumroad's sales analytics): one list of payments from every way a creator
 * gets paid in Cue (tickets, tips, memberships, products and pay-per-view),
 * summed over a time range by source, by show and by month, plus monthly
 * recurring revenue and churn for memberships. Pure; the database reads are
 * in services/money/revenue.ts. Checked in __checks__/revenue-rules.check.ts.
 *
 * Money rules, stated once:
 * - gross: what buyers paid, counted when it was paid (in the range).
 * - refunds: what went back, counted when it was refunded (in the range).
 * - platform fee: Cue's share of what was paid, less the share returned with
 *   refunds (Cue's refunds always return it).
 * - net = gross - refunds - platform fee. Stripe's own processing fee is not
 *   known to Cue and is not taken off (the creator's Stripe balance shows it).
 * - Every amount stays in its own currency; nothing is converted.
 */

export const REVENUE_SOURCES = ['tickets', 'tips', 'memberships', 'products'] as const;
export type RevenueSource = (typeof REVENUE_SOURCES)[number];

export interface MoneyRow {
  source: RevenueSource;
  /** When it was paid (ms). */
  at: number;
  amount: number;
  fee: number;
  currency: string;
  /** When it was refunded in full (ms), if it was. */
  refundedAt?: number | null;
  /** The show (session id) it belongs to, if any. */
  show?: string | null;
  /** The product (Product id) of a product or pay-per-view sale. */
  product?: string | null;
  /** What was sold, for the CSV (a show, a product title, a tier). */
  item: string;
  status: string;
}

export interface Range { from: number; to: number }
export interface Totals { count: number; gross: number; fees: number; refunds: number; net: number }

const zero = (): Totals => ({ count: 0, gross: 0, fees: 0, refunds: 0, net: 0 });
const inRange = (t: number | null | undefined, r: Range): boolean => typeof t === 'number' && t >= r.from && t < r.to;

function add(t: Totals, row: MoneyRow, r: Range): void {
  if (inRange(row.at, r)) { t.count += 1; t.gross += row.amount; t.fees += row.fee; }
  if (inRange(row.refundedAt, r)) { t.refunds += row.amount; t.fees -= row.fee; }
  t.net = t.gross - t.refunds - t.fees;
}

/** Rows that touch the range at all (paid or refunded in it). */
export const touches = (row: MoneyRow, r: Range): boolean => inRange(row.at, r) || inRange(row.refundedAt, r);

export interface Breakdown { key: string; totals: Totals }

function groupBy(rows: MoneyRow[], r: Range, keyOf: (row: MoneyRow) => string): Breakdown[] {
  const out = new Map<string, Totals>();
  for (const row of rows) {
    if (!touches(row, r)) continue;
    const k = keyOf(row);
    const t = out.get(k) ?? zero();
    add(t, row, r);
    out.set(k, t);
  }
  return [...out.entries()].map(([key, totals]) => ({ key, totals })).sort((a, b) => b.totals.gross - a.totals.gross || a.key.localeCompare(b.key));
}

/** First instant of a UTC month. */
const monthStart = (t: number): number => { const d = new Date(t); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1); };
const nextMonth = (t: number): number => { const d = new Date(t); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1); };
export const monthKey = (t: number): string => new Date(t).toISOString().slice(0, 7);

/** Every month the range covers (UTC), in order, at most 36. */
export function monthsOf(r: Range): string[] {
  const out: string[] = [];
  for (let m = monthStart(r.from); m < r.to && out.length < 36; m = nextMonth(m)) out.push(monthKey(m));
  return out;
}

export interface CurrencyReport {
  currency: string;
  totals: Totals;
  bySource: Breakdown[];
  /** key = show id, or '' for money not tied to a show (memberships, tips on the creator page). */
  byShow: Breakdown[];
  /** key = Product id; product and pay-per-view sales only (units = count). */
  byProduct: Breakdown[];
  /** Net per source in each month (refunds can make one negative), for the chart. */
  byMonth: MonthTotals[];
}

export interface MonthTotals { month: string; gross: number; net: number; sources: Record<RevenueSource, number> }

function monthOf(mine: MoneyRow[], month: string, r: Range): MonthTotals {
  const from = Date.parse(`${month}-01T00:00:00Z`);
  const sub = { from: Math.max(from, r.from), to: Math.min(nextMonth(from), r.to) };
  const t = zero();
  const by = Object.fromEntries(REVENUE_SOURCES.map((s) => [s, zero()])) as Record<RevenueSource, Totals>;
  for (const row of mine) {
    if (!touches(row, sub)) continue;
    add(t, row, sub);
    add(by[row.source], row, sub);
  }
  const sources = Object.fromEntries(REVENUE_SOURCES.map((s) => [s, by[s].net])) as Record<RevenueSource, number>;
  return { month, gross: t.gross, net: t.net, sources };
}

export function report(rows: MoneyRow[], r: Range): CurrencyReport[] {
  const currencies = [...new Set(rows.filter((x) => touches(x, r)).map((x) => x.currency))].sort();
  return currencies.map((currency) => {
    const mine = rows.filter((x) => x.currency === currency);
    const totals = zero();
    for (const row of mine) if (touches(row, r)) add(totals, row, r);
    const byMonth = monthsOf(r).map((month) => monthOf(mine, month, r));
    const sold = mine.filter((x) => x.source === 'products' && x.product);
    return {
      currency, totals, bySource: groupBy(mine, r, (x) => x.source), byShow: groupBy(mine, r, (x) => x.show ?? ''),
      byProduct: groupBy(sold, r, (x) => x.product as string), byMonth,
    };
  });
}

export interface MemberRow { status: string; amount: number; currency: string; startedAt?: number | null; endedAt?: number | null }

export interface MemberStats { currency: string; mrr: number; active: number; joined: number; ended: number; churnRate: number | null }

const activeAt = (m: MemberRow, t: number): boolean => typeof m.startedAt === 'number' && m.startedAt <= t && (typeof m.endedAt !== 'number' || m.endedAt > t);

/**
 * Monthly recurring revenue (every running membership's monthly price,
 * a cancelled one counts until it ends) and churn over the last 30 days:
 * members who ended in that window out of those active at its start.
 * `joined` / `ended` are counted in the report's range.
 */
export function memberStats(rows: MemberRow[], r: Range, now: number): MemberStats[] {
  const currencies = [...new Set(rows.map((x) => x.currency))].sort();
  const monthAgo = now - 30 * 86_400_000;
  return currencies.map((currency) => {
    const mine = rows.filter((x) => x.currency === currency);
    const running = mine.filter((m) => m.status === 'active' || m.status === 'past_due');
    const atStart = mine.filter((m) => activeAt(m, monthAgo));
    const lost = atStart.filter((m) => typeof m.endedAt === 'number' && m.endedAt <= now);
    return {
      currency,
      mrr: running.reduce((a, m) => a + m.amount, 0),
      active: running.length,
      joined: mine.filter((m) => inRange(m.startedAt, r)).length,
      ended: mine.filter((m) => inRange(m.endedAt, r)).length,
      churnRate: atStart.length ? lost.length / atStart.length : null,
    };
  });
}

/** A spreadsheet cell: quoted, and text that a spreadsheet would run as a formula is made plain. */
export function csvCell(v: string | number): string {
  if (typeof v === 'number') return String(v);
  if (/^-?\d+(\.\d+)?$/.test(v)) return v;
  const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return `"${s.replace(/"/g, '""')}"`;
}

const money = (cents: number): string => (cents / 100).toFixed(2);

/** One line per payment or refund in the range, oldest first, with a header. */
export function toCsv(rows: MoneyRow[], r: Range, showName: (id: string) => string): string {
  const head = ['Date (UTC)', 'Source', 'Show', 'Item', 'Status', 'Currency', 'Gross', 'Cue fee', 'Refunded', 'Net'];
  const lines = [head.map(csvCell).join(',')];
  const events: Array<{ at: number; row: MoneyRow; kind: 'paid' | 'refund' }> = [];
  for (const row of rows) {
    if (inRange(row.at, r)) events.push({ at: row.at, row, kind: 'paid' });
    if (inRange(row.refundedAt, r)) events.push({ at: row.refundedAt as number, row, kind: 'refund' });
  }
  events.sort((a, b) => a.at - b.at);
  for (const e of events) {
    const paid = e.kind === 'paid';
    const gross = paid ? e.row.amount : 0;
    const fee = paid ? e.row.fee : -e.row.fee;
    const refunded = paid ? 0 : e.row.amount;
    lines.push([
      new Date(e.at).toISOString().replace('.000Z', 'Z'), e.row.source, e.row.show ? showName(e.row.show) : '', e.row.item,
      paid ? e.row.status : 'refund', e.row.currency.toUpperCase(), money(gross), money(fee), money(refunded), money(gross - refunded - fee),
    ].map((c) => csvCell(c)).join(','));
  }
  return `${lines.join('\r\n')}\r\n`;
}

/** Reads ?from=&to= (ms or YYYY-MM-DD); defaults to the last 30 days; at most 3 years. */
export function readRange(q: { from?: unknown; to?: unknown }, now: number): Range | string {
  const parse = (v: unknown): number | null => {
    if (typeof v !== 'string' || !v) return null;
    const n = /^\d+$/.test(v) ? Number(v) : Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T00:00:00Z` : v);
    return Number.isFinite(n) ? n : null;
  };
  const to = parse(q.to) ?? now;
  const from = parse(q.from) ?? to - 30 * 86_400_000;
  if (from >= to) return 'The start of the range must be before its end.';
  if (to - from > 3 * 366 * 86_400_000) return 'Choose a range of three years or less.';
  return { from, to };
}
