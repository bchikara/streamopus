'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Camera, Check, Download, Loader2, LogOut, Trash2 } from 'lucide-react';
import { Avatar } from '@/components/cue/Avatar';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { useAuth } from '@/contexts/auth';
import { authApi, userApi } from '@/lib/api';
import { API_BASE_URL } from '@/lib/api-config';
import { BTN_SECONDARY, FOCUS } from '../ui';
import { useConfirm } from '@/components/cue/ConfirmDialog';
import { PHOTO_ACCEPT, removeAvatar, uploadAvatar } from '@/lib/profile/avatarUpload';
import { Group, Row } from './parts';
import { useFocusWhen } from '@/lib/a11y/useFocusScope';
import { EmailChange, ReauthNote } from './EmailChange';

/** Profile, sign-in and your data: the account half of Settings. */

const PILL = BTN_SECONDARY;

export function NameField() {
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
        <span className="sr-only">Your name</span>
        <input value={name} onChange={(e) => { setName(e.target.value); setState('idle'); }} maxLength={80} aria-invalid={state === 'error' || undefined} aria-describedby={state === 'error' ? 'name-error' : undefined} className={`w-full rounded-[12px] border-[1.5px] border-black px-3 py-2.5 text-[16px] ${FOCUS}`} />
      </label>
      <button type="submit" disabled={!dirty || state === 'saving'} className={PILL}>
        {state === 'saving' ? <Loader2 size={15} className="animate-spin" /> : state === 'saved' ? <Check size={15} /> : null}
        {state === 'saved' ? 'Saved' : 'Save'}
      </button>
      <span role="status" className="sr-only">{state === 'saved' ? 'Name saved' : ''}</span>
      {state === 'error' && <p id="name-error" role="alert" className="w-full text-[14px] text-[#C42A14]">Could not save. Try again.</p>}
    </form>
  );
}

export function Password() {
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
      <span role="status" className="sr-only">{state === 'sent' ? 'Link sent' : ''}</span>
      {state === 'error' && <p role="alert" className="mt-2 text-[14px] text-[#C42A14]">Could not send the email. Try again later.</p>}
    </div>
  );
}

/** Deleting asks for the password (or, for Google/GitHub-only accounts, a sign-in in the last 10 minutes). */
export function DeleteAccount() {
  const router = useRouter();
  const { logout } = useAuth();
  const { user } = useUserProfile();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [password, setPassword] = useState('');
  const [state, setState] = useState<'idle' | 'deleting' | 'error'>('idle');
  const [reauth, setReauth] = useState<'password' | 'recent-sign-in' | null>(null);
  const back = useFocusWhen(!open);
  const needsPassword = user?.hasPassword !== false;
  const close = () => { setOpen(false); setTyped(''); setPassword(''); setReauth(null); };
  const remove = async () => {
    setState('deleting'); setReauth(null);
    const r = await authApi.deleteAccount(needsPassword ? password : undefined);
    if (r.reauth) { setReauth(r.reauth); setState('idle'); return; }
    if (!r.success) { setState('error'); return; }
    await logout();
    router.replace('/');
  };
  const ready = typed.trim().toLowerCase() === 'delete' && (!needsPassword || password.length > 0) && state !== 'deleting';
  if (!open) return <button ref={back} type="button" onClick={() => setOpen(true)} className={`${PILL} text-[#C42A14]`}><Trash2 size={15} /> Delete my account</button>;
  return (
    <div role="group" aria-labelledby="delete-account-h" aria-describedby="delete-account-what" onKeyDown={(e) => { if (e.key === 'Escape' && state !== 'deleting') { e.preventDefault(); close(); } }} className="rounded-[16px] border-2 border-[#C42A14] p-4">
      <p id="delete-account-h" className="text-[15px] font-semibold">This deletes everything, for good.</p>
      <p id="delete-account-what" className="mt-1 text-[14px] text-[#4A4E55]">Every show and recording with its files, your sessions and their chat, setups and stream keys, brands, templates and uploads. Download anything you want to keep first.</p>
      <label className="mt-3 block text-[14px]">Type <b>delete</b> to confirm
        <input value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus className={`mt-1.5 block w-full max-w-[240px] rounded-[12px] border-[1.5px] border-black px-3 py-2 text-[15px] ${FOCUS}`} />
      </label>
      {needsPassword && (
        <label className="mt-3 block text-[14px]">Your password
          <input type="password" autoComplete="current-password" value={password} onChange={(e) => { setPassword(e.target.value); setReauth(null); }} className={`mt-1.5 block w-full max-w-[240px] rounded-[12px] border-[1.5px] border-black px-3 py-2 text-[15px] ${FOCUS}`} />
        </label>
      )}
      {reauth && <ReauthNote reason={reauth} />}
      {state === 'error' && <p role="alert" className="mt-2 text-[14px] text-[#C42A14]">Could not delete the account. Try again.</p>}
      <div className="mt-4 flex gap-2">
        <button type="button" onClick={close} className={PILL}>Keep my account</button>
        <button type="button" disabled={!ready} onClick={() => void remove()}
          className={`inline-flex items-center gap-2 rounded-full bg-[#C42A14] px-4 py-2 text-[14px] font-semibold text-white disabled:opacity-40 ${FOCUS}`}>
          {state === 'deleting' && <Loader2 size={15} className="animate-spin" />} Delete everything
        </button>
      </div>
    </div>
  );
}


