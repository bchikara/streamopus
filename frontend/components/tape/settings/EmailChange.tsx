'use client';

import { useState } from 'react';
import { Check, Loader2 } from 'lucide-react';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { useAuth } from '@/contexts/auth';
import { authApi } from '@/lib/api';
import { BTN_PRIMARY, BTN_SECONDARY, FOCUS } from '../ui';

/**
 * Change the account email (Linear/GitHub pattern: re-enter the password, a
 * link goes to the NEW address, the old one is told, nothing changes until
 * the new address confirms). Google/GitHub-only accounts keep the address
 * their provider vouches for. Server: controllers/emailChangeController.ts.
 */

const FIELD = `block w-full max-w-[320px] rounded-[12px] border-[1.5px] border-black px-3 py-2.5 text-[16px] ${FOCUS}`;

/** Re-authentication refusals from the server (deletion, email change). */
export function ReauthNote({ reason }: { reason: 'password' | 'recent-sign-in' }) {
  const { logout } = useAuth();
  if (reason === 'password') return <p role="alert" className="mt-2 text-[14px] text-[#C42A14]">That password is not right.</p>;
  const again = () => void logout().then(() => window.location.assign(`/signin?redirect=${encodeURIComponent('/dashboard/settings?s=privacy')}`));
  return (
    <p role="alert" className="mt-2 text-[14px] text-[#4A4E55]">
      For your safety, sign in again first, then come back within 10 minutes.{' '}
      <button type="button" onClick={again} className={`font-semibold text-black underline ${FOCUS}`}>Sign in again</button>
    </p>
  );
}

type State = 'idle' | 'sending' | 'sent' | 'error';

export function EmailChange() {
  const { user, refetchUser } = useUserProfile();
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [state, setState] = useState<State>('idle');
  const [message, setMessage] = useState('');
  const [reauth, setReauth] = useState<'password' | 'recent-sign-in' | null>(null);
  if (!user) return null;
  const canChange = user.hasPassword !== false && user.provider !== 'guest';

  const submit = async (e: { preventDefault: () => void }) => {
    e.preventDefault();
    setState('sending'); setReauth(null); setMessage('');
    const r = await authApi.requestEmailChange(email.trim(), password);
    if (r.reauth) { setReauth(r.reauth); setState('idle'); return; }
    if (!r.success) { setMessage(r.message || 'Could not start the change. Try again.'); setState('error'); return; }
    setState('sent'); setPassword('');
    void refetchUser();
  };

  return (
    <div>
      <p className="text-[15px] text-[#4A4E55]">{user.email}</p>
      {user.pendingEmail && state !== 'sent' && <p className="mt-1 text-[14px] text-[#4A4E55]">Waiting for {user.pendingEmail} to confirm. The link works for 1 hour.</p>}
      {!canChange && <p className="mt-1 text-[14px] text-[#4A4E55]">This address comes from your {user.provider === 'github' ? 'GitHub' : 'Google'} sign-in, so it changes there.</p>}
      {canChange && !open && <button type="button" onClick={() => setOpen(true)} className={`mt-3 ${BTN_SECONDARY}`}>Change email</button>}
      {canChange && open && state === 'sent' && (
        <p role="status" className="mt-3 flex items-center gap-2 text-[15px]"><Check size={15} /> Check {email.trim()} for a link to confirm. We also told {user.email}.</p>
      )}
      {canChange && open && state !== 'sent' && (
        <form onSubmit={submit} className="mt-3 space-y-3">
          <label className="block text-[14px]">New email
            <input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} className={`mt-1.5 ${FIELD}`} />
          </label>
          <label className="block text-[14px]">Your password
            <input type="password" autoComplete="current-password" required value={password} onChange={(e) => { setPassword(e.target.value); setReauth(null); }} className={`mt-1.5 ${FIELD}`} />
          </label>
          {reauth && <ReauthNote reason={reauth} />}
          {state === 'error' && <p role="alert" className="text-[14px] text-[#C42A14]">{message}</p>}
          <div className="flex gap-2">
            <button type="button" onClick={() => { setOpen(false); setState('idle'); setReauth(null); }} className={BTN_SECONDARY}>Cancel</button>
            <button type="submit" disabled={state === 'sending' || !email.trim() || !password} className={BTN_PRIMARY}>
              {state === 'sending' && <Loader2 size={15} className="animate-spin" />} Send confirmation link
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
