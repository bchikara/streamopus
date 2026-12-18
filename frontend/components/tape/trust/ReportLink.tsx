'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Flag } from 'lucide-react';
import { Modal } from '@/components/cue/Modal';
import { REPORT_REASONS, sendReport, type ReportReason, type ReportTarget } from '@/lib/trust/trustApi';
import { BTN_PRIMARY, BTN_SECONDARY, FOCUS, INPUT, RADIO } from '../ui';

/**
 * The Report link on public pages (watch and replay, registration, review
 * links). YouTube's, Vimeo's and Loom's pattern: a quiet text link at the
 * edge of the page, never a red button over the content; it opens a small
 * dialog that asks for a reason first and details second, with the email
 * optional. Copyright is not handled here: like YouTube, it hands off to the
 * legal form (/dmca), which asks for what the law needs. The dialog ends on a
 * thank-you, not a toast that vanishes before it is read. States: idle,
 * sending, sent, failed (said in place, with the form kept).
 */

type Phase = { kind: 'form' } | { kind: 'sending' } | { kind: 'sent'; message: string } | { kind: 'failed'; message: string; field?: string };

function ReasonList({ reason, onPick }: { reason: ReportReason | null; onPick: (r: ReportReason) => void }) {
  return (
    <fieldset className="space-y-2">
      <legend className="mb-2 text-[14px] font-semibold">What is wrong with it?</legend>
      {REPORT_REASONS.map((r) => (
        <label key={r.id} className={`flex cursor-pointer items-start gap-3 rounded-[14px] border-[1.5px] px-3 py-2.5 ${reason === r.id ? 'border-black bg-[#F6F7F8]' : 'border-[#E3E5E8] bg-white hover:border-black'}`}>
          <input type="radio" name="report-reason" value={r.id} checked={reason === r.id} onChange={() => onPick(r.id)} className={`${RADIO} mt-1`} />
          <span><span className="block text-[15px] font-medium">{r.label}</span><span className="block text-[13px] text-[#4A4E55]">{r.hint}</span></span>
        </label>
      ))}
    </fieldset>
  );
}

function ReportForm({ target, onClose }: { target: ReportTarget; onClose: () => void }) {
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [details, setDetails] = useState('');
  const [email, setEmail] = useState('');
  const [phase, setPhase] = useState<Phase>({ kind: 'form' });

  if (phase.kind === 'sent') {
    return (
      <div role="status" className="space-y-4">
        <p className="text-[16px]">{phase.message}</p>
        <p className="text-[14px] text-[#4A4E55]">We do not tell the owner who sent a report.</p>
        <div className="flex justify-end"><button type="button" className={BTN_PRIMARY} onClick={onClose}>Done</button></div>
      </div>
    );
  }
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason || reason === 'copyright') return;
    setPhase({ kind: 'sending' });
    const r = await sendReport({ target, reason, details, email });
    setPhase(r.ok ? { kind: 'sent', message: r.message } : { kind: 'failed', message: r.message, field: r.field });
  };
  const pageUrl = typeof window === 'undefined' ? '' : window.location.href;
  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-4" noValidate>
      <ReasonList reason={reason} onPick={(r) => { setReason(r); if (phase.kind === 'failed') setPhase({ kind: 'form' }); }} />
      {reason === 'copyright' ? (
        <p className="rounded-[14px] bg-[#F6F7F8] p-3 text-[14px]">
          Copyright reports need a few details the law asks for.{' '}
          <Link href={`/dmca?url=${encodeURIComponent(pageUrl)}`} className={`font-semibold underline ${FOCUS}`}>Open the copyright form</Link>
        </p>
      ) : (
        <>
          <label className="block text-[14px] font-semibold">Details{reason === 'other' ? '' : ' (optional)'}
            <textarea value={details} onChange={(e) => setDetails(e.target.value)} maxLength={2000} rows={3} className={`${INPUT} mt-1 font-normal`} placeholder="What should we look at? A time in the video helps." aria-invalid={phase.kind === 'failed' && phase.field === 'details'} />
          </label>
          <label className="block text-[14px] font-semibold">Your email (optional)
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={254} className={`${INPUT} mt-1 font-normal`} placeholder="So we can follow up" aria-invalid={phase.kind === 'failed' && phase.field === 'email'} />
          </label>
        </>
      )}
      {phase.kind === 'failed' && <p role="alert" className="text-[14px] text-[#C42A14]">{phase.message}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" className={BTN_SECONDARY} onClick={onClose}>Cancel</button>
        {reason !== 'copyright' && <button type="submit" className={BTN_PRIMARY} disabled={!reason || phase.kind === 'sending'}>{phase.kind === 'sending' ? 'Sending' : 'Send report'}</button>}
      </div>
    </form>
  );
}

export function ReportLink({ target, className = '' }: { target: ReportTarget; className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={`inline-flex items-center gap-1.5 text-[13px] text-[#4A4E55] underline-offset-2 hover:text-black hover:underline ${FOCUS} ${className}`}>
        <Flag size={13} aria-hidden /> Report
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title="Report this" description="Our team reviews every report. Reports are confidential.">
        {open && <ReportForm target={target} onClose={() => setOpen(false)} />}
      </Modal>
    </>
  );
}
