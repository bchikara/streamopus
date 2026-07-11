'use client';

import { motion } from 'framer-motion';
import Link from 'next/link';
import { useState, useEffect } from 'react';
import { useSearchParams } from 'next/navigation';
import { Check, Mail } from 'lucide-react';
import { AuthShell, authPrimaryBtn, authLink } from '@/components/dark/AuthShell';
import { useToast } from '@/contexts/ToastContext';
import { authApi } from '@/lib/api';

export default function VerifyEmailPage() {
  const searchParams = useSearchParams();
  const { showToast } = useToast();
  const [email, setEmail] = useState('');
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

    setResending(true);
    try {
      const response = await authApi.resendVerification(email);

      if (response?.success) {
        showToast('success', 'Verification email sent! Please check your inbox.');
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
    <AuthShell maxWidth="max-w-xl">
      <div className="text-center">
        {/* Success Icon */}
        <motion.div
          initial={{ scale: 0 }}
          animate={{ scale: 1 }}
          transition={{ duration: 0.5, delay: 0.2, type: 'spring' }}
          className="mx-auto mb-6 inline-flex h-20 w-20 items-center justify-center rounded-full border border-[#C7F000]/30 bg-[#C7F000]/10"
        >
          <Check size={36} strokeWidth={2.5} className="text-[#C7F000]" />
        </motion.div>

        {/* Heading */}
        <h1 className="font-display text-3xl font-medium tracking-tight">
          You&apos;re almost there
        </h1>

        <p className="mt-2 text-sm text-white/55">
          Your account has been created — just one quick step left.
        </p>

        {/* Email verification instructions */}
        <div className="mt-8 rounded-2xl border border-white/[0.08] bg-white/[0.02] p-6 text-left">
          <div className="mb-4 flex items-start gap-4">
            <div className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#C7F000] to-[#6B8000] text-[#0B0A0A]">
              <Mail size={22} />
            </div>
            <div className="flex-1">
              <h3 className="font-medium text-white">Check your email</h3>
              <p className="mt-1 text-sm leading-relaxed text-white/55">
                We&apos;ve sent a verification link to{' '}
                <span className="font-medium text-[#C7F000]">{email}</span>
              </p>
            </div>
          </div>

          <div className="border-t border-white/10 pt-4">
            <h4 className="mb-3 text-sm font-medium text-white">Next steps:</h4>
            <ol className="space-y-2 text-sm text-white/55">
              <li className="flex items-start gap-2">
                <span className="font-medium text-[#C7F000]">1.</span>
                <span>Open the email from Cue (check spam if you don&apos;t see it)</span>
              </li>
              <li className="flex items-start gap-2">
                <span className="font-medium text-[#C7F000]">2.</span>
                <span>Click the verification link in the email</span>
              </li>
              <li className="flex items-start gap-2">
                <span className="font-medium text-[#C7F000]">3.</span>
                <span>You&apos;ll be verified and ready to start creating</span>
              </li>
            </ol>
          </div>
        </div>

        {/* Resend Email Button */}
        <button
          onClick={handleResendEmail}
          disabled={!canResend || resending}
          className="mt-6 w-full rounded-full border border-white/15 px-5 py-3 text-center text-sm font-medium text-white transition-colors hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {resending ? (
            <span className="flex items-center justify-center gap-2">
              <div className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />
              Sending...
            </span>
          ) : canResend ? (
            'Resend verification email'
          ) : (
            `Resend in ${countdown}s`
          )}
        </button>

        {/* Help text */}
        <p className="mt-4 text-sm text-white/50">
          Didn&apos;t receive the email?{' '}
          <Link href="/contact" className={authLink}>
            Contact support
          </Link>
        </p>

        {/* Divider */}
        <div className="relative my-7">
          <div className="absolute inset-0 flex items-center"><div className="w-full border-t border-white/10" /></div>
          <div className="relative flex justify-center text-xs">
            <span className="bg-[#161514] px-4 font-cockpit uppercase tracking-wider text-white/40">or</span>
          </div>
        </div>

        {/* Continue into the app once verified (in another tab / already done).
            If not yet verified, middleware safely bounces to /signin. */}
        <Link href="/dashboard/projects" className={`inline-block ${authPrimaryBtn}`}>I&apos;ve verified — continue</Link>
        <p className="mt-4 text-sm">
          <Link href="/" className={authLink}>Back to home</Link>
        </p>
      </div>
    </AuthShell>
  );
}
