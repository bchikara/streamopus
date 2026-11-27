'use client';

import { useCallback, useEffect, useState } from 'react';
import { Check, Github, KeyRound, Loader2, Mail } from 'lucide-react';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { authApi, type SignInMethods as Methods } from '@/lib/api';
import { BTN_PRIMARY, BTN_SECONDARY, FOCUS } from '../ui';
import { ReauthNote } from './EmailChange';

/**
 * Settings > Account > Sign-in methods (GitHub "Password and authentication",
 * Linear "Connected accounts"): every way into the account in one list, each
 * Google/GitHub identity with Unlink. The last way in cannot be removed;
 * unlinking asks for the password, or a sign-in in the last 10 minutes.
 * Server: services/linkedIdentities.ts.
 */

type Identity = Methods['identities'][number];
const FIELD = `block w-full max-w-[320px] rounded-[12px] border-[1.5px] border-black px-3 py-2.5 text-[16px] ${FOCUS}`;
const providerName = (p: Identity['provider']) => (p === 'google' ? 'Google' : 'GitHub');
const since = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) || d.getTime() === 0 ? '' : `Linked ${d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })}`;
};

function UnlinkForm({ identity, hasPassword, onDone, onCancel }: { identity: Identity; hasPassword: boolean; onDone: (m: Methods) => void; onCancel: () => void }) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [reauth, setReauth] = useState<'password' | 'recent-sign-in' | null>(null);
  const [message, setMessage] = useState('');
  const submit = async (e: { preventDefault: () => void }) => {
    e.preventDefault();
    setBusy(true); setReauth(null); setMessage('');
    const r = await authApi.unlinkIdentity(identity.provider, identity.providerId, hasPassword ? password : undefined);
    setBusy(false);
    const refusal = (r as { reauth?: 'password' | 'recent-sign-in' }).reauth;
    if (refusal) { setReauth(refusal); return; }
    if (!r.success || !r.data) { setMessage(r.message || 'Could not unlink. Try again.'); return; }
    onDone(r.data);
  };
  return (
    <form onSubmit={submit} className="mt-3 space-y-3">
      <p className="text-[14px] text-[#4A4E55]">You will no longer sign in with this {providerName(identity.provider)} account. Signing in with a {providerName(identity.provider)} account that uses your Cue address links it again, and we email you when that happens.</p>
      {hasPassword && (
        <label className="block text-[14px]">Your password
          <input type="password" autoComplete="current-password" required value={password} onChange={(e) => { setPassword(e.target.value); setReauth(null); }} className={`mt-1.5 ${FIELD}`} />
        </label>
      )}
      {reauth && <ReauthNote reason={reauth} />}
      {message && <p role="alert" className="text-[14px] text-[#4A4E55]">{message}</p>}
      <div className="flex gap-2">
        <button type="button" onClick={onCancel} className={BTN_SECONDARY}>Keep it</button>
        <button type="submit" disabled={busy || (hasPassword && !password)} className={BTN_SECONDARY}>
          {busy && <Loader2 size={15} className="animate-spin" />} Unlink {providerName(identity.provider)}
        </button>
      </div>
    </form>
  );
}

function MethodRow({ icon, title, detail, action }: { icon: React.ReactNode; title: string; detail: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-3 py-3">
      <span aria-hidden className="flex h-9 w-9 items-center justify-center rounded-full border-[1.5px] border-black bg-white">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-medium">{title}</span>
        {detail && <span className="block truncate text-[13px] text-[#4A4E55]">{detail}</span>}
      </span>
      {action}
    </div>
  );
}

