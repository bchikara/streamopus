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
import { Group, Row } from './parts';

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
        <input value={name} onChange={(e) => { setName(e.target.value); setState('idle'); }} maxLength={80} className={`w-full rounded-[12px] border-[1.5px] border-black px-3 py-2.5 text-[16px] ${FOCUS}`} />
      </label>
      <button type="submit" disabled={!dirty || state === 'saving'} className={PILL}>
        {state === 'saving' ? <Loader2 size={15} className="animate-spin" /> : state === 'saved' ? <Check size={15} /> : null}
        {state === 'saved' ? 'Saved' : 'Save'}
      </button>
      {state === 'error' && <p role="alert" className="w-full text-[14px] text-[#C42A14]">Could not save. Try again.</p>}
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
      {state === 'error' && <p role="alert" className="mt-2 text-[14px] text-[#C42A14]">Could not send the email. Try again later.</p>}
    </div>
  );
}

export function DeleteAccount() {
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
  const go = async () => {
    if (!window.confirm('Sign out on every device, including this one?')) return;
    setBusy(true);
    const token = localStorage.getItem('token');
    await fetch(`${API_BASE_URL}/api/auth/logout-everywhere`, { method: 'POST', credentials: 'include', headers: token ? { Authorization: `Bearer ${token}` } : {} }).catch(() => undefined);
    await logout().catch(() => undefined);
    router.replace('/signin');
  };
  return <button type="button" onClick={() => void go()} disabled={busy} className={PILL}><LogOut size={15} /> {busy ? 'Signing out…' : 'Sign out everywhere'}</button>;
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

/** Crops to a centred square and shrinks to 512 px before upload (Slack and Discord crop to a circle the same way). */
async function squareJpeg(file: File): Promise<Blob> {
  const img = await createImageBitmap(file);
  const side = Math.min(img.width, img.height);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = Math.min(512, side);
  canvas.getContext('2d')!.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('crop failed'))), 'image/jpeg', 0.9));
}

export function PhotoField() {
  const { user, refetchUser } = useUserProfile();
  const input = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<'idle' | 'working' | 'error'>('idle');
  const send = async (method: 'POST' | 'DELETE', body?: FormData) => {
    const token = localStorage.getItem('token');
    const r = await fetch(`${API_BASE_URL}/api/user/avatar`, { method, body, credentials: 'include', headers: token ? { Authorization: `Bearer ${token}` } : {} });
    if (!r.ok) throw new Error(String(r.status));
    await refetchUser();
  };
  const pick = async (file?: File) => {
    if (!file) return;
    setState('working');
    try {
      const form = new FormData();
      form.append('file', await squareJpeg(file), 'photo.jpg');
      await send('POST', form); setState('idle');
    } catch { setState('error'); }
  };
  const remove = async () => { setState('working'); try { await send('DELETE'); setState('idle'); } catch { setState('error'); } };
  return (
    <div className="flex flex-wrap items-center gap-4">
      <Avatar name={user?.name || 'You'} src={user?.picture} size="xl" className="ring-2 ring-black" />
      <div className="flex flex-wrap gap-2">
        <input ref={input} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="sr-only" aria-label="Choose a photo" onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ''; }} />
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
      <Row stack title="Photo" hint="Shows next to your name in Cue."><PhotoField /></Row>
      <Row stack title="Name" hint="Guests and the stream see this name."><NameField /></Row>
      <Row title="Email"><p className="text-[15px] text-[#4A4E55]">{user?.email}</p></Row>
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
        <input type="url" inputMode="url" placeholder="https://" value={url} onChange={(e) => { setUrl(e.target.value); setState('idle'); }} maxLength={300} className={`w-full rounded-[12px] border-[1.5px] border-black px-3 py-2.5 text-[16px] ${FOCUS}`} />
      </label>
      <button type="submit" disabled={!dirty || state === 'saving'} className={PILL}>
        {state === 'saving' ? <Loader2 size={15} className="animate-spin" /> : state === 'saved' ? <Check size={15} /> : null}
        {state === 'saved' ? 'Saved' : 'Save'}
      </button>
      {state === 'error' && <p role="alert" className="w-full text-[14px] text-[#4A4E55]">Use a full https:// link, or leave it empty.</p>}
    </form>
  );
}