export function SignOut() {
  const router = useRouter();
  const { logout } = useAuth();
  return <button type="button" onClick={() => void logout().then(() => router.replace('/signin'))} className={PILL}><LogOut size={15} /> Sign out</button>;
}

/** Ends every sign-in at once, this one included (a shared computer, a password someone may know). */
export function SignOutEverywhere() {
  const router = useRouter();
  const { logout } = useAuth();
  const [busy, setBusy] = useState(false);
  const { confirm, dialog } = useConfirm();
  const go = async () => {
    if (!await confirm({ title: 'Sign out on every device?', body: 'Every sign-in ends, this one included.', confirmLabel: 'Sign out everywhere', tone: 'neutral' })) return;
    setBusy(true);
    const token = localStorage.getItem('token');
    await fetch(`${API_BASE_URL}/api/auth/logout-everywhere`, { method: 'POST', credentials: 'include', headers: token ? { Authorization: `Bearer ${token}` } : {} }).catch(() => undefined);
    await logout().catch(() => undefined);
    router.replace('/signin');
  };
  return <><button type="button" onClick={() => void go()} disabled={busy} className={PILL}><LogOut size={15} /> {busy ? 'Signing out…' : 'Sign out everywhere'}</button>{dialog}</>;
}

/** GDPR access and portability: one JSON file with everything, files as 7-day links. */
export function DownloadData() {
  const [state, setState] = useState<'idle' | 'working' | 'done' | 'error'>('idle');
  const get = async () => {
    setState('working');
    try {
      const token = localStorage.getItem('token');
      const r = await fetch(`${API_BASE_URL}/api/user/export`, { credentials: 'include', headers: token ? { Authorization: `Bearer ${token}` } : {} });
      if (!r.ok) throw new Error(String(r.status));
      const url = URL.createObjectURL(await r.blob());
      const a = document.createElement('a');
      a.href = url; a.download = `cue-data-${new Date().toISOString().slice(0, 10)}.json`; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setState('done');
    } catch { setState('error'); }
  };
  return (
    <div>
      <button type="button" onClick={() => void get()} disabled={state === 'working'} className={PILL}>
        {state === 'working' ? <Loader2 size={15} className="animate-spin" /> : state === 'done' ? <Check size={15} /> : <Download size={15} />}
        {state === 'working' ? 'Preparing…' : state === 'done' ? 'Downloaded' : 'Download my data'}
      </button>
      {state === 'error' && <p role="alert" className="mt-2 text-[14px] text-[#C42A14]">Could not prepare your data. Try again.</p>}
    </div>
  );
}

