'use client';

import { use, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '@/contexts/auth';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { useApiData } from '@/lib/net/useApiData';
import { acceptInvite, loadInvite, reloadInto, ROLE_HINT, ROLE_LABEL, type InvitePreview } from '@/lib/workspaces/api';
import { tapeFontVars } from '@/components/tape/fonts';
import { Wordmark } from '@/components/tape/SiteChrome';
import { BTN_PRIMARY, BTN_SECONDARY, DIALOG } from '@/components/tape/ui';
import { LinesSkeleton } from '@/components/tape/states/Skeleton';

/**
 * Where a workspace invite link lands (Linear's and Figma's invite pages):
 * who invited you, to which workspace, as what, and one button. Joining
 * needs the invited address signed in; any other account is told which
 * address to use, with a way to switch.
 */

const STATE_LINE: Record<Exclude<InvitePreview['state'], 'pending'>, string> = {
  accepted: 'This invite was already used. If it was yours, the workspace is in the switcher at the top of Cue.',
  revoked: 'This invite was withdrawn. Ask the person who sent it for a new one.',
  expired: 'This invite has expired. Invites last 7 days; ask for a new one.',
};

function Actions({ token, invite }: { token: string; invite: InvitePreview }) {
  const { user, loading } = useUserProfile();
  const { logout } = useAuth();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const here = `/team-invite/${encodeURIComponent(token)}`;
  if (invite.state !== 'pending') return <p className="text-[15px] text-[#4A4E55]" data-testid="invite-state">{STATE_LINE[invite.state]}</p>;
  if (loading) return <LinesSkeleton label="Checking who is signed in" lines={1} />;
  if (!user) {
    return (
      <div className="space-y-3">
        <p className="text-[15px] text-[#4A4E55]">Sign in or make an account with <b className="text-black">{invite.email}</b> to join.</p>
        <div className="flex flex-wrap gap-3">
          <Link href={`/signin?redirect=${encodeURIComponent(here)}`} className={BTN_PRIMARY} data-testid="invite-signin">Sign in to join</Link>
          <Link href="/signup" className={BTN_SECONDARY}>Make an account</Link>
        </div>
      </div>
    );
  }
  if (user.email.trim().toLowerCase() !== invite.email) {
    return (
      <div className="space-y-3">
        <p className="text-[15px] text-[#4A4E55]">You are signed in as {user.email}. This invite is for <b className="text-black">{invite.email}</b>.</p>
        <button type="button" onClick={() => void logout().then(() => reloadInto(`/signin?redirect=${encodeURIComponent(here)}`))} className={BTN_SECONDARY}>Sign in with {invite.email}</button>
      </div>
    );
  }
  const join = async () => {
    setBusy(true); setProblem(null);
    const r = await acceptInvite(token);
    setBusy(false);
    if (!r.ok) { setProblem(r.message); return; }
    reloadInto('/dashboard');
  };
  return (
    <div className="space-y-3">
      <button type="button" onClick={() => void join()} disabled={busy} className={BTN_PRIMARY} data-testid="invite-accept">{busy ? 'Joining' : `Join ${invite.workspace}`}</button>
      {problem && <p role="status" className="text-[14px] text-black">{problem}</p>}
    </div>
  );
}

export default function TeamInvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const q = useApiData(`team-invite-${token}`, () => loadInvite(token));
  const invite = q.data;
  return (
    <div className={`${tapeFontVars} flex min-h-screen flex-col items-center bg-[#F6F7F8] px-4 py-10 font-tape text-black antialiased`}>
      <Link href="/" aria-label="Cue home"><Wordmark className="!text-[24px]" /></Link>
      <main className={`mt-8 w-full max-w-[520px] space-y-5 p-7 ${DIALOG}`}>
        {!invite && !q.error && <LinesSkeleton label="Opening the invite" lines={3} />}
        {q.error && !invite && <p className="text-[15px]">This invite link is not valid. Check that you opened the whole link from the email.</p>}
        {invite && (
          <>
            <div>
              <p className="text-[14px] text-[#4A4E55]">{invite.inviter} invited you to join</p>
              <h1 className="mt-1 font-tape-display text-[34px] font-medium leading-tight">{invite.workspace}</h1>
              <p className="mt-2 text-[15px]"><b>{ROLE_LABEL[invite.role]}</b> · {ROLE_HINT[invite.role]}</p>
            </div>
            <Actions token={token} invite={invite} />
          </>
        )}
      </main>
    </div>
  );
}
