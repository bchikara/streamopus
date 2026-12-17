/**
 * Products, pay-per-view and revenue reports, the pure parts: product input
 * (price in whole cents within limits, a sold product keeps its price,
 * download caps), file types judged by their bytes (HTML, SVG, scripts and
 * executables refused whatever their name), download names, the product
 * Checkout body (no payment_method_types, no automatic tax, Cue's fee as an
 * application fee, metadata kind cue-product), how product and invoice
 * Connect events are read, and the revenue sums: gross, fee, refunds and net
 * by source, show and month, MRR and churn, CSV cells that cannot run as
 * formulas, and range parsing.
 *
 *   run: npx tsx src/utils/payments/__checks__/product-revenue-rules.check.ts
 */
import { downloadName, downloadsLeft, productFileType, sanitizeProduct } from '../productRules';
import { csvCell, memberStats, monthsOf, readRange, report, toCsv, type MoneyRow } from '../revenueRules';
import { parseConnectEvent } from '../connectEvents';
import { productCheckoutParams } from '../../../services/money/moneyStripe';
import { formEncode } from '../../../services/billing/stripeApi';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}

const bytes = (s: string): Uint8Array => new Uint8Array(Buffer.from(s, 'binary'));

function productInput(): void {
  const ok = sanitizeProduct({ title: '  Preset pack ', description: 'Ten looks', price: 1200, currency: 'eur' }, null, { defaultCap: 5 });
  check(typeof ok !== 'string' && ok.title === 'Preset pack' && ok.price === 1200 && ok.currency === 'eur' && ok.downloadCap === 5, 'valid product, default cap', ok);
  for (const price of [99, 100_001, 12.5, '1200', -100]) check(typeof sanitizeProduct({ title: 'x', price }, null, { defaultCap: 5 }) === 'string', `price ${String(price)} refused`);
  check(typeof sanitizeProduct({ title: '', price: 500 }, null, { defaultCap: 5 }) === 'string', 'title needed');
  check(typeof sanitizeProduct({ title: 'x', price: 500, currency: 'btc' }, null, { defaultCap: 5 }) === 'string', 'unknown currency refused');
  check(typeof sanitizeProduct({ title: 'x', price: 500, fileKey: 'money/x' }, null, { defaultCap: 5 }) === 'string', 'unknown keys refused');
  for (const cap of [0, 51, 2.5]) check(typeof sanitizeProduct({ title: 'x', price: 500, downloadCap: cap }, null, { defaultCap: 5 }) === 'string', `cap ${cap} refused`);
  const prev = { title: 'A', description: '', price: 500, currency: 'usd' as const, downloadCap: 3 };
  check(typeof sanitizeProduct({ price: 900 }, prev, { sold: true, defaultCap: 5 }) === 'string', 'sold product keeps its price');
  const renamed = sanitizeProduct({ title: 'B', downloadCap: 10 }, prev, { sold: true, defaultCap: 5 });
  check(typeof renamed !== 'string' && renamed.title === 'B' && renamed.price === 500 && renamed.downloadCap === 10, 'sold product can be renamed and its cap changed', renamed);
  check(downloadsLeft({ downloads: 7, downloadCap: 5 }) === 0 && downloadsLeft({ downloads: 2, downloadCap: 5 }) === 3, 'downloads left never negative');
}

