'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Check, Loader2, Mail, X } from 'lucide-react';
import { AuthShell, authPrimaryBtn } from '@/components/tape/AuthShell';
import { authApi } from '@/lib/api';
import { TalkToPerson } from '@/components/support';

/**
 * Confirms a new account email from the link sent to that address. A button,
 * not an automatic call on load: mail scanners open links, and this one is
 * single use. Server: controllers/emailChangeController.ts confirmEmailChange.
 */

type Status = 'ready' | 'working' | 'done' | 'expired' | 'taken' | 'managed' | 'unreachable';

const COPY: Record<Status, { title: string; detail: string }> = {
  ready: { title: 'Confirm your new email', detail: 'Your Cue account will use this address from now on. Every device is signed out, so you sign in again with it.' },
  working: { title: 'Confirming', detail: 'This takes a second.' },
  done: { title: 'Email changed', detail: 'Sign in with your new address. We told your old address too.' },
  expired: { title: 'This link did not work', detail: 'Each link works once, for 1 hour. Start the change again from Settings.' },
  managed: { title: 'Your organization manages this address', detail: 'Your organization manages this email address; change it in your identity provider. Your email was not changed.' },
  taken: { title: 'That address is taken', detail: 'Another account started using this address. Your email was not changed.' },
  unreachable: { title: 'Can’t confirm right now', detail: 'Cue can’t be reached at the moment. Your link is probably fine, so try again in a moment.' },
};

export default function EmailChangePage() {
  const params = useParams();
  const token = typeof params.token === 'string' ? params.token : '';
  const [status, setStatus] = useState<Status>(token ? 'ready' : 'expired');

  const confirm = async () => {
    setStatus('working');
    const r = await authApi.confirmEmailChange(token);
    if (r.success) {
      try { localStorage.removeItem('token'); } catch { /* private mode */ }
      setStatus('done');
    } else if (!r.status || r.status >= 500 || r.status === 429) setStatus('unreachable');
    else setStatus(r.code === 'taken' ? 'taken' : r.code === 'managed' ? 'managed' : 'expired');
  };

  const copy = COPY[status];
  const bad = status === 'expired' || status === 'taken' || status === 'managed' || status === 'unreachable';
  return (
    <AuthShell visual={{ art: bad ? 'letter' : 'verified', line: bad ? 'A fresh link is a click away.' : 'Same account, new address.' }}>
      <div className="text-center" aria-live="polite">
        <span className={`mx-auto grid h-20 w-20 place-items-center rounded-full border-2 border-black ${bad ? 'bg-[#FF3B1F] text-black' : 'bg-[#C7F000] text-black'}`}>
          {status === 'working' ? <Loader2 size={34} className="animate-spin" /> : status === 'done' ? <Check size={36} strokeWidth={2.6} /> : bad ? <X size={36} strokeWidth={2.6} /> : <Mail size={34} />}
        </span>
        <h1 className="mt-6 font-tape-display text-[34px] font-medium leading-tight tracking-[-0.02em]">{copy.title}</h1>
        <p className="mx-auto mt-3 max-w-[36ch] text-[16px] leading-relaxed text-[#4A4E55]">{copy.detail}</p>
        <div className="mt-8 grid gap-3">
          {(status === 'ready' || status === 'working') && <button type="button" onClick={() => void confirm()} disabled={status === 'working'} className={authPrimaryBtn}>Confirm new email</button>}
          {status === 'unreachable' && <button type="button" onClick={() => void confirm()} className={authPrimaryBtn}>Try again</button>}
          {status === 'done' && <Link href="/signin" className={authPrimaryBtn}>Sign in</Link>}
          {(status === 'expired' || status === 'taken') && <Link href="/dashboard/settings?s=account" className={authPrimaryBtn}>Open Settings</Link>}
          {bad && <TalkToPerson className="text-[15px]" />}
        </div>
      </div>
    </AuthShell>
  );
}
