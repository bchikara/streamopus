'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check, Loader2, LogOut, Trash2 } from 'lucide-react';
import { Avatar } from '@/components/cue/Avatar';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { useAuth } from '@/contexts/auth';
import { authApi, userApi } from '@/lib/api';
import { tapeFontVars } from '../fonts';
import { AppBar } from '../app/AppBar';

/**
 * One account page instead of separate Profile and Settings screens
 * (docs/APP_STRUCTURE_RESEARCH.md: an account menu with profile, connections,
 * plan and billing). Only what works today: your name, a password reset link,
 * sign out, and deleting the account with everything in it. Plan and
 * billing join when payments are live.
 */

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';
const PILL = `inline-flex items-center gap-2 rounded-full border-[1.5px] border-black px-4 py-2 text-[14px] font-medium hover:bg-[#F6F7F8] disabled:opacity-60 ${FOCUS}`;

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="grid gap-4 border-t border-[#E3E5E8] py-8 sm:grid-cols-[220px_minmax(0,1fr)]">
      <h2 className="font-tape-display text-[22px] font-medium">{title}</h2>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

function NameField() {
  const { user, refetchUser } = useUserProfile();
  const [name, setName] = useState(user?.name ?? '');
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  useEffect(() => { setName(user?.name ?? ''); }, [user?.name]);
  const dirty = name.trim() && name.trim() !== user?.name;
  const save = async (e: { preventDefault: () => void }) => {
    e.preventDefault();
    if (!dirty) return;
    setState('saving');
    const r = await userApi.updateProfile({ name: name.trim() });
    if (!r.success) { setState('error'); return; }
    await refetchUser();
    setState('saved');
  };
  return (
    <form onSubmit={save} className="flex flex-wrap items-end gap-3">
      <label className="min-w-[240px] flex-1">
        <span className="mb-1.5 block text-[14px] font-medium">Your name</span>
        <input value={name} onChange={(e) => { setName(e.target.value); setState('idle'); }} maxLength={80} className={`w-full rounded-[12px] border-[1.5px] border-black px-3 py-2.5 text-[16px] ${FOCUS}`} />
      </label>
      <button type="submit" disabled={!dirty || state === 'saving'} className={PILL}>
        {state === 'saving' ? <Loader2 size={15} className="animate-spin" /> : state === 'saved' ? <Check size={15} /> : null}
        {state === 'saved' ? 'Saved' : 'Save'}
      </button>
      <p className="w-full text-[14px] text-[#4A4E55]">{state === 'error' ? <span className="text-[#C42A14]">Could not save. Try again.</span> : 'Guests and the stream see this name.'}</p>
    </form>
  );
}

function Password() {
  const { user } = useUserProfile();
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
  if (!user) return null;
  if (user.provider !== 'local') {
    return <p className="text-[15px] text-[#4A4E55]">You sign in with {user.provider === 'google' ? 'Google' : user.provider === 'github' ? 'GitHub' : 'a link'}, so there is no Cue password to change.</p>;
  }
  const send = async () => {
    setState('sending');
    const r = await authApi.forgotPassword(user.email);
    setState(r.success ? 'sent' : 'error');
  };
  return (
    <div>
      <p className="text-[15px] text-[#4A4E55]">We email a link to {user.email} to set a new password.</p>
      <button type="button" onClick={() => void send()} disabled={state === 'sending' || state === 'sent'} className={`mt-3 ${PILL}`}>
        {state === 'sending' && <Loader2 size={15} className="animate-spin" />}{state === 'sent' ? <><Check size={15} /> Link sent</> : 'Email me a link'}
      </button>
      {state === 'error' && <p role="alert" className="mt-2 text-[14px] text-[#C42A14]">Could not send the email. Try again later.</p>}
    </div>
  );
}

function DeleteAccount() {
  const router = useRouter();
  const { logout } = useAuth();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [state, setState] = useState<'idle' | 'deleting' | 'error'>('idle');
  const remove = async () => {
    setState('deleting');
    const r = await authApi.deleteAccount();
    if (!r.success) { setState('error'); return; }
    await logout();
    router.replace('/');
  };
  if (!open) return <button type="button" onClick={() => setOpen(true)} className={`${PILL} text-[#C42A14]`}><Trash2 size={15} /> Delete my account</button>;
  return (
    <div className="rounded-[16px] border-2 border-[#C42A14] p-4">
      <p className="text-[15px] font-semibold">This deletes everything, for good.</p>
      <p className="mt-1 text-[14px] text-[#4A4E55]">Every show and recording with its files, your sessions and their chat, setups and stream keys, brands, templates and uploads. Download anything you want to keep first.</p>
      <label className="mt-3 block text-[14px]">Type <b>delete</b> to confirm
        <input value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus className={`mt-1.5 block w-full max-w-[240px] rounded-[12px] border-[1.5px] border-black px-3 py-2 text-[15px] ${FOCUS}`} />
      </label>
      {state === 'error' && <p role="alert" className="mt-2 text-[14px] text-[#C42A14]">Could not delete the account. Try again.</p>}
      <div className="mt-4 flex gap-2">
        <button type="button" onClick={() => { setOpen(false); setTyped(''); }} className={PILL}>Keep my account</button>
        <button type="button" disabled={typed.trim().toLowerCase() !== 'delete' || state === 'deleting'} onClick={() => void remove()}
          className={`inline-flex items-center gap-2 rounded-full bg-[#C42A14] px-4 py-2 text-[14px] font-semibold text-white disabled:opacity-40 ${FOCUS}`}>
          {state === 'deleting' && <Loader2 size={15} className="animate-spin" />} Delete everything
        </button>
      </div>
    </div>
  );
}

export function AccountPage() {
  const router = useRouter();
  const { user } = useUserProfile();
  const { logout } = useAuth();
  return (
    <div className={`${tapeFontVars} min-h-screen bg-white font-tape text-black antialiased`}>
      <AppBar current="today" />
      <main className="mx-auto max-w-[920px] px-5 pb-20 pt-8 sm:px-8 sm:pt-12">
        <div className="mb-8 flex items-center gap-4">
          <Avatar name={user?.name || 'You'} src={user?.picture} size="lg" />
          <div className="min-w-0">
            <h1 className="font-tape-display text-[40px] font-medium leading-none sm:text-[48px]">Account</h1>
            <p className="mt-2 truncate text-[16px] text-[#4A4E55]">{user?.email}</p>
          </div>
        </div>
        <Section title="Profile"><NameField /></Section>
        <Section title="Password"><Password /></Section>
        <Section title="Sign out">
          <button type="button" onClick={() => void logout().then(() => router.replace('/signin'))} className={PILL}><LogOut size={15} /> Sign out</button>
        </Section>
        <Section title="Delete account"><DeleteAccount /></Section>
      </main>
    </div>
  );
}
