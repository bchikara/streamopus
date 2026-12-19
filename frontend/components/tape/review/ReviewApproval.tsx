'use client';

import { useState } from 'react';
import { Check, Loader2 } from 'lucide-react';
import type { LinkApproval } from '@/lib/approvals/api';
import { decideOnLink, isFailure } from '@/lib/review/api';
import { ApprovalBadge } from '../approvals/ApprovalBadge';
import { BTN_PRIMARY_SM, BTN_SECONDARY, INPUT } from '../ui';

/**
 * Approval on the public review page (Frame.io's and Filestage's reviewer
 * view: the status at the top of the comments, Approve or Request changes
 * with a note, no account needed). Shown only when someone asked; the
 * buttons only when the maker let link holders decide and this link allows
 * comments. A reviewer without an account signs with the same name as their
 * comments.
 */

interface Props { token: string; reviewerKey: string | null; name: string; approval: LinkApproval; onChange: (a: LinkApproval) => void }

function Decided({ a }: { a: LinkApproval }) {
  if (!a.decisions.length) return null;
  return (
    <ul className="space-y-1 text-[13px]">
      {a.decisions.map((d, i) => (
        <li key={`${d.name}-${i}`}><span className="font-medium">{d.name}</span> <span className="text-[#4A4E55]">· {d.decision === 'approved' ? 'Approved' : 'Asked for changes'}</span>{d.note && <span className="block whitespace-pre-wrap text-[#2B2E33]">{d.note}</span>}</li>
      ))}
    </ul>
  );
}

export function ReviewApproval({ token, reviewerKey, name, approval: a, onChange }: Props) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const send = async (decision: 'approved' | 'changes_requested') => {
    if (!name.trim()) { setProblem('Add your name first (in the comment box).'); return; }
    setBusy(true); setProblem('');
    const r = await decideOnLink(token, reviewerKey, name.trim(), decision, note);
    setBusy(false);
    if (isFailure(r)) { setProblem(r.error); return; }
    setNote('');
    onChange(r);
  };
  return (
    <section aria-label="Approval" data-testid="review-approval" data-status={a.status} className="space-y-2.5 rounded-[14px] bg-[#F6F7F8] px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <ApprovalBadge status={a.status} />
        <p className="min-w-0 flex-1 text-[13px] text-[#2B2E33]">{a.requestedBy ? `${a.requestedBy} asked for approval.` : 'Approval was asked for.'}{a.mine ? ` You ${a.mine === 'approved' ? 'approved' : 'asked for changes'}.` : ''}</p>
      </div>
      {a.note && <p className="whitespace-pre-wrap text-[13px] text-[#4A4E55]">“{a.note}”</p>}
      <Decided a={a} />
      {a.canDecide && (
        <div className="space-y-2">
          <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} rows={2} placeholder="A note (needed when you ask for changes)" className={`${INPUT} !py-2 !text-[13px]`} data-testid="review-approval-note" />
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={() => void send('approved')} className={`${BTN_PRIMARY_SM} !px-3 !py-1 !text-[13px]`} data-testid="review-approve">{busy ? <Loader2 size={13} className="animate-spin" aria-hidden /> : <Check size={13} aria-hidden />} Approve</button>
            <button type="button" disabled={busy || !note.trim()} onClick={() => void send('changes_requested')} className={`${BTN_SECONDARY} !px-3 !py-1 !text-[13px]`} data-testid="review-changes">Request changes</button>
          </div>
        </div>
      )}
      {problem && <p role="status" className="text-[13px] text-black">{problem}</p>}
    </section>
  );
}
