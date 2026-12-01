'use client';

import { motion } from 'framer-motion';
import Link from 'next/link';
import { useState, useEffect, useRef } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useToast } from '@/contexts/ToastContext';
import { authApi } from '@/lib/api';
import { safeRedirect } from '@/lib/auth/safeRedirect';
import { rememberToken } from '@/lib/auth/rememberToken';
import { Check, X } from 'lucide-react';
import { AuthShell, authLink, authPrimaryBtn } from '@/components/tape/AuthShell';

export default function VerifyTokenPage() {
  const params = useParams();
  const router = useRouter();
  const { showToast } = useToast();
  const [status, setStatus] = useState<Status>('verifying');
  const [attempt, setAttempt] = useState(0);
  const [, setMessage] = useState('');
  const started = useRef(-1);

  useEffect(() => {
    const verifyEmail = async () => {
      try {
        const token = params.token as string;
        const response = await authApi.verifyEmail(token);

        if (response?.success) {
          const isAlreadyVerified = response.message?.toLowerCase().includes('already verified');

          if (isAlreadyVerified) {
            setStatus('already-verified');
            setMessage('Your email is already verified!');
            showToast('info', 'Your email is already verified. You can sign in now.');
          } else {
            // Verifying signs the person in (httpOnly cookie). Keep the token the way a password
            // sign-in does, or the studio and the token renewal treat them as signed out.
            const signedIn = (response.data as { accessToken?: unknown } | undefined)?.accessToken;
            if (typeof signedIn === 'string' && signedIn) rememberToken(signedIn);
            setStatus('success');
            setMessage('Email verified successfully!');
            showToast('success', 'Email verified successfully! Redirecting to sign in...');
            // The page they were heading to when they signed up, kept with the link (server utils/returnPath).
            const kept = (response.data as { redirect?: unknown } | undefined)?.redirect;
            const back = typeof kept === 'string' ? safeRedirect(kept, '') : '';
            setTimeout(() => router.push(back ? `/signin?redirect=${encodeURIComponent(back)}` : '/signin'), 3000);
          }
        } else if (!response?.status || response.status >= 500 || response.status === 429) {
          // Cue did not answer or had a fault: the link is not to blame.
          setStatus('unreachable');
        } else {
          setStatus('error');
          setMessage(response?.message || 'Verification failed. The link may be invalid or expired.');
          showToast('error', response?.message || 'Verification failed. Please try again.');
        }
      } catch (error: unknown) {
        setStatus('error');
        const errorMessage =
          (error instanceof Error ? error.message : undefined) ||
          'An error occurred during verification. Please try again.';
        setMessage(errorMessage);
        showToast('error', errorMessage);
      }
    };

    if (params.token && started.current !== attempt) {
      started.current = attempt;
      setStatus('verifying');
      verifyEmail();
    }
  }, [params.token, router, showToast, attempt]);

  const copy = {
    verifying: { title: 'Verifying your email', detail: 'This takes a second.' },
    success: { title: 'Email verified', detail: 'You are all set. Taking you to sign in now.' },
    'already-verified': { title: 'Already verified', detail: 'Your email was verified earlier. You can sign in.' },
    error: { title: 'This link did not work', detail: 'Each link works once, for 24 hours. If you already used it, just sign in; otherwise send yourself a new one.' },
    unreachable: { title: 'Can’t verify right now', detail: 'Cue can’t be reached at the moment. Your link is probably fine, so try again in a moment.' },
  }[status];

  return (
    <AuthShell visual={status === 'unreachable' ? { art: 'letter', line: 'Your link will keep. Try again in a moment.' } : status === 'error' ? { art: 'letter', line: 'Links expire. A fresh one is a click away.' } : { art: 'verified', line: 'You are in. Time to record.' }}>
      <div className="text-center" aria-live="polite">
        <StatusIcon status={status} />
        <h1 className="mt-6 font-tape-display text-[34px] font-medium leading-tight tracking-[-0.02em]">{copy.title}</h1>
        <p className="mx-auto mt-3 max-w-[36ch] text-[16px] leading-relaxed text-[#4A4E55]">{copy.detail}</p>
        <div className="mt-8 grid gap-3">
          {(status === 'success' || status === 'already-verified') && (
            <Link href="/signin" className={authPrimaryBtn}>Go to sign in</Link>
          )}
          {status === 'unreachable' && <button type="button" onClick={() => setAttempt((n) => n + 1)} className={authPrimaryBtn}>Try again</button>}
          {status === 'error' && (
            <>
              <Link href="/verify-email" className={authPrimaryBtn}>Send a new link</Link>
              <Link href="/signin" className={`text-[15px] ${authLink}`}>Sign in</Link>
            </>
          )}
        </div>
      </div>
    </AuthShell>
  );
}

type Status = 'verifying' | 'success' | 'error' | 'already-verified' | 'unreachable';

function StatusIcon({ status }: { status: Status }) {
  if (status === 'verifying') {
    return (
      <span className="mx-auto grid h-20 w-20 place-items-center rounded-full border-2 border-black bg-white">
        <span className="h-9 w-9 animate-spin rounded-full border-[3px] border-[#C9CDD2] border-t-black" />
      </span>
    );
  }
  const ok = status !== 'error' && status !== 'unreachable';
  return (
    <motion.span
      initial={{ scale: 0.6, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      transition={{ type: 'spring', duration: 0.5 }}
      className={`mx-auto grid h-20 w-20 place-items-center rounded-full border-2 border-black ${ok ? 'bg-[#C7F000] text-black' : 'bg-[#FF3B1F] text-white'}`}
    >
      {ok ? <Check size={36} strokeWidth={2.6} /> : <X size={36} strokeWidth={2.6} />}
    </motion.span>
  );
}