export function SignInMethods() {
  const [methods, setMethods] = useState<Methods | null>(null);
  const [failed, setFailed] = useState(false);
  const [unlinking, setUnlinking] = useState<string | null>(null);
  const [done, setDone] = useState('');
  const load = useCallback(async () => {
    const r = await authApi.signInMethods();
    if (r.success && r.data) { setMethods(r.data); setFailed(false); } else setFailed(true);
  }, []);
  useEffect(() => { void load(); }, [load]);

  if (failed) return <p className="text-[15px] text-[#4A4E55]">Could not load your sign-in methods. <button type="button" onClick={() => void load()} className={`font-semibold text-black underline ${FOCUS}`}>Try again</button></p>;
  if (!methods) return <p className="flex items-center gap-2 text-[15px] text-[#4A4E55]"><Loader2 size={15} className="animate-spin" /> Loading</p>;
  const total = methods.identities.length + (methods.password ? 1 : 0);
  const key = (i: Identity) => `${i.provider}:${i.providerId}`;

  return (
    <div>
      <ul className="divide-y divide-[#E3E5E8]">
        {methods.password && <li><MethodRow icon={<Mail size={16} />} title="Email and password" detail="Change it under Sign-in & security." /></li>}
        {methods.identities.map((i) => (
          <li key={key(i)}>
            <MethodRow
              icon={i.provider === 'github' ? <Github size={16} /> : <KeyRound size={16} />}
              title={providerName(i.provider)}
              detail={[i.email, since(i.linkedAt)].filter(Boolean).join(' · ')}
              action={unlinking === key(i) ? undefined : total > 1
                ? <button type="button" onClick={() => { setUnlinking(key(i)); setDone(''); }} className={BTN_SECONDARY}>Unlink</button>
                : <span className="text-[13px] text-[#4A4E55]">Your only way in</span>}
            />
            {unlinking === key(i) && (
              <UnlinkForm identity={i} hasPassword={methods.password} onCancel={() => setUnlinking(null)}
                onDone={(m) => { setMethods(m); setUnlinking(null); setDone(`${providerName(i.provider)} unlinked.`); }} />
            )}
          </li>
        ))}
      </ul>
      {!methods.password && total === 1 && <p className="mt-2 text-[14px] text-[#4A4E55]">To unlink it, add a password first (Sign-in &amp; security).</p>}
      {done && <p role="status" className="mt-2 flex items-center gap-2 text-[14px]"><Check size={15} /> {done}</p>}
    </div>
  );
}

/** A Google/GitHub-only account sets a first password (needs a sign-in in the last 10 minutes). */
export function AddPassword() {
  const { refetchUser } = useUserProfile();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [state, setState] = useState<'idle' | 'saving' | 'done'>('idle');
  const [reauth, setReauth] = useState<'password' | 'recent-sign-in' | null>(null);
  const [message, setMessage] = useState('');
  const submit = async (e: { preventDefault: () => void }) => {
    e.preventDefault();
    setState('saving'); setReauth(null); setMessage('');
    const r = await authApi.addPassword(password);
    const refusal = (r as { reauth?: 'password' | 'recent-sign-in' }).reauth;
    if (refusal) { setReauth(refusal); setState('idle'); return; }
    const firstError = (r as { errors?: Array<{ msg?: string }> }).errors?.[0]?.msg;
    if (!r.success) { setMessage(firstError || r.message || 'Could not add the password. Try again.'); setState('idle'); return; }
    setState('done'); setPassword('');
    void refetchUser();
  };
  if (state === 'done') return <p role="status" className="flex items-center gap-2 text-[15px]"><Check size={15} /> Password added. You can now also sign in with your email and password.</p>;
  return (
    <div>
      <p className="text-[15px] text-[#4A4E55]">You sign in with Google or GitHub. Add a password to also sign in with your email.</p>
      {!open && <button type="button" onClick={() => setOpen(true)} className={`mt-3 ${BTN_SECONDARY}`}>Add a password</button>}
      {open && (
        <form onSubmit={submit} className="mt-3 space-y-3">
          <label className="block text-[14px]">New password
            <input type="password" autoComplete="new-password" required minLength={8} value={password} onChange={(e) => { setPassword(e.target.value); setMessage(''); }} aria-describedby="add-password-hint" className={`mt-1.5 ${FIELD}`} />
          </label>
          <p id="add-password-hint" className="text-[13px] text-[#4A4E55]">At least 8 characters, with an uppercase letter, a lowercase letter and a number.</p>
          {reauth && <ReauthNote reason={reauth} />}
          {message && <p role="alert" className="text-[14px] text-[#C42A14]">{message}</p>}
          <div className="flex gap-2">
            <button type="button" onClick={() => { setOpen(false); setPassword(''); setReauth(null); }} className={BTN_SECONDARY}>Cancel</button>
            <button type="submit" disabled={state === 'saving' || password.length < 8} className={BTN_PRIMARY}>
              {state === 'saving' && <Loader2 size={15} className="animate-spin" />} Add password
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