function fileTypes(): void {
  check(productFileType(bytes('%PDF-1.7\n...'), 'guide.exe')?.ext === 'pdf', 'PDF by bytes, whatever the name');
  check(productFileType(bytes('PK\u0003\u0004rest'), 'presets.zip')?.contentType === 'application/zip', 'ZIP');
  check(productFileType(bytes('\u0000\u0000\u0000\u0018ftypisom'), 'ep.mp4')?.ext === 'mp4', 'MP4');
  check(productFileType(bytes('\u0000\u0000\u0000\u0018ftypM4A '), 'ep.m4a')?.ext === 'm4a', 'M4A');
  check(productFileType(bytes('ID3\u0004'), 'ep.mp3')?.ext === 'mp3', 'MP3');
  check(productFileType(bytes('<x:xmpmeta xmlns:x="adobe:ns:meta/">'), 'look.xmp')?.ext === 'xmp', 'XMP preset by name when it is text');
  check(productFileType(bytes('TITLE "Warm"\nLUT_3D_SIZE 33\n'), 'warm.cube')?.ext === 'cube', 'CUBE LUT');
  check(productFileType(bytes('<!DOCTYPE html><script>alert(1)</script>'), 'notes.txt') === null, 'HTML named .txt refused');
  check(productFileType(bytes('<svg onload=alert(1)>'), 'look.xmp') === null, 'SVG named .xmp refused');
  check(productFileType(bytes('MZ\u0090\u0000'), 'tool.pdf') === null, 'executable named .pdf refused');
  check(productFileType(bytes('#!/bin/sh\nrm -rf /'), 'run.sh') === null, 'shell script refused');
  check(productFileType(bytes('hello\u0000world'), 'a.txt') === null, 'binary in a text name refused');
  check(productFileType(bytes('plain words'), 'noext') === null, 'no extension, no signature refused');
  check(downloadName('My "Preset" / Pack', 'zip') === 'My _Preset_ _ Pack.zip', 'download name made safe', downloadName('My "Preset" / Pack', 'zip'));
}

function checkoutBody(): void {
  const body = formEncode(productCheckoutParams({ purchaseId: 'p1', title: 'Pack', creatorName: 'Ana', price: 1200, currency: 'usd', fee: 60, email: 'b@x.test', expiresAt: 2_000_000_000_000, successUrl: 'https://a/s', cancelUrl: 'https://a/c' }));
  const f = new URLSearchParams(body);
  check(f.get('mode') === 'payment' && f.get('line_items[0][price_data][unit_amount]') === '1200', 'one-time payment at the stored price');
  check(f.get('payment_intent_data[application_fee_amount]') === '60' && f.get('metadata[kind]') === 'cue-product' && f.get('payment_intent_data[metadata][purchaseId]') === 'p1', 'fee and metadata');
  check(![...f.keys()].some((k) => k.startsWith('payment_method_types') || k.startsWith('automatic_tax')), 'no payment_method_types, no automatic tax');
  const noFee = new URLSearchParams(formEncode(productCheckoutParams({ purchaseId: 'p2', title: 'x', creatorName: 'y', price: 100, currency: 'usd', fee: 0, email: 'b@x.test', expiresAt: 2e12, successUrl: 's', cancelUrl: 'c' })));
  check(!noFee.has('payment_intent_data[application_fee_amount]'), 'no fee sent when zero');
}

function events(): void {
  const ev = (type: string, object: Record<string, unknown>) => parseConnectEvent({ id: 'evt_1', object: 'event', type, created: 1, account: 'acct_A', data: { object } });
  const done = ev('checkout.session.completed', { id: 'cs_1', payment_status: 'paid', payment_intent: 'pi_1', metadata: { kind: 'cue-product', purchaseId: 'p1' } });
  check(done?.kind === 'money' && done.money.target === 'purchase' && done.money.signal.kind === 'checkout-completed' && done.money.purchaseId === 'p1', 'product checkout read as a purchase', done);
  const unpaid = ev('checkout.session.completed', { id: 'cs_2', payment_status: 'unpaid', metadata: { kind: 'cue-product' } });
  check(unpaid?.kind === 'money' && unpaid.money.target === 'purchase' && unpaid.money.signal.kind === 'checkout-completed' && !unpaid.money.signal.paid, 'delayed payment is not paid yet');
  const inv = ev('invoice.paid', { id: 'in_1', subscription: 'sub_1', amount_paid: 500, currency: 'USD', status_transitions: { paid_at: 1_700_000_000 } });
  check(inv?.kind === 'money' && inv.money.target === 'invoice' && inv.money.paid?.amount === 500 && inv.money.paid.currency === 'usd' && inv.money.paid.paidAt === 1_700_000_000, 'paid invoice amount read', inv);
  const zero = ev('invoice.paid', { id: 'in_2', subscription: 'sub_1', amount_paid: 0, currency: 'usd' });
  check(zero?.kind === 'money' && zero.money.target === 'invoice' && zero.money.paid === undefined, 'zero invoice is no payment');
}

