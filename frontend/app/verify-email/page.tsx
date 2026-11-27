'use client';

import { motion } from 'framer-motion';
import Link from 'next/link';
import { useState, useEffect } from 'react';
import { useSearchParams } from 'next/navigation';
import { Check, Mail } from 'lucide-react';
import { AuthShell, authPrimaryBtn, authLink, authInput, authLabel } from '@/components/tape/AuthShell';
import { useToast } from '@/contexts/ToastContext';
import { authApi } from '@/lib/api';
import { safeRedirect } from '@/lib/auth/safeRedirect';

export default function VerifyEmailPage() {
  const searchParams = useSearchParams();
  const { showToast } = useToast();
  const [email, setEmail] = useState('');
  const emailFromLink = Boolean(searchParams.get('email'));
  const [resending, setResending] = useState(false);
  const [canResend, setCanResend] = useState(true);
  const [countdown, setCountdown] = useState(0);

  useEffect(() => {
    const emailParam = searchParams.get('email');
    if (emailParam) setEmail(emailParam);
  }, [searchParams]);

  useEffect(() => {
    if (countdown > 0) {
      const timer = setTimeout(() => setCountdown(countdown - 1), 1000);
      return () => clearTimeout(timer);
    } else if (countdown === 0 && !canResend) {
      setCanResend(true);
    }
  }, [countdown, canResend]);

  const handleResendEmail = async () => {
    if (!canResend) return;
    if (!/\S+@\S+\.\S+/.test(email)) {
      showToast('error', 'Enter the email address you signed up with.');
      return;
    }

    setResending(true);
    try {
      // The page they were heading to rides along with the new link (checked here and on the server).
      const redirect = searchParams.get('redirect');
      const response = await authApi.resendVerification(email, redirect ? safeRedirect(redirect) : null);

      if (response?.success) {
        showToast('success', 'If that address is waiting to be verified, a new link is on its way.');
        setCanResend(false);
        setCountdown(60);
      } else {
        showToast('error', response?.message || 'Failed to resend email. Please try again.');
      }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : undefined;
      showToast('error', message || 'An error occurred. Please try again.');
    } finally {
      setResending(false);
    }
  };

  return (
    <AuthShell visual={{ art: 'letter', line: 'One click and your studio is ready.' }}>
      <div className="text-center">
        {/* Success Icon */}
        <motion.div
          initial={{ scale: 0 }}
          animate={{ scale: 1 }}
          transition={{ duration: 0.5, delay: 0.2, type: 'spring' }}
          className="mx-auto mb-6 inline-flex h-20 w-20 items-center justify-center rounded-full border-2 border-black bg-[#C7F000]"
        >
          <Check size={36} strokeWidth={2.5} className="text-black" />
        </motion.div>

        {/* Heading */}
        <h1 className="font-tape-display text-[36px] font-medium leading-tight tracking-[-0.02em]">
          {email ? 'Check your email' : 'Get a new link'}
        </h1>

        <p className="mt-2 text-sm text-[#4A4E55]">
          {email ? 'One quick step left. If you already had an account, the email says how to sign in.' : 'Enter the address you signed up with and we will send a fresh verification link.'}
        </p>
        {!emailFromLink && (
          <div className="mt-6 text-left">
            <label htmlFor="resend-email" className={authLabel}>Email address</label>
            <input id="resend-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} className={authInput} placeholder="you@example.com" autoComplete="email" />
          </div>
        )}

        {/* Email verification instructions */}
        <div className="mt-8 rounded-2xl border border-[#E3E5E8] bg-white p-6 text-left">
          <div className="mb-4 flex items-start gap-4">
            <div className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-xl border-2 border-black bg-[#C7F000] text-black">
              <Mail size={22} />
            </div>
            <div className="flex-1">
              <h3 className="font-medium text-black">Check your email</h3>
              <p className="mt-1 text-sm leading-relaxed text-[#4A4E55]">
                {email ? <>We send the link to <span className="font-semibold text-black">{email}</span>. It works once, for 24 hours.</> : 'The link works once, for 24 hours.'}
              </p>
            </div>
          </div>

          <div className="border-t border-[#E3E5E8] pt-4">
            <h4 className="mb-3 text-sm font-medium text-black">Next steps:</h4>
            <ol className="space-y-2 text-sm text-[#4A4E55]">
              <li className="flex items-start gap-2">
                <span className="font-semibold text-black">1.</span>
                <span>Open the email from Cue (check spam if you don&apos;t see it)</span>
              </li>
              <li className="flex items-start gap-2">
                <span className="font-semibold text-black">2.</span>
                <span>Click the verification link in the email</span>
              </li>
              <li className="flex items-start gap-2">
                <span className="font-semibold text-black">3.</span>
                <span>You&apos;ll be verified and ready to start creating</span>
              </li>
            </ol>
          </div>
        </div>

        {/* Resend Email Button */}
        <button
          onClick={handleResendEmail}
          disabled={!canResend || resending}
          className="mt-6 w-full rounded-full border border-[#E3E5E8] px-5 py-3 text-center text-sm font-medium text-black transition-colors hover:border-black disabled:cursor-not-allowed disabled:opacity-50"
        >
          {resending ? (
            <span className="flex items-center justify-center gap-2">
              <div className="h-4 w-4 animate-spin rounded-full border-2 border-[#C9CDD2] border-t-black" />
              Sending...
            </span>
          ) : canResend ? (
            'Resend verification email'
          ) : (
            `Resend in ${countdown}s`
          )}
        </button>

        {/* Help text */}
        <p className="mt-4 text-sm text-[#4A4E55]">
          Didn&apos;t receive the email?{' '}
          <Link href="/contact" className={authLink}>
            Contact support
          </Link>
        </p>

        {/* Divider */}
        <div className="relative my-7">
          <div className="absolute inset-0 flex items-center"><div className="w-full border-t border-[#E3E5E8]" /></div>
          <div className="relative flex justify-center text-xs">
            <span className="bg-[#F6F7F8] px-4 text-[#4A4E55]">or</span>
          </div>
        </div>

        {/* Continue into the app once verified (in another tab / already done).
            If not yet verified, middleware safely bounces to /signin. */}
        <Link href="/dashboard" className={`inline-block ${authPrimaryBtn}`}>I&apos;ve verified — continue</Link>
        <p className="mt-4 text-sm">
          <Link href="/" className={authLink}>Back to home</Link>
        </p>
      </div>
    </AuthShell>
  );
}
