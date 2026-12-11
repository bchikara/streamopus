import { claim, finish, release } from '../billing/webhookStore';
import type { ConnectEvent } from '../../utils/payments/connectEvents';
import { accountChanged } from './payoutAccounts';
import type { IRegistrant } from '../../models/Registrant';
import { applyTicketSignal, findTicket, refundStray } from './ticketSales';
import { applyMoneyEvent, applyTipCharge } from '../money/moneyWebhook';

/**
 * One verified Connect event (from a creator's account). Idempotent by event
 * id through the same table as billing events (models/BillingEvent.ts): a
 * repeat answers 'duplicate', a failure releases the claim so Stripe's retry
 * applies it. Ticket rows change only by `applyTicketSignal`, which also
 * refuses an event from any account but the one the ticket was sold on.
 */

export type ConnectOutcome = 'applied' | 'duplicate' | 'ignored' | 'wrong-account';

async function apply(e: ConnectEvent): Promise<Applied> {
  if (e.kind === 'account') {
    const known = e.account ? await accountChanged(e.account) : false;
    return { outcome: known ? 'applied' : 'ignored', summary: known ? 'payout account re-read' : 'unknown account' };
  }
  if (e.kind === 'money') return applyMoneyEvent(e);
  if (e.kind !== 'ticket') return { outcome: 'ignored', summary: 'event type not handled' };
  // Platform events never touch tickets: every ticket is a direct charge on a connected account.
  if (!e.account) return { outcome: 'ignored', summary: 'not from a connected account' };
  const match = await findTicket(e.keys);
  if (!match) return (await applyTipCharge(e)) ?? { outcome: 'ignored', summary: 'no matching ticket' };
  const { r, stray } = match;
  if (stray) return strayCheckout(e, r);
  const before = r.payment?.status ?? 'none';
  const outcome = await applyTicketSignal(r, e.signal, { account: e.account, paymentIntentId: e.keys.paymentIntentId });
  return { outcome, summary: `ticket ${before} ${outcome === 'applied' ? '->' : 'kept,'} ${e.signal.kind}`, userId: String(r.userId) };
}

type Applied = { outcome: Exclude<ConnectOutcome, 'duplicate'>; summary: string; userId?: string };

/**
 * An event about a checkout this row has since replaced. Expiries and
 * failures change nothing; a payment that still went through is refunded,
 * so nobody is ever charged without a ticket.
 */
async function strayCheckout(e: Extract<ConnectEvent, { kind: 'ticket' }>, r: IRegistrant): Promise<Applied> {
  const userId = String(r.userId);
  if (e.account !== r.payment?.accountId) return { outcome: 'wrong-account', summary: 'replaced checkout from another account', userId };
  const paid = (e.signal.kind === 'checkout-completed' && e.signal.paid) || e.signal.kind === 'async-succeeded';
  if (!paid || !e.account || !e.keys.checkoutSessionId) return { outcome: 'ignored', summary: `replaced checkout, ${e.signal.kind} ignored`, userId };
  const done = await refundStray(e.account, e.keys.checkoutSessionId, e.keys.paymentIntentId);
  return { outcome: done ? 'applied' : 'ignored', summary: done ? 'payment on a replaced checkout refunded' : 'replaced checkout paid without a payment intent', userId };
}

export async function processConnectEvent(e: ConnectEvent): Promise<ConnectOutcome> {
  if (!(await claim(e))) return 'duplicate';
  try {
    const r = await apply(e);
    await finish(e, { state: r.outcome === 'applied' ? 'done' : 'ignored', userId: r.userId, summary: r.summary });
    return r.outcome;
  } catch (error) {
    await release(e.id).catch(() => undefined);
    throw error;
  }
}
