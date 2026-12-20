'use client';

import { useState } from 'react';
import { Check, Loader2 } from 'lucide-react';
import { useApiData } from '@/lib/net/useApiData';
import {
  decide, loadApproval, reopen, requestApproval, withdraw,
  type ApprovalKind, type ApprovalPage, type ApprovalStatus, type ApprovalView, type Sent,
} from '@/lib/approvals/api';
import { BTN_PRIMARY_SM, BTN_SECONDARY, CHECKBOX, INPUT } from '../ui';
import { ApprovalBadge } from './ApprovalBadge';
import { LoadFailed } from '../states/LoadFailed';

/**
 * Approval of one export or take, where the work is (Frame.io's "Request
 * approval" on a version, Filestage's named reviewers with Approve / Request
 * changes and a note, Linear's state on the row). The maker picks people
 * from the workspace (Owner, Admin, Editor) and/or lets review link holders
 * decide; approvers answer in place; Approved locks the version and only an
 * owner or admin reopens it. Everything the caller may do comes from the
 * server; the panel only offers that.
 */

const SMALL = `${BTN_SECONDARY} !px-3 !py-1 !text-[13px]`;
const MAIN = `${BTN_PRIMARY_SM} !px-3 !py-1 !text-[13px]`;
const when = (iso: string | undefined) => (iso ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '');

/** One line that says where it stands, in words. */
export function summaryOf(a: ApprovalView): string {
  const who = (list: string[]) => (list.length <= 2 ? list.join(' and ') : `${list.slice(0, 2).join(', ')} and ${list.length - 2} more`);
  const waiting = a.approvers.filter((x) => x.decision === 'pending').map((x) => x.name);
  if (a.status === 'draft') return a.round > 0 ? 'Not in review (the request was withdrawn or reopened).' : 'Nobody has been asked to approve this yet.';
  if (a.status === 'approved') {
    const by = [...a.approvers.filter((x) => x.decision === 'approved').map((x) => x.name), ...a.links.filter((x) => x.decision === 'approved').map((x) => x.name)];
    return `Approved by ${who(by) || 'the reviewers'}. This version is locked.`;
  }
  if (a.status === 'changes_requested') return 'Changes were asked for. Fix them, export again, and ask again.';
  const parts = [waiting.length ? `waiting on ${who(waiting)}` : '', a.viaLink ? 'review link holders can decide' : ''].filter(Boolean);
  return `${a.requestedBy ? `${a.requestedBy.name} asked` : 'Asked'}${parts.length ? `; ${parts.join(', ')}` : ''}.`;
}

function Decisions({ a }: { a: ApprovalView }) {
  const rows = [
    ...a.approvers.map((x) => ({ key: `u${x.userId}`, name: x.name, decision: x.decision, note: x.note, at: x.at })),
    ...a.links.map((x, i) => ({ key: `l${i}`, name: `${x.name} (review link)`, decision: x.decision, note: x.note, at: x.at })),
  ];
  if (!rows.length) return null;
  const word = { pending: 'Waiting', approved: 'Approved', changes_requested: 'Asked for changes' } as const;
  return (
    <ul aria-label="Approvers" className="space-y-1.5 text-[13px]" data-testid="approval-decisions">
      {rows.map((r) => (
        <li key={r.key} className="leading-snug">
          <span className="font-medium">{r.name}</span> <span className="text-[#4A4E55]">· {word[r.decision]}{r.at ? ` · ${when(r.at)}` : ''}</span>
          {r.note && <span className="mt-0.5 block whitespace-pre-wrap rounded-[10px] bg-white px-2 py-1 text-[#2B2E33]">{r.note}</span>}
        </li>
      ))}
    </ul>
  );
}

/** A picked day means the end of that day, the asker's own time (Ziflow's and Filestage's step deadlines). */
export const dueFromDay = (day: string): string | null => (day ? new Date(`${day}T23:59:00`).toISOString() : null);

/**
 * The due date on the panel: a quiet chip while it is ahead, amber within a
 * day, red only once overdue and still waiting (alerts stay calm: red is for
 * a real problem).
 */
function DueChip({ a }: { a: ApprovalView }) {
  if (!a.dueAt || a.status === 'draft') return null;
  const at = new Date(a.dueAt);
  const soon = a.status === 'in_review' && at.getTime() - Date.now() < 86_400_000;
  const tone = a.overdue ? 'bg-[#FFE3DE] text-[#C42A14]' : soon ? 'bg-[#FFF1C7] text-black' : 'bg-white text-[#4A4E55]';
  const day = at.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  return <span data-testid="approval-due" data-overdue={a.overdue ? 'true' : undefined} className={`rounded-full px-2.5 py-0.5 text-[12px] font-medium ${tone}`}>{a.overdue ? `Overdue since ${day}` : `Due ${day}`}</span>;
}

