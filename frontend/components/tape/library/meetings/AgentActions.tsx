'use client';

import { useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { ArrowUpRight, Check, Loader2, Workflow } from 'lucide-react';
import { connectTool } from '@/lib/connectors/api';
import {
  approveLabel, countLine, NEED_BUTTON, returnLine, safeLink, splitProposals, titleField, type Need, type Proposal,
} from '@/lib/connectors/tools';
import { RowsSkeleton } from '../../states/Skeleton';
import { BTN_PRIMARY_SM, BTN_SECONDARY, CHIP, FOCUS, INPUT } from '../../ui';
import { useAgentActions } from './useAgentActions';

/**
 * Follow-up work the meeting agent proposes (tracker mtg-agent-actions):
 * issues or tasks in Linear, Jira or Asana, the recap to Slack or Notion,
 * the next meeting drafted on Google Calendar (title editable, tentative, no
 * invites sent), and the follow-up email.
 * Pattern from Zapier's human-in-the-loop approvals and Granola's/Fathom's
 * "send to Linear/Slack": a short list of exactly what will happen, each row
 * approved or skipped on its own, inline, no modal; the title of an issue
 * can be changed before it is made. Outcomes replace the row in place: a link
 * to what was made (Linear issue, Slack channel), or one calm line on why it
 * did not go and Try again. A tool that is not connected shows one Connect
 * line (Linear's integrations pattern) instead of a dead row per item; one
 * without OAuth keys says "not set up". Nothing runs without a click unless
 * the person turned on autopilot for that tool in Settings.
 */

const TOOL_NAME: Record<string, string> = { linear: 'Linear', slack: 'Slack', jira: 'Jira', asana: 'Asana', notion: 'Notion', 'google-calendar': 'Google Calendar', cue: 'Email' };

function NeedLine({ meetingId, need }: { meetingId: string; need: Need }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const label = NEED_BUTTON[need.state];
  const go = async () => {
    setBusy(true); setProblem('');
    const r = await connectTool(need.tool, `meeting:${meetingId}`);
    if (r.ok) { window.location.assign(r.value); return; }
    setBusy(false); setProblem(r.message);
  };
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 px-4 py-3" data-testid={`agent-need-${need.tool}`}>
      <span className="text-[14px] text-[#4A4E55]">{need.line}{problem && <span className="block text-[#C42A14]">{problem}</span>}</span>
      {label && <button type="button" onClick={() => { void go(); }} disabled={busy} className={BTN_SECONDARY}>{busy && <Loader2 size={14} className="animate-spin" aria-hidden />}{label}</button>}
    </li>
  );
}

function Outcome({ p }: { p: Proposal }) {
  const link = safeLink(p.result?.url);
  return (
    <span className="flex flex-wrap items-center gap-2 text-[14px]">
      <Check size={15} aria-hidden className="shrink-0" />
      {link
        ? <a href={link} target="_blank" rel="noopener noreferrer" className={`inline-flex items-center gap-1 font-medium underline underline-offset-2 ${FOCUS}`}>{p.result?.label || 'Open'}<ArrowUpRight size={14} aria-hidden /></a>
        : <span className="font-medium">{p.result?.label || 'Done'}</span>}
      {p.how === 'autopilot' && <span className={CHIP}>Autopilot</span>}
    </span>
  );
}

interface RowProps { p: Proposal; busy: boolean; line: string; onRun: (title?: string) => void; onSkip: (on: boolean) => void }

