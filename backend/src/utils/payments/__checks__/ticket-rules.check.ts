/**
 * Paid tickets, the pure parts: the payment state machine (repeats and late
 * events change nothing, refunds and disputes end access and free the seat),
 * the fee, the host's settings, when a page sells the replay, and how a
 * Connect event is read. No database, no network.
 *
 *   run: npx tsx src/utils/payments/__checks__/ticket-rules.check.ts
 */
import {
  ACCESS_FILTER, applicationFee, hasAccess, holdsSeat, priceText, saleMode, sanitizeTickets, stepTicket, TICKET_DEFAULTS,
  type PaymentStatus, type TicketSignal,
} from '../ticketRules';
import { parseConnectEvent } from '../connectEvents';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}

const paid: TicketSignal = { kind: 'checkout-completed', paid: true };

// The happy path: pending -> paid sends the confirmation once and keeps the seat.
let s = stepTicket('pending', paid);
check(s.changed && s.next === 'paid' && s.confirm && s.seat === 0, 'pending -> paid confirms, seat kept', s);
s = stepTicket('paid', paid);
check(!s.changed && !s.confirm, 'a second completed event changes nothing and sends no second email', s);

// Delayed payment methods: completed while unpaid grants nothing until async success.
check(!stepTicket('pending', { kind: 'checkout-completed', paid: false }).changed, 'completed but unpaid: still pending');
s = stepTicket('pending', { kind: 'async-succeeded' });
check(s.next === 'paid' && s.confirm, 'async payment succeeded -> paid');
s = stepTicket('pending', { kind: 'async-failed' });
check(s.next === 'failed' && s.seat === -1 && !s.confirm, 'async payment failed -> failed, seat released', s);

// Expiry and the late payment that follows a missed event.
s = stepTicket('pending', { kind: 'checkout-expired' });
check(s.next === 'expired' && s.seat === -1, 'expired releases the seat', s);
check(!stepTicket('paid', { kind: 'checkout-expired' }).changed, 'an expiry after payment is ignored');
s = stepTicket('expired', paid);
check(s.next === 'paid' && s.seat === 1 && s.confirm, 'paid after the sweep expired it: paid, seat retaken', s);

// Refunds.
s = stepTicket('paid', { kind: 'refunded', full: true });
check(s.next === 'refunded' && s.seat === -1 && !hasAccess({ status: s.next }), 'full refund ends access and frees the seat', s);
check(!stepTicket('paid', { kind: 'refunded', full: false }).changed, 'a partial refund keeps access');
check(!stepTicket('refunded', paid).changed, 'a refunded ticket never turns back into paid');
check(!stepTicket('refunded', { kind: 'refunded', full: true }).changed, 'a repeated refund changes nothing');
check(!stepTicket('pending', { kind: 'refunded', full: true }).changed, 'refund of an unpaid row changes nothing');

// Disputes.
s = stepTicket('paid', { kind: 'dispute-opened' });
check(s.next === 'disputed' && s.seat === -1 && !hasAccess({ status: 'disputed' }), 'chargeback ends access', s);
s = stepTicket('disputed', { kind: 'dispute-closed', won: true });
check(s.next === 'paid' && s.seat === 1 && !s.confirm, 'dispute won restores access without a new confirmation', s);
check(!stepTicket('disputed', { kind: 'dispute-closed', won: false }).changed, 'dispute lost stays disputed');
s = stepTicket('disputed', { kind: 'refunded', full: true });
check(s.next === 'refunded' && s.seat === 0, 'refund during a dispute: refunded, no seat change', s);

// Access and seats.
check(hasAccess(undefined) && hasAccess(null) && hasAccess({}), 'free registrations (no payment) have access');
const all: PaymentStatus[] = ['pending', 'paid', 'expired', 'failed', 'refunded', 'disputed'];
check(all.filter((x) => hasAccess({ status: x })).join() === 'paid', 'only paid opens the watch page', all.filter((x) => hasAccess({ status: x })));
check(all.filter(holdsSeat).join() === 'pending,paid', 'pending and paid hold seats');
check(JSON.stringify(ACCESS_FILTER).includes('"payment.status":"paid"'), 'the Mongo filter matches paid');