function RequestForm({ page, busy, onSend, onCancel }: { page: ApprovalPage; busy: boolean; onSend: (approvers: string[], viaLink: boolean, note: string, dueAt: string | null) => void; onCancel: () => void }) {
  const [picked, setPicked] = useState<string[]>([]);
  const [viaLink, setViaLink] = useState(false);
  const [note, setNote] = useState('');
  const [day, setDay] = useState('');
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  const toggle = (id: string) => setPicked((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  return (
    <form className="space-y-2.5" aria-label="Request approval" onSubmit={(e) => { e.preventDefault(); onSend(picked, viaLink, note, dueFromDay(day)); }}>
      {page.candidates.length > 0
        ? (
          <fieldset className="space-y-1">
            <legend className="mb-1 text-[13px] font-semibold">Who approves</legend>
            {page.candidates.map((c) => (
              <label key={c.userId} className="flex items-center gap-2 text-[13px]">
                <input type="checkbox" checked={picked.includes(c.userId)} onChange={() => toggle(c.userId)} className={CHECKBOX} data-testid="approval-candidate" />
                {c.name} <span className="text-[#6B6F76]">{c.role === 'owner' ? 'Owner' : c.role === 'admin' ? 'Admin' : 'Editor'}</span>
              </label>
            ))}
          </fieldset>
        )
        : <p className="text-[13px] text-[#4A4E55]">Nobody else in this workspace can approve. Invite an editor in Settings, or let review link holders decide.</p>}
      <label className={`flex items-start gap-2 text-[13px] ${page.linkReady ? '' : 'text-[#6B6F76]'}`}>
        <input type="checkbox" checked={viaLink} disabled={!page.linkReady} onChange={(e) => setViaLink(e.target.checked)} className={`${CHECKBOX} mt-0.5`} data-testid="approval-via-link" />
        <span>People with a review link that allows comments can approve too{page.linkReady ? '' : ' (make one with Share for review first)'}.</span>
      </label>
      <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} rows={2} placeholder="A note for the approvers (optional)" className={`${INPUT} !py-2 !text-[13px]`} />
      <label className="flex flex-wrap items-center gap-2 text-[13px]">
        <span className="font-semibold">Due by</span>
        <input type="date" value={day} min={tomorrow} onChange={(e) => setDay(e.target.value)} className={`${INPUT} !w-auto !py-1 !text-[13px]`} data-testid="approval-due-input" />
        <span className="text-[#6B6F76]">Optional. Approvers get a reminder the day before.</span>
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy || (!picked.length && !viaLink)} className={MAIN} data-testid="approval-send">{busy && <Loader2 size={13} className="animate-spin" aria-hidden />} Send request</button>
        <button type="button" onClick={onCancel} className={SMALL}>Cancel</button>
      </div>
    </form>
  );
}

function DecideForm({ busy, onDecide }: { busy: boolean; onDecide: (approve: boolean, note: string) => void }) {
  const [note, setNote] = useState('');
  return (
    <div className="space-y-2" aria-label="Your decision" role="group">
      <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} rows={2} placeholder="A note (needed when you ask for changes)" className={`${INPUT} !py-2 !text-[13px]`} data-testid="approval-note" />
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={() => onDecide(true, note)} className={MAIN} data-testid="approval-approve"><Check size={13} aria-hidden /> Approve</button>
        <button type="button" disabled={busy || !note.trim()} onClick={() => onDecide(false, note)} className={SMALL} data-testid="approval-changes" title={note.trim() ? undefined : 'Write what needs to change first'}>Request changes</button>
      </div>
    </div>
  );
}

function useApprovalPage(kind: ApprovalKind, id: string, onStatus?: (s: ApprovalStatus) => void) {
  const q = useApiData<ApprovalPage>(`approval:${kind}:${id}`, () => loadApproval(kind, id));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const run = async (p: Promise<Sent>): Promise<boolean> => {
    setBusy(true); setProblem('');
    const r = await p;
    setBusy(false);
    if (!r.ok) { setProblem(r.message); return false; }
    q.setData(r.page);
    onStatus?.(r.page.approval.status);
    return true;
  };
  return { q, busy, problem, run };
}

interface PanelProps { kind: ApprovalKind; id: string; onStatus?: (s: ApprovalStatus) => void; className?: string }

export function ApprovalPanel({ kind, id, onStatus, className = '' }: PanelProps) {
  const { q, busy, problem, run } = useApprovalPage(kind, id, onStatus);
  const [asking, setAsking] = useState(false);
  const page = q.data;
  if (!page) {
    return q.error
      ? <LoadFailed compact className={className} error={q.error} what="the approval" onRetry={q.retry} />
      : <div className={`h-10 animate-pulse rounded-[12px] bg-[#F6F7F8] ${className}`} aria-busy="true" aria-label="Loading the approval" />;
  }
  const a = page.approval;
  const send = (approvers: string[], viaLink: boolean, note: string, dueAt: string | null) => void run(requestApproval(kind, id, { approvers, viaLink, note, dueAt })).then((done) => { if (done) setAsking(false); });
  return (
    <section aria-label="Approval" data-testid="approval-panel" data-status={a.status} className={`space-y-2.5 rounded-[14px] bg-[#F6F7F8] px-3 py-2.5 ${className}`}>
      <div className="flex flex-wrap items-center gap-2">
        <ApprovalBadge status={a.status} />
        <DueChip a={a} />
        <p className="min-w-0 flex-1 text-[13px] leading-snug text-[#2B2E33]" data-testid="approval-summary">{summaryOf(a)}</p>
        {page.can.request && !asking && <button type="button" onClick={() => setAsking(true)} className={SMALL} data-testid="approval-request">{a.round > 0 ? 'Ask again' : 'Request approval'}</button>}
        {page.can.withdraw && <button type="button" disabled={busy} onClick={() => void run(withdraw(kind, id))} className={SMALL}>Withdraw</button>}
        {page.can.reopen && <button type="button" disabled={busy} onClick={() => void run(reopen(kind, id, ''))} className={SMALL} data-testid="approval-reopen">Reopen</button>}
      </div>
      {a.note && a.status !== 'draft' && <p className="whitespace-pre-wrap text-[13px] text-[#4A4E55]">“{a.note}”</p>}
      <Decisions a={a} />
      {asking && <RequestForm page={page} busy={busy} onSend={send} onCancel={() => setAsking(false)} />}
      {page.can.decide && <DecideForm busy={busy} onDecide={(yes, note) => void run(decide(kind, id, yes ? 'approved' : 'changes_requested', note))} />}
      {problem && <p role="status" className="text-[13px] text-black" data-testid="approval-problem">{problem}</p>}
    </section>
  );
}
