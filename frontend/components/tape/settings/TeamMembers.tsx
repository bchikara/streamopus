'use client';

import { useState } from 'react';
import {
  changeRole, removeMember, revokeInvite, transferOwnership, leaveWorkspace, reloadInto, ROLE_LABEL,
  type Invite, type Member, type MemberPage, type Sent, type WorkspaceRole,
} from '@/lib/workspaces/api';
import { BTN_SECONDARY, FOCUS, LIST_CARD } from '../ui';

/**
 * The people of a workspace and its waiting invites (Linear's Members page,
 * Figma's team members): one row each, the role as a picker when you may
 * change it, and actions that ask once inline before they happen (no modal).
 */

const SELECT = `rounded-full border-[1.5px] border-black bg-white px-3 py-1.5 text-[14px] ${FOCUS}`;
const LINK_BTN = `rounded px-1 text-[14px] font-medium underline underline-offset-2 hover:text-black ${FOCUS}`;

type Run = (p: Promise<Sent<unknown>>, after?: () => void) => void;

/** What the viewer may do to this member, from the same rules as the server (backend utils/workspaceRoles.ts). */
function powers(page: MemberPage, m: Member) {
  const me = page.you.role;
  const self = m.userId === page.you.userId;
  const manage = page.you.canManage && !self && m.role !== 'owner' && (m.role !== 'admin' || me === 'owner');
  const roles: WorkspaceRole[] = me === 'owner' ? ['admin', 'editor', 'viewer'] : ['editor', 'viewer'];
  return {
    self, manage, roles,
    transfer: me === 'owner' && !self && !page.workspace.personal,
    leave: self && m.role !== 'owner',
  };
}

function Confirm({ label, onYes, onNo }: { label: string; onYes: () => void; onNo: () => void }) {
  return (
    <span className="flex items-center gap-2 text-[14px]">
      <span>{label}</span>
      <button type="button" onClick={onYes} className={`${BTN_SECONDARY} !py-1`}>Yes</button>
      <button type="button" onClick={onNo} className={LINK_BTN}>No</button>
    </span>
  );
}

function MemberRow({ page, m, run }: { page: MemberPage; m: Member; run: Run }) {
  const p = powers(page, m);
  const [asking, setAsking] = useState<null | 'remove' | 'transfer' | 'leave'>(null);
  const ws = page.workspace.id;
  const ask = (what: 'remove' | 'transfer' | 'leave') => setAsking(what);
  const confirmLabel = asking === 'remove' ? `Remove ${m.name}?` : asking === 'transfer' ? `Make ${m.name} the owner?` : 'Leave this workspace?';
  const yes = () => {
    if (asking === 'remove') run(removeMember(ws, m.userId));
    if (asking === 'transfer') run(transferOwnership(ws, m.userId));
    if (asking === 'leave') run(leaveWorkspace(ws), () => reloadInto('/dashboard'));
    setAsking(null);
  };
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 py-3.5" data-testid="member-row" data-email={m.email}>
      <div className="min-w-0">
        <p className="truncate text-[15px] font-medium">{m.name}{p.self ? ' (you)' : ''}</p>
        <p className="truncate text-[13px] text-[#4A4E55]">{m.email}</p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        {asking ? <Confirm label={confirmLabel} onYes={yes} onNo={() => setAsking(null)} /> : (
          <>
            {p.manage ? (
              <select aria-label={`Role of ${m.name}`} value={m.role} onChange={(e) => run(changeRole(ws, m.userId, e.target.value as WorkspaceRole))} className={SELECT}>
                {p.roles.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
              </select>
            ) : <span className="text-[14px] text-[#4A4E55]">{ROLE_LABEL[m.role]}</span>}
            {p.transfer && <button type="button" onClick={() => ask('transfer')} className={LINK_BTN}>Make owner</button>}
            {p.manage && <button type="button" onClick={() => ask('remove')} className={LINK_BTN}>Remove</button>}
            {p.leave && <button type="button" onClick={() => ask('leave')} className={LINK_BTN}>Leave</button>}
          </>
        )}
      </div>
    </li>
  );
}

function InviteRow({ page, i, run }: { page: MemberPage; i: Invite; run: Run }) {
  const days = Math.max(0, Math.ceil((new Date(i.expiresAt).getTime() - Date.now()) / 86_400_000));
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 py-3.5" data-testid="invite-row" data-email={i.email}>
      <div className="min-w-0">
        <p className="truncate text-[15px] font-medium">{i.email}</p>
        <p className="text-[13px] text-[#4A4E55]">Invited as {ROLE_LABEL[i.role]}{i.invitedBy ? ` by ${i.invitedBy}` : ''} · link works {days === 1 ? '1 more day' : `${days} more days`}</p>
      </div>
      <button type="button" onClick={() => run(revokeInvite(page.workspace.id, i.id))} className={LINK_BTN}>Withdraw</button>
    </li>
  );
}

export function TeamMembers({ page, run }: { page: MemberPage; run: Run }) {
  return (
    <div className="space-y-6">
      <section className="space-y-3">
        <h3 className="text-[15px] font-semibold">People</h3>
        <ul className={LIST_CARD}>{page.members.map((m) => <MemberRow key={m.userId} page={page} m={m} run={run} />)}</ul>
      </section>
      {page.invites.length > 0 && (
        <section className="space-y-3">
          <h3 className="text-[15px] font-semibold">Waiting to join</h3>
          <ul className={LIST_CARD}>{page.invites.map((i) => <InviteRow key={i.id} page={page} i={i} run={run} />)}</ul>
        </section>
      )}
    </div>
  );
}
