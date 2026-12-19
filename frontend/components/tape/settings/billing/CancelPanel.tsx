'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { BTN_EQUAL_SM, BTN_PRIMARY_SM, BTN_SECONDARY, INPUT } from '../../ui';
import { CANCEL_REASONS, cancelPlan, day, reactivatePlan, type BillingSummary } from './billingApi';

/**
 * Cancel and reactivate, in place on the plan card. Netflix and Spotify: one
 * confirm that states the end date and what happens next, the plan keeps
 * running to the date already paid for, and one click brings it back. Basecamp:
 * say plainly that the work stays and can be downloaded. Deliberately absent:
 * retention offers, a chat to get through, more than one optional question, a
 * full-screen modal. The Cancel button is the same size and weight as Upgrade.
 *
 * States: offered (button) -> confirming (inline panel, optional why) ->
 * working -> ended-at-date (with Reactivate) -> reactivated (back to offered);
 * a failure is one calm line and the panel stays.
 */

const DOWNLOAD = '/dashboard/settings?s=privacy#download-content';

interface Props {
  billing: BillingSummary;
  planName: string;
  /** Opened from the email's "Cancel the plan" link (?do=cancel). */
  startOpen?: boolean;
  onChanged: (b: BillingSummary) => void;
}

export function CancelButton({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  return <button type="button" className={BTN_EQUAL_SM} onClick={onClick} disabled={disabled}>Cancel plan</button>;
}

function Confirm({ planName, ends, busy, onConfirm, onKeep }: { planName: string; ends: string; busy: boolean; onConfirm: (reason: string) => void; onKeep: () => void }) {
  const [reason, setReason] = useState('');
  const first = useRef<HTMLHeadingElement>(null);
  useEffect(() => { first.current?.focus(); }, []);
  return (
    <section aria-labelledby="cancel-title" className="mx-4 mb-4 rounded-[16px] border-[1.5px] border-black bg-white p-4">
      <h3 id="cancel-title" ref={first} tabIndex={-1} className="text-[16px] font-semibold outline-none">Cancel your {planName} plan?</h3>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-[14px] text-[#4A4E55]">
        <li>It keeps working until {ends}. You will not be charged again.</li>
        <li>Then your account becomes read-only: no new recording, going live, exports or publishing until you choose a plan again. Everything you made stays, and you can <Link href={DOWNLOAD} className="font-medium text-black underline underline-offset-2">download all of it</Link> at any time.</li>
        <li>You can reactivate with one click until {ends}.</li>
      </ul>
      <label className="mt-4 block text-[14px] font-medium" htmlFor="cancel-why">Why are you leaving? <span className="font-normal text-[#6B6F76]">(optional)</span></label>
      <select id="cancel-why" className={`${INPUT} mt-1.5 max-w-[360px]`} value={reason} onChange={(e) => setReason(e.target.value)}>
        <option value="">Rather not say</option>
        {CANCEL_REASONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
      </select>
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" className={BTN_PRIMARY_SM} disabled={busy} aria-busy={busy} onClick={() => onConfirm(reason)}>{busy ? 'Cancelling…' : 'Cancel my plan'}</button>
        <button type="button" className={BTN_SECONDARY} disabled={busy} onClick={onKeep}>Keep my plan</button>
      </div>
    </section>
  );
}

function Ended({ ends, busy, onReactivate }: { ends: string; busy: boolean; onReactivate: () => void }) {
  return (
    <section aria-label="Plan ending" className="mx-4 mb-4 rounded-[16px] bg-[#F6F7F8] p-4">
      <p role="status" className="text-[15px] font-semibold">Your plan ends on {ends}. You will not be charged again.</p>
      <p className="mt-1 text-[14px] text-[#4A4E55]">
        Everything you made stays in your account after that. <Link href={DOWNLOAD} className="font-medium text-black underline underline-offset-2">Download all my content</Link> whenever you like.
      </p>
      <button type="button" className={`${BTN_PRIMARY_SM} mt-3`} disabled={busy} aria-busy={busy} onClick={onReactivate}>{busy ? 'Reactivating…' : 'Reactivate my plan'}</button>
    </section>
  );
}

/** The cancel / reactivate step under the plan row; renders nothing when there is no live subscription. */
export function CancelPanel({ billing, planName, startOpen, onChanged, open, setOpen }: Props & { open: boolean; setOpen: (v: boolean) => void }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const sub = billing.subscription;
  const live = sub?.status === 'active' || sub?.status === 'trialing' || sub?.status === 'past_due';
  useEffect(() => { if (startOpen && live && !sub?.cancelAtPeriodEnd) setOpen(true); }, [startOpen, live, sub?.cancelAtPeriodEnd, setOpen]);
  if (!live || !billing.configured) return null;
  const ends = day(sub?.status === 'trialing' ? sub.trialEnd : sub?.currentPeriodEnd) || 'the end of this period';
  const run = async (fn: () => ReturnType<typeof cancelPlan>) => {
    setBusy(true); setProblem(null);
    const r = await fn();
    setBusy(false);
    if (r.ok) { setOpen(false); onChanged(r.billing); } else setProblem(r.message);
  };
  return (
    <>
      {sub?.cancelAtPeriodEnd
        ? <Ended ends={ends} busy={busy} onReactivate={() => void run(reactivatePlan)} />
        : open && <Confirm planName={planName} ends={ends} busy={busy} onConfirm={(reason) => void run(() => cancelPlan(reason || undefined))} onKeep={() => setOpen(false)} />}
      {problem && <p role="status" className="px-5 pb-3 text-[14px] text-black">{problem}</p>}
    </>
  );
}
