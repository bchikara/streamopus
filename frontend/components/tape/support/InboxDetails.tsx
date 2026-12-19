'use client';

import { INPUT } from '../ui';
import { auditWords, duration, shortTime } from '@/lib/support/inboxFormat';
import { diagnosticLines, type SupportContext } from '@/lib/support/supportContext';
import type { AuditLine, InboxPerson, StaffThread } from '@/lib/support/inboxApi';

/**
 * The right column of a conversation (Intercom's and Help Scout's customer
 * sidebar): who they are, the diagnostics they chose to attach, owner and
 * status, and who on the team opened or changed this thread (the support
 * access log, also kept server side for a year).
 */

const SELECT = `${INPUT} !rounded-full !py-1.5 !text-[14px]`;

function Facts({ rows }: { rows: Array<{ label: string; value: string }> }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[13px]">
      {rows.map((r, i) => (
        <div key={`${r.label}-${i}`} className="contents">
          <dt className="text-[#4A4E55]">{r.label}</dt>
          <dd className="min-w-0 break-words text-black">{r.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-b border-[#E3E5E8] px-4 py-3 last:border-b-0">
      <h3 className="mb-2 text-[12px] font-semibold uppercase tracking-[0.06em] text-[#4A4E55]">{title}</h3>
      {children}
    </section>
  );
}

interface Props {
  thread: StaffThread;
  audit: AuditLine[];
  team: InboxPerson[];
  busy: boolean;
  now: number;
  onAssign: (id: string | null) => void;
  onStatus: (s: 'open' | 'closed') => void;
}

export function InboxDetails({ thread, audit, team, busy, now, onAssign, onStatus }: Props) {
  const p = thread.row.person;
  const diag = thread.context ? diagnosticLines(thread.context as SupportContext) : [];
  const nameOf = (id: string) => team.find((m) => m.id === id)?.name ?? 'someone';
  const person = [
    { label: 'Name', value: p.name },
    { label: 'Account', value: p.guest ? 'Guest (joined by link)' : p.email ?? 'No email' },
    { label: 'Replies to', value: thread.replyEmail ?? 'In Cue only' },
    { label: 'Role', value: thread.row.role },
    { label: 'Started', value: new Date(thread.createdAt).toLocaleString() },
    ...(thread.firstReplyAt ? [{ label: 'First reply', value: `${new Date(thread.firstReplyAt).toLocaleString()}${duration(thread.row.firstResponseMins) ? ` (after ${duration(thread.row.firstResponseMins)})` : ''}` }] : []),
    ...(duration(thread.row.resolutionMins) ? [{ label: 'Solved in', value: duration(thread.row.resolutionMins) as string }] : []),
  ];
  return (
    <aside aria-label="Conversation details" className="min-h-0 overflow-y-auto">
      <Section title="Owner and status">
        <label className="mb-2 block text-[13px] text-[#4A4E55]">
          Assigned to
          <select value={thread.row.assignee?.id ?? ''} disabled={busy} onChange={(e) => onAssign(e.target.value || null)} className={`${SELECT} mt-1`}>
            <option value="">Nobody</option>
            {team.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        </label>
        <label className="block text-[13px] text-[#4A4E55]">
          Status
          <select value={thread.status} disabled={busy} onChange={(e) => onStatus(e.target.value === 'closed' ? 'closed' : 'open')} className={`${SELECT} mt-1`}>
            <option value="open">Open</option>
            <option value="closed">Closed (solved)</option>
          </select>
        </label>
      </Section>
      <Section title="Person"><Facts rows={person} /></Section>
      <Section title="Diagnostics they attached">
        {diag.length ? <Facts rows={diag} /> : <p className="text-[13px] text-[#4A4E55]">None. They turned diagnostics off.</p>}
      </Section>
      <Section title="Access log">
        {audit.length ? (
          <ol className="space-y-1 text-[13px]">
            {audit.slice(0, 15).map((a, i) => (
              <li key={`${a.at}-${i}`} className="flex justify-between gap-3">
                <span className="min-w-0 truncate"><span className="font-medium">{a.actorId ? nameOf(a.actorId) : 'System'}</span> {auditWords(a.action, a.detail, nameOf)}</span>
                <span className="shrink-0 text-[#6B6F76]">{shortTime(a.at, now)}</span>
              </li>
            ))}
          </ol>
        ) : <p className="text-[13px] text-[#4A4E55]">Nothing yet.</p>}
      </Section>
    </aside>
  );
}
