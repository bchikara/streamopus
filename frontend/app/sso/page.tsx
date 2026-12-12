'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { AuthShell, authInput, authLabel, authLink, authPrimaryBtn } from '@/components/tape/AuthShell';
import { safeRedirect } from '@/lib/auth/safeRedirect';
import { startSignIn } from '@/lib/sso/api';

/**
 * "Sign in with SSO" (adv-sso). Slack's and Notion's work sign-in: one field,
 * the work email; its domain finds the workspace's identity provider and the
 * browser goes there. An address without SSO is told so in place, with the
 * way back to the ordinary sign-in.
 */

export default function SsoSignInPage() {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [redirect, setRedirect] = useState<string | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    setEmail(q.get('email') ?? '');
    const r = q.get('redirect');
    setRedirect(r ? safeRedirect(r) : null);
  }, []);
  const go = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/\S+@\S+\.\S+/.test(email)) { setProblem('Enter your work email.'); return; }
    setBusy(true); setProblem('');
    const r = await startSignIn(email.trim(), redirect);
    if (r.ok) { window.location.assign(r.value); return; }
    setBusy(false);
    setProblem(r.message);
  };
  return (
    <AuthShell visual={{ art: 'key', line: 'Your team signs in the way it already does at work.' }}>
      <h1 className="font-tape-display text-[36px] font-medium leading-tight tracking-[-0.02em] text-black">Sign in with SSO</h1>
      <p className="mt-2 text-sm text-[#4A4E55]">Use the work email your organization set up with Cue.</p>
      <form onSubmit={(e) => void go(e)} className="mt-8 space-y-4">
        <div>
          <label htmlFor="sso-email" className={authLabel}>Work email</label>
          <input id="sso-email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} className={authInput} placeholder="you@company.com" data-testid="sso-email" />
        </div>
        {problem && <p role="alert" className="rounded-[12px] border-[1.5px] border-[#FF3B1F] bg-white px-3 py-2 text-[14px] text-[#C42A14]">{problem}</p>}
        <button type="submit" disabled={busy} className={authPrimaryBtn} data-testid="sso-continue">
          {busy ? <Loader2 size={18} className="animate-spin" aria-hidden /> : null} Continue
        </button>
      </form>
      <p className="mt-6 text-center text-sm"><Link href="/signin" className={authLink}>Sign in another way</Link></p>
    </AuthShell>
  );
}
