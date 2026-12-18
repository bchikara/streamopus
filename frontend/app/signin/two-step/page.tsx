'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { AuthShell, authInput, authLabel, authLink, authPrimaryBtn } from '@/components/tape/AuthShell';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { rememberToken } from '@/lib/auth/rememberToken';
import { safeRedirect } from '@/lib/auth/safeRedirect';
import { pendingSignIn, verifyCode } from '@/lib/auth/twoStepApi';
import { CHECKBOX } from '@/components/tape/ui';

/**
 * The second step of a sign-in (GitHub's "Two-factor authentication" page and
 * Google's "2-Step Verification"): one box for the 6-digit code, a quiet way
 * to use a recovery code instead, and "Remember this device for 30 days".
 * Its own small page, never a modal over the password form. Nothing is signed
 * in until the code is right (backend services/twoStep/gate.ts); a wrong code
 * says so in place, and after 5 the person starts again from the password.
 */

type View = 'checking' | 'ready' | 'gone';

function afterPath(serverRedirect: string | null): string {
  const asked = new URLSearchParams(window.location.search).get('redirect');
  return safeRedirect(serverRedirect || asked);
}

export default function TwoStepPage() {
  const router = useRouter();
  const { refetchUser } = useUserProfile();
  const [view, setView] = useState<View>('checking');
  const [recovery, setRecovery] = useState(false);
  const [code, setCode] = useState('');
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  useEffect(() => { void pendingSignIn().then((w) => setView(w ? 'ready' : 'gone')); }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setProblem('');
    const r = await verifyCode(code.trim(), remember);
    if (!r.ok) {
      setBusy(false);
      if (r.code === 'restart' || r.code === 'expired') { setView('gone'); return; }
      setProblem(r.message);
      return;
    }
    rememberToken(r.value.accessToken);
    await refetchUser();
    router.push(afterPath(r.value.redirect));
  };

  if (view === 'gone') {
    return (
      <AuthShell visual={{ art: 'story', line: 'Your studio is right where you left it.' }}>
        <h1 className="font-tape-display text-[32px] font-medium leading-tight text-black">Sign in again</h1>
        <p className="mt-3 text-[15px] text-[#4A4E55]">This sign-in took too long or had too many wrong codes. Start again with your password or email link.</p>
        <Link href="/signin" className={`mt-6 inline-flex ${authPrimaryBtn}`}>Back to sign in</Link>
      </AuthShell>
    );
  }
  return (
    <AuthShell visual={{ art: 'story', line: 'Your studio is right where you left it.' }}>
      <div className="mb-6">
        <h1 className="font-tape-display text-[32px] font-medium leading-tight text-black">Two-step sign-in</h1>
        <p className="mt-2 text-[15px] text-[#4A4E55]">
          {recovery ? 'Enter one of your recovery codes. Each works once.' : 'Open your authenticator app and enter the 6-digit code for Cue.'}
        </p>
      </div>
      <form onSubmit={(e) => void submit(e)} className="space-y-4" aria-busy={view === 'checking'}>
        <div>
          <label htmlFor="two-step-code" className={authLabel}>{recovery ? 'Recovery code' : 'Code'}</label>
          <input
            id="two-step-code" value={code} onChange={(e) => setCode(e.target.value.slice(0, 12))} autoFocus
            inputMode={recovery ? 'text' : 'numeric'} autoComplete="one-time-code" spellCheck={false}
            placeholder={recovery ? 'xxxxx-xxxxx' : '123456'} aria-invalid={Boolean(problem) || undefined} aria-describedby={problem ? 'two-step-error' : undefined}
            className={`${authInput} font-mono tracking-[0.2em]`}
          />
        </div>
        <label className="flex items-center gap-2 text-sm text-[#4A4E55]">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className={CHECKBOX} />
          Remember this device for 30 days
        </label>
        {problem && <p id="two-step-error" role="alert" className="rounded-[12px] border-[1.5px] border-[#FF3B1F] bg-white px-3 py-2 text-[14px] text-[#C42A14]">{problem}</p>}
        <button type="submit" disabled={busy || view !== 'ready' || code.trim().length < 6} className={authPrimaryBtn}>
          {busy ? <span className="flex items-center justify-center gap-2"><Loader2 size={18} className="animate-spin" aria-hidden />Checking</span> : 'Verify'}
        </button>
      </form>
      <p className="mt-6 text-center text-sm text-[#4A4E55]">
        {recovery ? 'Have your phone?' : 'Lost your phone?'}{' '}
        <button type="button" onClick={() => { setRecovery(!recovery); setCode(''); setProblem(''); }} className={authLink}>
          {recovery ? 'Use the authenticator app' : 'Use a recovery code'}
        </button>
      </p>
      <p className="mt-2 text-center text-sm text-[#4A4E55]">No codes left? <Link href="/contact" className={authLink}>Contact support</Link> to get back in.</p>
    </AuthShell>
  );
}
