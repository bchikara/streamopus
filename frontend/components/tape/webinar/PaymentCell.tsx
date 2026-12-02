'use client';

import { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { BTN_DANGER_SM, BTN_SECONDARY, CHIP } from '../ui';
import type { RegistrantRow } from './api';
import { money, PAYMENT_LABEL, refundEveryone, refundOne } from './ticketApi';

/**
 * Payment in the registrant list (Luma's guest list, Stripe's refund flow):
 * a status chip and, for a paid ticket, Refund. Refund is two steps, the
 * second one red, with "Keep" as the safe answer (ui.ts button order); the
 * row updates in place. No dialog.
 */

function Confirm({ label, onYes, onNo, busy }: { label: string; onYes: () => void; onNo: () => void; busy: boolean }) {
  // The safe answer takes focus, as every inline confirm in Cue.
  const keep = useRef<HTMLButtonElement>(null);
  useEffect(() => { keep.current?.focus(); }, []);
  return (
    <span className="inline-flex items-center gap-2">
      <span className="text-[13px]">{label}</span>
      <button type="button" disabled={busy} onClick={onYes} className={BTN_DANGER_SM}>{busy && <Loader2 size={13} className="animate-spin" />} Refund</button>
      <button ref={keep} type="button" disabled={busy} onClick={onNo} className={BTN_SECONDARY}>Keep</button>
    </span>
  );
}

export function PaymentCell({ sessionId, r, onChanged }: { sessionId: string; r: RegistrantRow; onChanged: () => void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  if (!r.payment) return <span className="text-[#6B6F76]">Free</span>;
  const p = r.payment;
  const refund = async () => {
    setBusy(true); setNote(null);
    const err = await refundOne(sessionId, r.id).catch(() => 'Could not reach Cue. Try again.');
    setBusy(false); setAsking(false);
    if (err) setNote(err); else onChanged();
  };
  return (
    <span className="flex flex-wrap items-center gap-2">
      <span className={CHIP}>{PAYMENT_LABEL[p.status]} {p.status === 'paid' || p.status === 'refunded' ? money(p.amount, p.currency) : ''}</span>
      {p.status === 'paid' && !asking && <button type="button" onClick={() => setAsking(true)} className={BTN_SECONDARY}>Refund</button>}
      {asking && <Confirm label={`Refund ${money(p.amount, p.currency)}?`} onYes={() => void refund()} onNo={() => setAsking(false)} busy={busy} />}
      {note && <span role="status" className="text-[13px] text-[#C42A14]">{note}</span>}
    </span>
  );
}

/** "Refund everyone" for a cancelled paid event, same two steps. */
export function RefundAll({ sessionId, paid, onChanged }: { sessionId: string; paid: number; onChanged: () => void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  if (paid === 0) return null;
  const go = async () => {
    setBusy(true);
    const r = await refundEveryone(sessionId).catch(() => 'Could not reach Cue. Try again.');
    setBusy(false); setAsking(false);
    setNote(typeof r === 'string' ? r : r.failed ? `Refunded ${r.refunded}. ${r.failed} did not go through; try those again.` : `Refunded ${r.refunded}.`);
    onChanged();
  };
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      {asking ? <Confirm label={`Refund all ${paid} paid tickets?`} onYes={() => void go()} onNo={() => setAsking(false)} busy={busy} />
        : <button type="button" onClick={() => setAsking(true)} className={BTN_SECONDARY}>Refund everyone</button>}
      {note && <span role="status" className="text-[13px] text-[#4A4E55]">{note}</span>}
    </span>
  );
}