const D = 86_400_000;
const T0 = Date.UTC(2026, 9, 1);
const rows: MoneyRow[] = [
  { source: 'tickets', at: T0 + 1 * D, amount: 1000, fee: 50, currency: 'usd', show: 's1', item: 'Ticket', status: 'paid' },
  { source: 'tips', at: T0 + 2 * D, amount: 500, fee: 25, currency: 'usd', show: 's1', item: 'Tip', status: 'refunded', refundedAt: T0 + 40 * D },
  { source: 'products', at: T0 + 35 * D, amount: 1200, fee: 60, currency: 'usd', show: null, product: 'p0', item: '=HYPERLINK("x")', status: 'paid' },
  { source: 'memberships', at: T0 + 36 * D, amount: 800, fee: 80, currency: 'eur', show: null, item: 'Gold membership', status: 'paid' },
  { source: 'tickets', at: T0 - 10 * D, amount: 9999, fee: 0, currency: 'usd', show: 's2', item: 'Ticket', status: 'paid' },
];

function sums(): void {
  const all = report(rows, { from: T0, to: T0 + 60 * D });
  const usd = all.find((c) => c.currency === 'usd');
  check(all.map((c) => c.currency).join() === 'eur,usd', 'one report per currency, never converted');
  check(usd?.totals.gross === 2700 && usd.totals.refunds === 500 && usd.totals.fees === 110 && usd.totals.net === 2090 && usd.totals.count === 3, 'usd totals: gross, refunds, fee returned on refund, net', usd?.totals);
  const tips = usd?.bySource.find((b) => b.key === 'tips');
  check(tips?.totals.gross === 500 && tips.totals.refunds === 500 && tips.totals.net === 0, 'refunded tip nets to zero', tips);
  check(usd?.byShow.find((b) => b.key === 's1')?.totals.gross === 1500 && usd.byShow.some((b) => b.key === ''), 'by show, with no-show money apart');
  check(usd?.byMonth.map((m) => m.month).join() === '2026-10,2026-11' && usd.byMonth[0].gross === 1500 && usd.byMonth[1].net === 1140 - 500 + 25, 'by month', usd?.byMonth);
  const nov = usd?.byMonth[1].sources;
  check(nov?.tips === -475 && nov.products === 1140 && nov.tickets === 0 && nov.memberships === 0, 'by month and source: net per source, a refund makes one negative', nov);
  const oct = usd?.byMonth[0];
  check(Boolean(oct) && oct !== undefined && Object.values(oct.sources).reduce((a, b) => a + b, 0) === oct.net, 'the sources of a month add up to its net', oct);
  const sales: MoneyRow[] = [
    { source: 'products', at: T0 + 5 * D, amount: 1200, fee: 60, currency: 'gbp', product: 'p1', item: 'Preset pack', status: 'paid' },
    { source: 'products', at: T0 + 6 * D, amount: 1200, fee: 60, currency: 'gbp', product: 'p1', item: 'Preset pack', status: 'refunded', refundedAt: T0 + 8 * D },
    { source: 'products', at: T0 + 7 * D, amount: 300, fee: 15, currency: 'gbp', product: 'p2', item: 'Replay', status: 'paid' },
    { source: 'tips', at: T0 + 7 * D, amount: 300, fee: 15, currency: 'gbp', item: 'Tip', status: 'paid' },
  ];
  const gbp = report(sales, { from: T0, to: T0 + 30 * D })[0];
  const p1 = gbp?.byProduct.find((b) => b.key === 'p1')?.totals;
  check(p1?.count === 2 && p1.gross === 2400 && p1.refunds === 1200 && p1.net === 2400 - 1200 - 60, 'by product: units, gross, refunds, net', p1);
  check(gbp?.byProduct.map((b) => b.key).join() === 'p1,p2', 'by product: product sales only, biggest first', gbp?.byProduct);
  check(all.find((c) => c.currency === 'eur')?.byProduct.length === 0, 'no product sales: an empty product table');
  const firstMonth = report(rows, { from: T0, to: T0 + 30 * D }).find((c) => c.currency === 'usd');
  check(firstMonth?.totals.gross === 1500 && firstMonth.totals.refunds === 0, 'a refund after the range is not counted in it');
  const later = report(rows, { from: T0 + 38 * D, to: T0 + 45 * D }).find((c) => c.currency === 'usd');
  check(later?.totals.gross === 0 && later.totals.refunds === 500 && later.totals.fees === -25 && later.totals.net === -475, 'a refund counts in the range it happened', later?.totals);
  check(report([], { from: T0, to: T0 + D }).length === 0, 'no rows, no report');
  check(monthsOf({ from: T0 - D, to: T0 + D }).join() === '2026-09,2026-10', 'months across a boundary');
}

