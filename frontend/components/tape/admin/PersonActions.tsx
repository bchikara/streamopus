'use client';

import { useState } from 'react';
import { personAction, type UserDetail } from '@/lib/admin/adminApi';
import { INPUT, SEGMENT, SEGMENTED } from '../ui';
import { NoteAction } from './NoteAction';
import { markViewAs } from './ViewAsBanner';

/**
 * What staff can do to one account (all server-checked and audit-logged):
 * suspend or unsuspend, resend verification, sign out everywhere, change or
 * comp the plan through the billing code, refund in Stripe (test mode until
 * live keys), and view as the person (read only, 15 minutes).
 */

type Run = (what: Parameters<typeof personAction>[1], body?: Record<string, unknown>) => Promise<{ ok: boolean; message?: string }>;

function PlanAction({ u, run }: { u: UserDetail; run: Run }) {
  const [mode, setMode] = useState<'comp' | 'subscription' | 'end-comp'>(u.plan.subscription ? 'subscription' : 'comp');
  const [plan, setPlan] = useState('pro');
  const [interval, setInterval] = useState('month');
  const [days, setDays] = useState('30');
  const extra = (
    <div className="flex flex-wrap items-center gap-2">
      <div role="radiogroup" aria-label="How" className={SEGMENTED}>
        {(['comp', 'subscription', 'end-comp'] as const).map((m) => <button key={m} type="button" role="radio" aria-checked={mode === m} className={SEGMENT} onClick={() => setMode(m)}>{m === 'comp' ? 'Comp' : m === 'subscription' ? 'Change subscription' : 'End comp'}</button>)}
      </div>
      {mode !== 'end-comp' && <select aria-label="Plan" value={plan} onChange={(e) => setPlan(e.target.value)} className={`${INPUT} w-auto`}><option value="creator">Creator</option><option value="pro">Pro</option><option value="business">Business</option></select>}
      {mode === 'subscription' && <select aria-label="Interval" value={interval} onChange={(e) => setInterval(e.target.value)} className={`${INPUT} w-auto`}><option value="month">Monthly</option><option value="year">Yearly</option></select>}
      {mode === 'comp' && <label className="flex items-center gap-2 text-[14px]">Days <input aria-label="Days" value={days} onChange={(e) => setDays(e.target.value)} inputMode="numeric" className={`${INPUT} w-20`} /></label>}
    </div>
  );
  return <NoteAction label="Change plan" extra={extra} onRun={(note) => run('plan', { mode, plan, interval, days: Number(days), note })} />;
}

export function PersonActions({ u, isStaff, onChanged }: { u: UserDetail; isStaff: boolean; onChanged: () => void }) {
  const [refund, setRefund] = useState('');
  const id = u.account.id;
  const run: Run = async (what, body = {}) => {
    const r = await personAction(id, what, body);
    if (r.ok) onChanged();
    return r.ok ? { ok: true } : { ok: false, message: r.message };
  };
  if (isStaff) return <p className="text-[14px] text-[#4A4E55]">This is a staff account. It cannot be changed from the console.</p>;
  const viewAs = async (note: string) => {
    const r = await personAction(id, 'view-as', { note });
    if (!r.ok) return { ok: false, message: r.message };
    markViewAs();
    window.location.assign('/dashboard');
    return { ok: true };
  };
  return (
    <div className="flex flex-wrap items-start gap-2">
      {u.account.suspension
        ? <NoteAction label="Unsuspend" onRun={(note) => run('unsuspend', { note })} needNote={false} />
        : <NoteAction label="Suspend" danger onRun={(note) => run('suspend', { reason: 'other', note })} />}
      {!u.account.emailVerified && <NoteAction label="Resend verification" needNote={false} onRun={() => run('resend-verification')} />}
      <NoteAction label="Sign out everywhere" needNote={false} onRun={(note) => run('sign-out-everywhere', { note })} />
      {/* Locked out of two-step (lost phone and codes): only after support checked who they are; the note says how. Audited, emailed. */}
      {u.account.twoStep && <NoteAction label="Reset two-step sign-in" danger onRun={(note) => run('reset-two-step', { note })} />}
      <PlanAction u={u} run={run} />
      <NoteAction label="Refund last charge" danger
        extra={<input aria-label="Amount in cents" value={refund} onChange={(e) => setRefund(e.target.value)} inputMode="numeric" placeholder="Amount in cents (empty = full)" className={INPUT} />}
        onRun={(note) => run('refund', { note, ...(refund.trim() ? { amount: Number(refund) } : {}) })} />
      <NoteAction label="View as user" confirm="Start read-only view" needNote={false} onRun={viewAs} />
    </div>
  );
}
