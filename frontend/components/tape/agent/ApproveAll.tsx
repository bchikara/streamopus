'use client';

import { useState } from 'react';
import { CheckCheck, Loader2 } from 'lucide-react';
import { confirmApproval, type Approval } from '@/lib/agent/api';
import { approvalView, confirmFailLine, type AccountRef } from '@/lib/agent/view';
import { BTN_PRIMARY_SM, BTN_SECONDARY, CHECKBOX, LIST_CARD } from '../ui';
import { whenFmt } from './ApprovalCard';

/**
 * Approve a group in one go, after a review list (docs/AGENT_FLOW_AUDIT.md:
 * "approving N items costs N clicks"; Gmail's and Linear's select-then-act).
 * The list names each one (platform, account, when, first words); the
 * person can untick any; one press approves the ticked ones one after
 * another, each with its own token, and says which did not go through.
 */

export function ApproveAll({ approvals, accounts, onChanged }: { approvals: Approval[]; accounts: AccountRef[]; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [notes, setNotes] = useState<string[]>([]);
  if (approvals.length < 2) return null;
  const picked = approvals.filter((a) => !skip.has(a.id));

  const run = async () => {
    setBusy(true);
    const failed: string[] = [];
    for (const a of picked) {
      if (!a.token) continue;
      const r = await confirmApproval(a.id, a.token);
      if (!r.ok) failed.push(`${approvalView(a, accounts, whenFmt).what}: ${confirmFailLine(r.status, r.message)}`);
    }
    setBusy(false);
    setNotes(failed);
    if (!failed.length) setOpen(false);
    onChanged();
  };

  if (!open) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-[16px] bg-[#F6F7F8] px-3.5 py-2.5">
        <p className="text-[14px]">{approvals.length} actions wait for you.</p>
        <button type="button" onClick={() => { setOpen(true); setNotes([]); }} className={BTN_SECONDARY} data-testid="ask-cue-review-all"><CheckCheck size={15} aria-hidden /> Review all</button>
      </div>
    );
  }
  return (
    <section aria-label="Approve several" className="rounded-[16px] bg-[#F6F7F8] p-3">
      <p className="px-1 text-[14px] font-medium">Untick any you do not want, then approve the rest.</p>
      <ul className={`mt-2 ${LIST_CARD}`}>
        {approvals.map((a) => {
          const v = approvalView(a, accounts, whenFmt);
          const first = v.fields[0]?.value ?? '';
          return (
            <li key={a.id} className="px-3 py-2.5">
              <label className="flex items-start gap-2.5">
                <input type="checkbox" checked={!skip.has(a.id)} onChange={(e) => setSkip((s) => { const n = new Set(s); if (e.target.checked) n.delete(a.id); else n.add(a.id); return n; })} className={`mt-1 ${CHECKBOX}`} />
                <span className="min-w-0 text-[14px]">
                  <span className="block font-medium">{v.platform}: {v.account}</span>
                  <span className="block text-[#4A4E55]">{v.when}{v.privacy ? `, ${v.privacy}` : ''}</span>
                  {first && <span className="block truncate">{first}</span>}
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      {notes.length > 0 && <ul role="alert" className="mt-2 space-y-1 text-[14px] text-[#B42318]">{notes.map((n) => <li key={n}>{n}</li>)}</ul>}
      <div className="mt-3 flex justify-end gap-2">
        <button type="button" onClick={() => setOpen(false)} disabled={busy} className={BTN_SECONDARY}>Cancel</button>
        <button type="button" onClick={() => void run()} disabled={busy || picked.length === 0} className={BTN_PRIMARY_SM} data-testid="ask-cue-approve-all">
          {busy && <Loader2 size={14} className="animate-spin" aria-hidden />} Approve {picked.length}
        </button>
      </div>
    </section>
  );
}
