'use client';

import { useState } from 'react';
import { Check, Loader2, X } from 'lucide-react';
import { Modal } from '@/components/cue/Modal';
import { BTN_PRIMARY, BTN_PRIMARY_SM, BTN_SECONDARY, CHECKBOX, FOCUS } from '../ui';
import { sendReply, type InboxComment } from '@/lib/engage/engageApi';
import { platformName } from '@/lib/engage/platforms';
import { platformsLine, replyText, resultLine, sendAll, sendable, type ItemResult } from '@/lib/engage/bulk';

/**
 * Send several drafted replies at once (tracker ux-bulk-quick-wins).
 * Patterns: Gmail and Linear bulk select (a checkbox per row, "select all
 * shown" at the top, the action names its count), and Frame.io's "Approve
 * all" which shows what will be approved before it happens. Sending is public
 * and cannot be taken back, so "Approve all shown" opens a review with the
 * count, the platforms and every reply first; "Send selected" acts on rows
 * the person ticked one by one. Each reply still goes through the one-reply
 * send (plan check, hourly limit, exactly-once claim), one after another,
 * and each row reports its own result. A comment with no reply written is
 * never sendable. Rejected: autopilot-style silent sending, and one summary
 * that hides which replies failed.
 */

type Run = { done: number; total: number; results: ItemResult[]; running: boolean };

function Results({ run, onClose }: { run: Run; onClose: () => void }) {
  return (
    <div data-testid="bulk-results" className="rounded-[16px] border-[1.5px] border-black bg-white p-4">
      <div className="flex items-center justify-between gap-2">
        <p role="status" className="text-[15px] font-medium">{run.running ? `Sending ${Math.min(run.done + 1, run.total)} of ${run.total}…` : resultLine(run.results)}</p>
        {!run.running && <button type="button" onClick={onClose} aria-label="Close the results" className={`grid h-8 w-8 place-items-center rounded-full hover:bg-[#F6F7F8] ${FOCUS}`}><X size={16} aria-hidden /></button>}
      </div>
      <ul className="mt-2 max-h-[200px] space-y-1 overflow-y-auto text-[14px]">
        {run.results.map((r) => (
          <li key={r.id} data-testid="bulk-result" data-state={r.state} className="flex items-start gap-2">
            {r.state === 'sent' ? <Check size={15} className="mt-0.5 shrink-0" aria-hidden /> : <X size={15} className="mt-0.5 shrink-0 text-[#C42A14]" aria-hidden />}
            <span><span className="font-medium">{r.author}</span>{' · '}{r.state === 'sent' ? 'Sent' : <span className="text-[#C42A14]">{r.message}</span>}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function BulkReplies({ list, selected, setSelected, edited, onFinished }: {
  list: InboxComment[]; selected: string[]; setSelected: (ids: string[]) => void;
  edited: Readonly<Record<string, string>>;
  /** After a run: the ids that were sent leave the list. */
  onFinished: (sent: string[]) => void;
}) {
  const ready = list.filter((c) => sendable(c, edited));
  const picked = ready.filter((c) => selected.includes(c.id));
  const [review, setReview] = useState(false);
  const [run, setRun] = useState<Run | null>(null);
  const all = ready.length > 0 && picked.length === ready.length;

  const go = async (items: InboxComment[]) => {
    setReview(false);
    const total = items.length;
    setRun({ done: 0, total, results: [], running: true });
    const results = await sendAll(
      items.map((c) => ({ id: c.id, author: c.author, text: replyText(c, edited) })),
      async (id, text) => { const r = await sendReply(id, text); return r.ok ? { ok: true } : { ok: false, message: r.message, code: r.code }; },
      (r) => setRun((x) => (x ? { ...x, done: x.done + 1, results: [...x.results, r] } : x)),
    );
    setRun({ done: total, total, results, running: false });
    setSelected([]);
    onFinished(results.filter((r) => r.state === 'sent').map((r) => r.id));
  };

  if (!ready.length && !run) return null;
  const busy = Boolean(run?.running);
  return (
    <div className="space-y-3">
      {ready.length > 0 && (
        <div data-testid="bulk-bar" className="flex flex-wrap items-center gap-2 rounded-[16px] bg-[#F6F7F8] px-4 py-2.5">
          <label className="flex items-center gap-2 text-[14px]">
            <input type="checkbox" className={CHECKBOX} checked={all} disabled={busy} onChange={() => setSelected(all ? [] : ready.map((c) => c.id))} data-testid="bulk-select-all" />
            {picked.length ? `${picked.length} selected` : `Select all ${ready.length} with a reply ready`}
          </label>
          <span className="ml-auto flex flex-wrap gap-2">
            {picked.length > 0
              ? <button type="button" disabled={busy} onClick={() => { void go(picked); }} className={BTN_PRIMARY_SM} data-testid="bulk-send-selected">Send selected ({picked.length})</button>
              : <button type="button" disabled={busy} onClick={() => setReview(true)} className={BTN_SECONDARY} data-testid="bulk-approve-all">Approve all shown ({ready.length})</button>}
          </span>
        </div>
      )}
      {run && <Results run={run} onClose={() => setRun(null)} />}
      <Modal open={review} onClose={() => setReview(false)} title={`Send ${ready.length} repl${ready.length === 1 ? 'y' : 'ies'}?`} description={`${platformsLine(ready, platformName)}. Each goes out as written below, under your account, and cannot be unsent from Cue.`} maxWidth="max-w-2xl"
        footer={<><button type="button" onClick={() => setReview(false)} className={BTN_SECONDARY}>Cancel</button><button type="button" onClick={() => { void go(ready); }} className={BTN_PRIMARY} data-testid="bulk-confirm">{busy && <Loader2 size={15} className="animate-spin" aria-hidden />}Send {ready.length} repl{ready.length === 1 ? 'y' : 'ies'}</button></>}>
        <ol className="max-h-[360px] space-y-2 overflow-y-auto" data-testid="bulk-review">
          {ready.map((c) => (
            <li key={c.id} className="rounded-[14px] border border-[#E3E5E8] p-3 text-[14px]">
              <p className="text-[13px] text-[#6B6F76]">{platformName(c.platform)} · {c.author}: <span className="line-clamp-1">{c.text}</span></p>
              <p className="mt-1 whitespace-pre-wrap">{replyText(c, edited)}</p>
            </li>
          ))}
        </ol>
      </Modal>
    </div>
  );
}
