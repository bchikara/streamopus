'use client';

import { useId, useState } from 'react';
import { Check, Loader2, Pencil, X } from 'lucide-react';
import { confirmApproval, declineApproval, type Approval } from '@/lib/agent/api';
import { APPROVAL_STATUS, approvalView, changedEdits, confirmFailLine, type AccountRef } from '@/lib/agent/view';
import { BTN_PRIMARY_SM, BTN_SECONDARY, CHIP, INPUT } from '../ui';

/**
 * One action Ask Cue prepared that leaves Cue (a scheduled post, an approved
 * Publisher draft). Riverside's agents ("nothing goes out without your
 * sign-off") and Notion AI's review before accept: the card says what, where
 * (platform and account), when, and the YouTube privacy, shows the words, and
 * lets the person change the words or privacy before Approve. Only Approve and
 * Decline act; the token goes back with the person's click. Text from the
 * model is rendered as text, never HTML.
 */

export const whenFmt = (iso: string): string => new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

const PRIVACY = ['private', 'unlisted', 'public'] as const;

export function ApprovalCard({ approval, accounts, onChanged }: { approval: Approval; accounts: AccountRef[]; onChanged: () => void }) {
  const v = approvalView(approval, accounts, whenFmt);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<'approve' | 'decline' | null>(null);
  const [error, setError] = useState('');
  const uid = useId();
  const pending = approval.status === 'pending';
  const canAct = pending && Boolean(approval.token);

  const approve = async () => {
    if (!approval.token) return;
    setBusy('approve');
    setError('');
    const r = await confirmApproval(approval.id, approval.token, changedEdits(v, draft));
    setBusy(null);
    if (!r.ok) setError(confirmFailLine(r.status, r.message));
    else setEditing(false);
    onChanged();
  };
  const decline = async () => {
    setBusy('decline');
    setError('');
    const r = await declineApproval(approval.id);
    setBusy(null);
    if (!r.ok) setError(r.message);
    onChanged();
  };

  return (
    <article aria-labelledby={`${uid}-what`} data-testid="ask-cue-approval" data-status={approval.status} className="rounded-[16px] border-[1.5px] border-black bg-white p-3.5">
      <div className="flex items-start justify-between gap-2">
        <h4 id={`${uid}-what`} className="text-[15px] font-semibold">{v.what}</h4>
        <span className={CHIP}>{APPROVAL_STATUS[approval.status] ?? approval.status}</span>
      </div>
      <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-[14px]">
        <dt className="text-[#4A4E55]">Where</dt><dd className="min-w-0 break-words">{v.platform}: {v.account}</dd>
        <dt className="text-[#4A4E55]">When</dt><dd>{v.when}</dd>
        {v.privacy !== null && <><dt className="text-[#4A4E55]">Privacy</dt><dd className="capitalize">{draft.privacy ?? v.privacy}</dd></>}
      </dl>
      {editing ? (
        <div className="mt-3 space-y-2.5">
          {v.fields.map((f) => (
            <label key={f.key} className="block text-[13px] font-medium">{f.label}
              <textarea value={draft[f.key] ?? f.value} rows={f.key === 'title' ? 2 : 4} onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.value }))} className={`mt-1 ${INPUT}`} />
            </label>
          ))}
          {v.privacy !== null && (
            <label className="block text-[13px] font-medium">Privacy on YouTube
              <select value={draft.privacy ?? v.privacy} onChange={(e) => setDraft((d) => ({ ...d, privacy: e.target.value }))} className={`mt-1 ${INPUT}`}>
                {PRIVACY.map((p) => <option key={p} value={p}>{p[0].toUpperCase() + p.slice(1)}</option>)}
              </select>
              <span className="mt-1 block font-normal text-[#4A4E55]">Until YouTube approves Cue, uploads stay private whatever you pick.</span>
            </label>
          )}
        </div>
      ) : (
        <div className="mt-2 space-y-1.5">
          {v.fields.map((f) => (
            <div key={f.key}>
              <p className="text-[13px] text-[#4A4E55]">{f.label}</p>
              <p className="whitespace-pre-wrap break-words text-[14px]">{draft[f.key] ?? f.value}</p>
            </div>
          ))}
          {v.edited && <p className="text-[13px] text-[#4A4E55]">You changed the words before approving.</p>}
        </div>
      )}
      {approval.status === 'failed' && approval.result?.message && <p className="mt-2 text-[14px] text-[#B42318]">{approval.result.message}</p>}
      {error && <p role="alert" className="mt-2 text-[14px] text-[#B42318]">{error}</p>}
      {canAct && (
        <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
          {v.editable && !editing && <button type="button" onClick={() => setEditing(true)} className={BTN_SECONDARY}><Pencil size={14} aria-hidden /> Edit</button>}
          <button type="button" onClick={() => void decline()} disabled={busy !== null} className={BTN_SECONDARY} data-testid="ask-cue-decline">
            {busy === 'decline' ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <X size={14} aria-hidden />} Decline
          </button>
          <button type="button" onClick={() => void approve()} disabled={busy !== null} className={BTN_PRIMARY_SM} data-testid="ask-cue-approve">
            {busy === 'approve' ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Check size={14} aria-hidden />} {editing ? 'Approve with changes' : 'Approve'}
          </button>
        </div>
      )}
    </article>
  );
}