function members(): void {
  const now = T0 + 60 * D;
  const m = [
    { status: 'active', amount: 500, currency: 'usd', startedAt: T0, endedAt: null },
    { status: 'active', amount: 1000, currency: 'usd', startedAt: T0 + 50 * D, endedAt: null },
    { status: 'canceled', amount: 500, currency: 'usd', startedAt: T0 + 5 * D, endedAt: T0 + 45 * D },
    { status: 'past_due', amount: 300, currency: 'usd', startedAt: T0 + 10 * D, endedAt: null },
  ];
  const s = memberStats(m, { from: T0 + 30 * D, to: now }, now)[0];
  check(s.mrr === 1800 && s.active === 3, 'MRR counts running members (past_due included)', s);
  check(s.churnRate !== null && Math.abs(s.churnRate - 1 / 3) < 1e-9, 'churn: ended in 30 days out of those active at its start', s.churnRate);
  check(s.joined === 1 && s.ended === 1, 'joined and ended in the range');
  check(memberStats([], { from: 0, to: 1 }, 1).length === 0, 'no members, no stats');
}

function csv(): void {
  const out = toCsv(rows, { from: T0, to: T0 + 60 * D }, (id) => (id === 's1' ? 'Launch "day"' : 'Other'));
  const lines = out.trim().split('\r\n');
  check(lines.length === 1 + 5 && lines[0].startsWith('"Date (UTC)"'), 'header plus four payments and one refund', lines.length);
  check(lines.some((l) => l.includes('"\'=HYPERLINK(""x"")"')), 'formula text made plain and quotes doubled', lines);
  check(lines.some((l) => l.includes('"Launch ""day"""')), 'show name quoted');
  check(lines.some((l) => l.includes('"refund"') && l.includes(',-25.00,') === false && l.includes('-0.25')), 'refund line returns the fee', lines.find((l) => l.includes('"refund"')));
  check(csvCell('-12.50') === '-12.50' && csvCell('-cmd') === '"\'-cmd"' && csvCell('@SUM(1)') === '"\'@SUM(1)"', 'numbers stay numbers, formulas do not');
}

function ranges(): void {
  const now = T0;
  const d = readRange({}, now);
  check(typeof d !== 'string' && d.to === now && d.from === now - 30 * D, 'default last 30 days');
  const r = readRange({ from: '2026-01-01', to: '2026-02-01' }, now);
  check(typeof r !== 'string' && r.from === Date.UTC(2026, 0, 1) && r.to === Date.UTC(2026, 1, 1), 'dates read as UTC days');
  check(typeof readRange({ from: '2026-02-01', to: '2026-01-01' }, now) === 'string', 'backwards range refused');
  check(typeof readRange({ from: '2010-01-01', to: '2026-01-01' }, now) === 'string', 'over three years refused');
}

productInput();
fileTypes();
checkoutBody();
events();
sums();
members();
csv();
ranges();
process.stdout.write(`${failed ? 'FAILED' : 'ALL PASS'}: ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
