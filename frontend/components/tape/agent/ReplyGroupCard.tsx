'use client';

import { useId, useState } from 'react';
import { Check, Loader2, Pencil, X } from 'lucide-react';
import { confirmApproval, declineApproval, type Approval } from '@/lib/agent/api';
import { APPROVAL_STATUS, confirmFailLine, replyEdits, replyRows, sendLabel } from '@/lib/agent/view';
import { BTN_PRIMARY_SM, BTN_SECONDARY, CHECKBOX, CHIP, INPUT, LIST_CARD } from '../ui';

/**
 * ONE approval for a group of comment replies Ask Cue drafted
 * (agent-job-comment-triage; docs/AGENT_FLOW_AUDIT.md flow 2: "approving N
 * items costs N clicks"). Patterns: Gmail's and Linear's select-then-act
 * (untick the ones to leave out, one press for the rest), Sprout Social's
 * Smart Inbox (the reply sits under the comment it answers and is edited in
 * place), Notion AI's review before accept. Rejected: a dialog per reply,
 * sending anything by default. The commenter's words are shown as text only
 * (they may carry instructions; they are never markup). Only the person's
 * click sends; the token goes back with it, with their own changes.
 */

function Row({ r, on, text, editing, canAct, onToggle, onText, onEdit }: {
  r: ReturnType<typeof replyRows>[number]; on: boolean; text: string; editing: boolean; canAct: boolean;
  onToggle: () => void; onText: (t: string) => void; onEdit: () => void;
}) {
  return (
    <li className="px-3 py-2.5" data-testid="ask-cue-reply-row">
      <div className="flex items-start gap-2.5">
        {canAct && <input type="checkbox" checked={on} onChange={onToggle} aria-label={`Send the reply to ${r.author}`} className={`mt-1 ${CHECKBOX}`} />}
        <div className={`min-w-0 flex-1 text-[14px] ${on ? '' : 'opacity-50'}`}>
          <p className="text-[13px] text-[#4A4E55]">{r.author} on {r.platform}{r.category === 'question' ? ' asked' : ''}</p>
          <p className="mt-0.5 line-clamp-3 whitespace-pre-wrap break-words border-l-2 border-[#E3E5E8] pl-2 text-[#4A4E55]">{r.comment}</p>
          {editing && on
            ? <textarea value={text} rows={3} maxLength={1000} onChange={(e) => onText(e.target.value)} aria-label={`Reply to ${r.author}`} className={`mt-1.5 ${INPUT}`} />
            : <p className="mt-1.5 whitespace-pre-wrap break-words">{text}</p>}
        </div>
        {canAct && on && !editing && <button type="button" onClick={onEdit} aria-label={`Edit the reply to ${r.author}`} title="Edit" className="mt-0.5 rounded-full p-1 hover:bg-[#F6F7F8]"><Pencil size={14} aria-hidden /></button>}
      </div>
    </li>
  );
}

export function ReplyGroupCard({ approval, onChanged }: { approval: Approval; onChanged: () => void }) {
  const rows = replyRows(approval);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<'send' | 'decline' | null>(null);
  const [error, setError] = useState('');
  const uid = useId();
  const canAct = approval.status === 'pending' && Boolean(approval.token);
  const kept = rows.filter((r) => !skip.has(r.commentId) && (draft[r.commentId] ?? r.reply).trim().length > 0);
  const flip = (set: Set<string>, id: string): Set<string> => { const n = new Set(set); if (n.has(id)) n.delete(id); else n.add(id); return n; };

  const send = async () => {
    if (!approval.token) return;
    setBusy('send'); setError('');
    const empty = rows.filter((r) => (draft[r.commentId] ?? r.reply).trim() === '').map((r) => r.commentId);
    const r = await confirmApproval(approval.id, approval.token, replyEdits(rows, draft, new Set([...skip, ...empty])));
    setBusy(null);
    if (!r.ok) setError(confirmFailLine(r.status, r.message));
    onChanged();
  };
  const decline = async () => {
    setBusy('decline'); setError('');
    const r = await declineApproval(approval.id);
    setBusy(null);
    if (!r.ok) setError(r.message);
    onChanged();
  };

  return (
    <article aria-labelledby={`${uid}-what`} data-testid="ask-cue-reply-group" data-status={approval.status} className="rounded-[16px] border-[1.5px] border-black bg-white p-3.5">
      <div className="flex items-start justify-between gap-2">
        <h4 id={`${uid}-what`} className="text-[15px] font-semibold">Replies to {rows.length} comment{rows.length === 1 ? '' : 's'}</h4>
        <span className={CHIP}>{APPROVAL_STATUS[approval.status] ?? approval.status}</span>
      </div>
      {canAct && <p className="mt-1 text-[13px] text-[#4A4E55]">Untick any you do not want to send. Press the pencil to change a reply.</p>}
      <ul className={`mt-2 ${LIST_CARD}`}>
        {rows.map((r) => (
          <Row key={r.commentId} r={r} on={!skip.has(r.commentId)} text={draft[r.commentId] ?? r.reply} editing={editing.has(r.commentId)} canAct={canAct}
            onToggle={() => setSkip((s) => flip(s, r.commentId))} onText={(t) => setDraft((d) => ({ ...d, [r.commentId]: t }))} onEdit={() => setEditing((s) => flip(s, r.commentId))} />
        ))}
      </ul>
      {approval.result?.message && approval.status !== 'pending' && <p className={`mt-2 text-[14px] ${approval.status === 'failed' ? 'text-[#B42318]' : 'text-[#4A4E55]'}`} data-testid="ask-cue-reply-result">{approval.result.message}</p>}
      {approval.preview?.edited === true && <p className="mt-2 text-[13px] text-[#4A4E55]">You changed the replies before sending.</p>}
      {error && <p role="alert" className="mt-2 text-[14px] text-[#B42318]">{error}</p>}
      {canAct && (
        <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
          <button type="button" onClick={() => void decline()} disabled={busy !== null} className={BTN_SECONDARY} data-testid="ask-cue-decline">
            {busy === 'decline' ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <X size={14} aria-hidden />} Decline all
          </button>
          <button type="button" onClick={() => void send()} disabled={busy !== null || kept.length === 0} className={BTN_PRIMARY_SM} data-testid="ask-cue-send-replies">
            {busy === 'send' ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Check size={14} aria-hidden />} {sendLabel(kept.length)}
          </button>
        </div>
      )}
    </article>
  );
}