// Fee.
check(applicationFee(1000, 5) === 50, '5% of 10.00 = 0.50');
check(applicationFee(999, 5) === 50, 'rounded half up (49.95 -> 50)');
check(applicationFee(1000, 0) === 0, '0% = no fee');
check(applicationFee(100, 100) === 100, 'never above the ticket');
check(priceText(1250, 'usd') === '$12.50', 'price text', priceText(1250, 'usd'));

// Host settings.
const t = sanitizeTickets({ enabled: true, price: 2500, currency: 'eur', refundPolicy: 'until-start', replaySales: true }, TICKET_DEFAULTS);
check(typeof t !== 'string' && t.price === 2500 && t.currency === 'eur' && t.replaySales, 'valid settings kept', t);
check(typeof sanitizeTickets({ price: 50 }, TICKET_DEFAULTS) === 'string', 'below the minimum refused');
check(typeof sanitizeTickets({ price: 2_000_000 }, TICKET_DEFAULTS) === 'string', 'above the maximum refused');
check(typeof sanitizeTickets({ currency: 'btc' }, TICKET_DEFAULTS) === 'string', 'unknown currency refused');
check(typeof sanitizeTickets({ refundPolicy: 'always' }, TICKET_DEFAULTS) === 'string', 'unknown policy refused');
check(typeof sanitizeTickets({ price: 1999.6 }, TICKET_DEFAULTS) !== 'string', 'fractional cents rounded');

// When the page sells.
const base = { replaySales: true, replayEnabled: true, replayOpen: true, replayReady: true };
check(saleMode({ ...base, baseState: 'open' }) === 'live', 'open page sells the seat');
check(saleMode({ ...base, baseState: 'ended' }) === 'replay', 'ended page sells the replay');
check(saleMode({ ...base, baseState: 'ended', replaySales: false }) === null, 'replay sales off');
check(saleMode({ ...base, baseState: 'ended', replayOpen: false }) === null, 'replay expired: nothing on sale');
check(saleMode({ ...base, baseState: 'ended', replayReady: false }) === null, 'replay not ready: nothing on sale');
check(saleMode({ ...base, baseState: 'full' }) === null && saleMode({ ...base, baseState: 'cancelled' }) === null, 'full and cancelled sell nothing');

// Connect events.
const ev = (type: string, object: Record<string, unknown>, account?: string) => ({ id: `evt_${type}`, object: 'event', type, created: 1, ...(account ? { account } : {}), data: { object } });
const done = parseConnectEvent(ev('checkout.session.completed', { id: 'cs_test_1', payment_status: 'paid', payment_intent: 'pi_1', metadata: { registrantId: 'r1', kind: 'cue-ticket' } }, 'acct_A'));
check(done?.kind === 'ticket' && done.account === 'acct_A' && done.signal.kind === 'checkout-completed' && done.keys.paymentIntentId === 'pi_1' && done.keys.registrantId === 'r1', 'completed checkout read', done);
const other = parseConnectEvent(ev('checkout.session.completed', { id: 'cs_test_2', payment_status: 'paid', metadata: { kind: 'someone-else' } }, 'acct_A'));
check(other?.kind === 'other', "another app's checkout on the same account is not a Cue ticket");
const ref = parseConnectEvent(ev('charge.refunded', { amount: 1000, amount_refunded: 400, refunded: false, payment_intent: { id: 'pi_2' } }, 'acct_A'));
check(ref?.kind === 'ticket' && ref.signal.kind === 'refunded' && !ref.signal.full && ref.keys.paymentIntentId === 'pi_2', 'partial refund read', ref);
const full = parseConnectEvent(ev('charge.refunded', { amount: 1000, amount_refunded: 1000, payment_intent: 'pi_2' }, 'acct_A'));
check(full?.kind === 'ticket' && full.signal.kind === 'refunded' && full.signal.full, 'full refund read');
const disp = parseConnectEvent(ev('charge.dispute.closed', { status: 'won', payment_intent: 'pi_3' }, 'acct_A'));
check(disp?.kind === 'ticket' && disp.signal.kind === 'dispute-closed' && disp.signal.won, 'dispute won read');
check(parseConnectEvent(ev('account.updated', {}, 'acct_A'))?.kind === 'account', 'account.updated read');
check(parseConnectEvent(ev('invoice.paid', {}))?.kind === 'other', 'unhandled type is other');
check(parseConnectEvent({ id: 'x', type: 't' }) === null, 'not an event');

process.stdout.write(`${failed ? 'FAILED' : 'ALL PASS'}: ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