export function PhotoField() {
  const { user, refetchUser } = useUserProfile();
  const input = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<'idle' | 'working' | 'error'>('idle');
  const pick = async (file?: File) => {
    if (!file) return;
    setState('working');
    try {
      await uploadAvatar(file); await refetchUser(); setState('idle');
    } catch { setState('error'); }
  };
  const remove = async () => { setState('working'); try { await removeAvatar(); await refetchUser(); setState('idle'); } catch { setState('error'); } };
  return (
    <div className="flex flex-wrap items-center gap-4">
      <Avatar name={user?.name || 'You'} src={user?.picture} size="xl" className="ring-2 ring-black" />
      <div className="flex flex-wrap gap-2">
        <input ref={input} type="file" accept={PHOTO_ACCEPT} className="sr-only" aria-label="Choose a photo" onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ''; }} />
        <button type="button" onClick={() => input.current?.click()} disabled={state === 'working'} className={PILL}>
          {state === 'working' ? <Loader2 size={15} className="animate-spin" /> : <Camera size={15} />} {user?.picture ? 'Change photo' : 'Add a photo'}
        </button>
        {user?.picture && <button type="button" onClick={() => void remove()} disabled={state === 'working'} className={PILL}>Remove</button>}
      </div>
      {state === 'error' && <p role="alert" className="w-full text-[14px] text-[#C42A14]">Could not save the photo. Use a PNG, JPG, WebP or GIF up to 5 MB.</p>}
    </div>
  );
}

export function AccountRows() {
  const { user } = useUserProfile();
  const method = user?.provider === 'google' ? 'Google' : user?.provider === 'github' ? 'GitHub' : 'Email and password';
  return (
    <Group>
      <Row stack title="Photo" hint="Shows next to your name in Cue, and on your video tile and the stream while your camera is off."><PhotoField /></Row>
      <Row stack title="Name" hint="Guests and the stream see this name."><NameField /></Row>
      <Row stack title="Email" hint="Sign-in and notices go here. A new address must confirm before it counts."><EmailChange /></Row>
      <Row title="Sign-in method"><p className="text-[15px] text-[#4A4E55]">{method}</p></Row>
    </Group>
  );
}

/** The host's own terms for guests: linked under the "This show is recorded" line guests agree to. */
export function TermsLinkField() {
  const { user, refetchUser } = useUserProfile();
  const saved = user?.recordingTermsUrl ?? '';
  const [url, setUrl] = useState(saved);
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  useEffect(() => { setUrl(saved); }, [saved]);
  const dirty = url.trim() !== saved;
  const save = async (e: { preventDefault: () => void }) => {
    e.preventDefault();
    if (!dirty) return;
    setState('saving');
    const r = await userApi.updateProfile({ recordingTermsUrl: url.trim() || null });
    if (!r.success) { setState('error'); return; }
    await refetchUser();
    setState('saved');
  };
  return (
    <form onSubmit={save} className="flex flex-wrap items-end gap-3">
      <label className="min-w-[240px] flex-1">
        <span className="sr-only">Link to your terms for guests</span>
        <input type="url" inputMode="url" placeholder="https://" value={url} onChange={(e) => { setUrl(e.target.value); setState('idle'); }} maxLength={300} aria-invalid={state === 'error' || undefined} aria-describedby={state === 'error' ? 'terms-error' : undefined} className={`w-full rounded-[12px] border-[1.5px] border-black px-3 py-2.5 text-[16px] ${FOCUS}`} />
      </label>
      <button type="submit" disabled={!dirty || state === 'saving'} className={PILL}>
        {state === 'saving' ? <Loader2 size={15} className="animate-spin" /> : state === 'saved' ? <Check size={15} /> : null}
        {state === 'saved' ? 'Saved' : 'Save'}
      </button>
      <span role="status" className="sr-only">{state === 'saved' ? 'Link saved' : ''}</span>
      {state === 'error' && <p id="terms-error" role="alert" className="w-full text-[14px] text-[#4A4E55]">Use a full https:// link, or leave it empty.</p>}
    </form>
  );
}
