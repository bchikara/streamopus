'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useApiData } from '@/lib/net/useApiData';
import {
  inviteMember, loadMembers, loadWorkspaces, ROLE_HINT, ROLE_LABEL,
  type MemberPage, type Seats, type Sent, type WorkspaceRole,
} from '@/lib/workspaces/api';
import { LoadFailed } from '../states/LoadFailed';
import { LinesSkeleton } from '../states/Skeleton';
import { BTN_PRIMARY_SM, BTN_SECONDARY, FOCUS, INPUT } from '../ui';
import { TeamMembers } from './TeamMembers';
import { TeamRules } from './TeamRules';
import { ChatWords } from './ChatWords';
import { SlackAlerts } from './SlackAlerts';

/**
 * Settings > Team: the people of the workspace the app shows. Invite by email
 * with a role (Linear, Figma, Loom: address + role, one button, the link
 * also copyable), waiting invites, roles, removing, leaving and handing the
 * workspace on. Seats come from the owner's plan; when they are used up a
 * calm one-line note points to Plan & usage instead of a red error.
 */

const ROLES: WorkspaceRole[] = ['editor', 'viewer', 'admin'];

function SeatNote({ seats }: { seats: Seats }) {
  const full = seats.used >= seats.limit;
  const n = (k: number) => (k === 1 ? '1 teammate' : `${k} teammates`);
  return (
    <p className="text-[14px] text-[#4A4E55]" data-testid="seat-note">
      {n(seats.used)} of {n(seats.limit)}{seats.planName ? ` on the ${seats.planName} plan` : ''}, invites waiting included.
      {full && <> {seats.enforced ? 'To add more people,' : 'You have reached the plan’s seats; to keep adding people later,'} <Link href="/dashboard/settings?s=plan" className={`rounded font-medium text-black underline underline-offset-2 ${FOCUS}`}>upgrade your plan</Link>.</>}
    </p>
  );
}

function InviteForm({ page, onSent }: { page: MemberPage; onSent: () => void }) {
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<WorkspaceRole>('editor');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; link?: string } | null>(null);
  const roles = page.you.role === 'owner' ? ROLES : ROLES.filter((r) => r !== 'admin');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || busy) return;
    setBusy(true); setNote(null);
    const r = await inviteMember(page.workspace.id, email.trim(), role);
    setBusy(false);
    if (!r.ok) { setNote({ text: r.message }); return; }
    setNote({ text: `Invite sent to ${r.body.invite.email}. The link works for 7 days.`, link: r.body.link });
    setEmail('');
    onSent();
  };
  const copy = (link: string) => { void navigator.clipboard?.writeText(link).then(() => setNote((n) => (n ? { ...n, text: `${n.text} Link copied.` } : n))); };
  return (
    <form onSubmit={submit} className="space-y-3 rounded-[20px] border-[1.5px] border-black bg-white p-5" aria-label="Invite people">
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_160px_auto] sm:items-end">
        <label className="block space-y-1.5">
          <span className="text-[14px] font-medium">Email</span>
          <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@company.com" className={INPUT} data-testid="invite-email" />
        </label>
        <label className="block space-y-1.5">
          <span className="text-[14px] font-medium">Role</span>
          <select value={role} onChange={(e) => setRole(e.target.value as WorkspaceRole)} className={`${INPUT} !rounded-full`} data-testid="invite-role">
            {roles.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
          </select>
        </label>
        <button type="submit" disabled={busy || !email.trim()} className={BTN_PRIMARY_SM} data-testid="invite-send">{busy ? 'Sending' : 'Send invite'}</button>
      </div>
      <p className="text-[13px] text-[#4A4E55]">{ROLE_HINT[role]}</p>
      {note && (
        <p role="status" className="flex flex-wrap items-center gap-2 text-[14px] text-black" data-testid="invite-note">
          {note.text}
          {note.link && <button type="button" onClick={() => copy(note.link as string)} className={`${BTN_SECONDARY} !py-1`}>Copy link</button>}
        </p>
      )}
    </form>
  );
}

export function TeamSection() {
  const list = useApiData('workspaces', loadWorkspaces);
  const id = list.data?.current ?? null;
  const q = useApiData<MemberPage>(id ? `workspace-members-${id}` : null, () => loadMembers(id as string));
  const [problem, setProblem] = useState<string | null>(null);
  if (list.error && !list.data) return <LoadFailed error={list.error} what="your workspace" onRetry={list.retry} />;
  if (q.error && !q.data) return <LoadFailed error={q.error} what="the people in this workspace" onRetry={q.retry} />;
  const page = q.data;
  if (!page) return <div className="rounded-[20px] border-[1.5px] border-[#E3E5E8] p-5"><LinesSkeleton label="Loading the people in this workspace" lines={4} /></div>;

  const run = (p: Promise<Sent<unknown>>, after?: () => void) => {
    setProblem(null);
    void p.then((r) => {
      if (!r.ok) { setProblem(r.message); return; }
      if (after) after(); else q.retry();
    });
  };

  return (
    <div className="space-y-6">
      <p className="text-[15px] text-[#4A4E55]">
        <span className="font-medium text-black">{page.workspace.name}</span>
        {page.workspace.personal ? ' is your own workspace. People you invite see and work on its shows, setups and brand kits.' : ` · your role: ${ROLE_LABEL[page.you.role]}.`}
      </p>
      {page.you.canManage && <SeatNote seats={page.seats} />}
      {page.you.canManage && <InviteForm page={page} onSent={q.retry} />}
      {problem && <p role="status" className="text-[14px] text-black" data-testid="team-problem">{problem}</p>}
      <TeamMembers page={page} run={run} />
      <TeamRules page={page} onSaved={(settings) => q.setData({ ...page, settings })} />
      <SlackAlerts workspaceId={page.workspace.id} canManage={page.you.canManage} />
      <ChatWords workspaceId={page.workspace.id} />
    </div>
  );
}
