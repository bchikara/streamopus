'use client';

import { useEffect, useState } from 'react';
import { Check, Loader2, Square, X } from 'lucide-react';
import type { AgentRun, RunDraft } from '@/lib/agent/api';
import { actionable, isReplyGroup, platformName, POST_TOOLS, runEndLine, runHeading, stepRows, EDITABLE_TEXT, fieldLabel, type AccountRef } from '@/lib/agent/view';
import { getAccounts } from '@/lib/social/socialApi';
import { BTN_SECONDARY, CHIP } from '../ui';
import { ApprovalCard } from './ApprovalCard';
import { ApproveAll } from './ApproveAll';
import { ReplyGroupCard } from './ReplyGroupCard';

/**
 * One run, as Linear's agent sessions show work: the request on top, then an
 * activity list of plain-text steps that grows as it works (Kapwing Kai's
 * checklist ticks), Stop always one press away while it runs, and at the end
 * the review: what it is waiting on you for (approval cards, Approve all),
 * the drafts it wrote, and its last words. Nothing here renders HTML.
 * The answer is shown once (Linear's agent session and ChatGPT's tool runs
 * end with one reply, not the reply echoed in the log); a retried failing
 * step is one line with a count, as Vercel's and GitHub's build logs fold
 * repeats; and a run whose tools failed says so instead of "Done".
 */

function useAccounts(need: boolean): AccountRef[] {
  const [list, setList] = useState<AccountRef[]>([]);
  useEffect(() => {
    if (!need) return;
    void getAccounts().then((r) => { if (r.ok) setList(r.value.map((a) => ({ id: a.id, name: a.name, handle: a.handle }))); });
  }, [need]);
  return list;
}

function Steps({ run }: { run: AgentRun }) {
  const rows = stepRows(run);
  return (
    <ol aria-label="What Ask Cue did" aria-live="polite" aria-relevant="additions" className="space-y-1.5" data-testid="ask-cue-steps">
      {rows.map(({ step: s, line, times }, i) => (
        <li key={`${s.at}-${i}`} className={`flex gap-2 text-[14px] ${s.kind === 'text' ? 'text-black' : 'text-[#4A4E55]'}`} data-failed={s.ok === false ? 'true' : undefined}>
          <span aria-hidden className="mt-0.5 shrink-0">{s.kind === 'text' ? <span className="inline-block h-4 w-4" /> : s.ok === false ? <X size={15} /> : <Check size={15} />}</span>
          <span className="min-w-0 whitespace-pre-wrap break-words">{line}{times > 1 && <span className="ml-1" data-testid="ask-cue-step-times">×{times}</span>}</span>
        </li>
      ))}
      {run.status === 'running' && (
        <li className="flex items-center gap-2 text-[14px] text-[#4A4E55]"><Loader2 size={15} className="animate-spin" aria-hidden /> Working</li>
      )}
    </ol>
  );
}

function Drafts({ drafts, accounts }: { drafts: RunDraft[]; accounts: AccountRef[] }) {
  if (!drafts.length) return null;
  return (
    <details className="rounded-[16px] bg-[#F6F7F8] p-3" data-testid="ask-cue-drafts">
      <summary className="cursor-pointer text-[14px] font-medium">Post drafts it wrote ({drafts.length})</summary>
      <p className="mt-1 text-[13px] text-[#4A4E55]">Drafts stay in Cue. To change one before it goes out, use Edit on its approval.</p>
      <ul className="mt-2 space-y-2">
        {drafts.map((d) => {
          const acc = accounts.find((a) => a.id === d.accountId);
          return (
            <li key={d.id} className="rounded-[12px] bg-white p-2.5 text-[14px]">
              <p className="font-medium">{platformName(d.platform)}{acc ? `: ${acc.name}` : ''}</p>
              {d.fromStoppedRun && <p className="mt-0.5 text-[13px] text-[#4A4E55]">From a stopped task: it cannot be approved here. Post it from Publish if you still want it.</p>}
              {EDITABLE_TEXT.filter((k) => typeof d.fields[k] === 'string').map((k) => (
                <p key={k} className="mt-1 whitespace-pre-wrap break-words"><span className="text-[#4A4E55]">{fieldLabel(k)}: </span>{String(d.fields[k])}</p>
              ))}
            </li>
          );
        })}
      </ul>
    </details>
  );
}

export function RunView({ run, stopping, onStop, onChanged }: { run: AgentRun; stopping: boolean; onStop: () => void; onChanged: () => void }) {
  const accounts = useAccounts(run.approvals.length > 0 || run.drafts.length > 0);
  // Posts get a card each and Approve all; a group of comment replies is one card (ReplyGroupCard).
  const waiting = actionable(run.approvals).filter((a) => POST_TOOLS.includes(a.tool));
  const over = run.status !== 'running';
  return (
    <div className="space-y-4" data-testid="ask-cue-run" data-status={run.status}>
      <div className="rounded-[16px] bg-[#F6F7F8] p-3">
        <p className="text-[13px] text-[#4A4E55]">You asked</p>
        <p className="mt-0.5 whitespace-pre-wrap break-words text-[15px]">{run.task}</p>
      </div>
      <div className="flex items-center justify-between gap-2">
        <p role="status" className="text-[14px] font-medium" data-testid="ask-cue-status">{runHeading(run)}</p>
        {!over && (
          <button type="button" onClick={onStop} disabled={stopping} className={BTN_SECONDARY} data-testid="ask-cue-stop">
            {stopping ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Square size={13} aria-hidden />} Stop
          </button>
        )}
      </div>
      <Steps run={run} />
      {over && <p className="text-[14px] text-[#4A4E55]" data-testid="ask-cue-end">{runEndLine(run)}</p>}
      {over && run.finalText && <p className="whitespace-pre-wrap break-words rounded-[16px] border-[1.5px] border-[#E3E5E8] p-3 text-[15px]" data-testid="ask-cue-final">{run.finalText}</p>}
      {run.approvals.length > 0 && (
        <section aria-label="Waiting for your approval" className="space-y-2.5">
          <h3 className="text-[15px] font-semibold">For you to approve</h3>
          <ApproveAll approvals={waiting} accounts={accounts} onChanged={onChanged} />
          {run.approvals.map((a) => (isReplyGroup(a)
            ? <ReplyGroupCard key={`${a.id}-${a.status}`} approval={a} onChanged={onChanged} />
            : <ApprovalCard key={`${a.id}-${a.status}`} approval={a} accounts={accounts} onChanged={onChanged} />))}
        </section>
      )}
      <Drafts drafts={run.drafts} accounts={accounts} />
      {over && <p className="text-[13px] text-[#6B6F76]"><span className={CHIP}>{run.counted ? 'Counted as 1 task' : 'Not counted as a task'}</span></p>}
    </div>
  );
}
