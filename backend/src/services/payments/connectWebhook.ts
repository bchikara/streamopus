import { claim, finish, release } from '../billing/webhookStore';
import type { ConnectEvent } from '../../utils/payments/connectEvents';
import { accountChanged } from './payoutAccounts';
import { applyTicketSignal, findTicket } from './ticketSales';

/**
 * One verified Connect event (from a creator's account). Idempotent by event
 * id through the same table as billing events (models/BillingEvent.ts): a
 * repeat answers 'duplicate', a failure releases the claim so Stripe's retry
 * applies it. Ticket rows change only by `applyTicketSignal`, which also
 * refuses an event from any account but the one the ticket was sold on.
 */

export type ConnectOutcome = 'applied' | 'duplicate' | 'ignored' | 'wrong-account';

async function apply(e: ConnectEvent): Promise<{ outcome: Exclude<ConnectOutcome, 'duplicate'>; summary: string; userId?: string }> {
  if (e.kind === 'account') {
    const known = e.account ? await accountChanged(e.account) : false;
    return { outcome: known ? 'applied' : 'ignored', summary: known ? 'payout account re-read' : 'unknown account' };
  }
  if (e.kind !== 'ticket') return { outcome: 'ignored', summary: 'event type not handled' };
  // Platform events never touch tickets: every ticket is a direct charge on a connected account.
  if (!e.account) return { outcome: 'ignored', summary: 'not from a connected account' };
  const r = await findTicket(e.keys);
  if (!r) return { outcome: 'ignored', summary: 'no matching ticket' };
  const before = r.payment?.status ?? 'none';
  const outcome = await applyTicketSignal(r, e.signal, { account: e.account, paymentIntentId: e.keys.paymentIntentId });
  return { outcome, summary: `ticket ${before} ${outcome === 'applied' ? '->' : 'kept,'} ${e.signal.kind}`, userId: String(r.userId) };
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