function ProposalRow({ p, busy, line, onRun, onSkip }: RowProps) {
  const [title, setTitle] = useState(p.title);
  const field = titleField(p);
  const canEdit = field !== null;
  const skipped = p.state === 'skipped';
  return (
    <li className={`px-4 py-3 ${skipped ? 'opacity-60' : ''}`} data-testid="agent-proposal" data-key={p.key} data-state={busy ? 'running' : p.state}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-[260px]">
          <span className={CHIP}>{TOOL_NAME[p.tool] ?? p.tool}</span>
          {canEdit
            ? <input value={title} onChange={(e) => setTitle(e.target.value)} aria-label={field ?? 'Title'} maxLength={250} className={`${INPUT} mt-2 py-1.5`} />
            : <p className="mt-2 text-[15px] font-medium">{p.title}</p>}
          <p className={`mt-1 text-[13px] ${p.state === 'failed' ? 'text-[#C42A14]' : 'text-[#4A4E55]'}`}>{p.state === 'done' ? <Outcome p={p} /> : p.detail}</p>
          {line && <p role="alert" className="mt-1 text-[13px] text-[#C42A14]">{line}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {busy || p.state === 'running'
            ? <span className="inline-flex items-center gap-1.5 text-[14px] text-[#4A4E55]"><Loader2 size={14} className="animate-spin" aria-hidden />Working…</span>
            : skipped
              ? <button type="button" onClick={() => onSkip(false)} className={BTN_SECONDARY}>Bring back</button>
              : (p.state === 'ready' || p.state === 'failed') && (
                <>
                  <button type="button" onClick={() => onSkip(true)} className={BTN_SECONDARY}>Skip</button>
                  <button type="button" onClick={() => onRun(canEdit ? title : undefined)} disabled={canEdit && !title.trim()} className={BTN_PRIMARY_SM} data-testid="agent-approve">{approveLabel(p)}</button>
                </>
              )}
        </div>
      </div>
    </li>
  );
}

function ReturnLine() {
  const params = useSearchParams();
  const line = returnLine({ tool: params.get('tool'), connected: params.get('connected'), name: params.get('name'), error: params.get('error') }, TOOL_NAME);
  if (!line) return null;
  return <p role={line.ok ? 'status' : 'alert'} className="mb-2 rounded-[12px] bg-[#F6F7F8] px-3 py-2 text-[14px]">{line.text}</p>;
}

export function AgentActions({ meetingId }: { meetingId: string }) {
  const q = useAgentActions(meetingId);
  if (!q.data) return q.error ? <p className="text-[14px] text-[#4A4E55]">The agent&apos;s proposals did not load. <button type="button" onClick={q.retry} className={`underline underline-offset-2 ${FOCUS}`}>Try again</button></p> : <RowsSkeleton label="Loading follow-up work" rows={2} />;
  const { proposals, needs } = q.data;
  const { open, finished } = splitProposals(proposals);
  const rows = (ps: Proposal[]) => ps.map((p) => (
    <ProposalRow key={`${p.key}-${p.state}`} p={p} busy={Boolean(q.running[p.key])} line={q.lines[p.key] ?? ''} onRun={(t) => { void q.run(p.key, t); }} onSkip={(on) => { void q.skip(p.key, on); }} />
  ));
  return (
    <section id="agent-actions" aria-label="Follow-up work" className="rounded-[20px] border-[1.5px] border-[#E3E5E8] bg-white p-4" data-testid="agent-actions">
      <ReturnLine />
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="flex items-center gap-2 text-[16px] font-semibold"><Workflow size={16} aria-hidden /> Follow-up work</h3>
        <span className="text-[13px] text-[#4A4E55]" data-testid="agent-count">{countLine(proposals)}</span>
      </div>
      <p className="mt-1 text-[13px] text-[#4A4E55]">Cue proposes, you approve each one. Nothing is sent or created until you do.</p>
      {(open.length > 0 || needs.length > 0) && (
        <ul className="mt-3 tape-list divide-y divide-[#E3E5E8] rounded-[14px] border border-[#E3E5E8]">
          {rows(open)}
          {needs.map((n) => <NeedLine key={n.tool} meetingId={meetingId} need={n} />)}
        </ul>
      )}
      {finished.length > 0 && (
        <>
          <p className="mt-4 text-[13px] font-semibold text-[#4A4E55]">Done</p>
          <ul className="mt-1 tape-list divide-y divide-[#E3E5E8] rounded-[14px] border border-[#E3E5E8]">{rows(finished)}</ul>
        </>
      )}
    </section>
  );
}
