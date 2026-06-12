'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { motion } from 'framer-motion';
import { ArrowLeft, Check } from 'lucide-react';
import { AuthShell, authInput, authLabel, authPrimaryBtn } from '@/components/dark/AuthShell';
import { useAuth } from '@/contexts/auth';
import { useToast } from '@/contexts/ToastContext';

export default function ForgotPasswordPage() {
  const { forgotPassword } = useAuth();
  const { showToast } = useToast();
  const [email, setEmail] = useState('');
  const [emailSent, setEmailSent] = useState(false);
  // local submit state — NOT the global auth-bootstrap `loading` (which is true
  // on mount while the session is validated, and would falsely show "Sending…").
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!email) {
      showToast('error', 'Please enter your email address');
      return;
    }

    if (!/\S+@\S+\.\S+/.test(email)) {
      showToast('error', 'Please enter a valid email address');
      return;
    }

    setSubmitting(true);
    try {
      const response = await forgotPassword(email);

      if (response.success) {
        setEmailSent(true);
        showToast('success', response.message || 'Password reset link sent! Please check your email.');
      } else {
        showToast('error', response.message || 'Failed to send reset link. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShell>
      {!emailSent ? (
        <>
          <div className="mb-8 text-center">
            <h1 className="font-display text-3xl font-medium tracking-tight">Reset your password</h1>
            <p className="mt-2 text-sm text-white/55">Enter your email and we&apos;ll send you a reset link</p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-5">
            <div>
              <label htmlFor="email" className={authLabel}>Email address</label>
              <input
                type="email"
                id="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={authInput}
                placeholder="you@example.com"
                disabled={submitting}
              />
            </div>

            <button type="submit" disabled={submitting} className={authPrimaryBtn}>
              {submitting ? (
                <span className="flex items-center justify-center gap-2">
                  <div className="h-5 w-5 animate-spin rounded-full border-2 border-[#0B0A0A]/30 border-t-[#0B0A0A]" />
                  Sending...
                </span>
              ) : (
                'Send reset link'
              )}
            </button>
          </form>

          <Link href="/signin" className="mt-6 flex items-center justify-center gap-2 text-sm text-white/55 transition-colors hover:text-white">
            <ArrowLeft size={15} /> Back to sign in
          </Link>
        </>
      ) : (
        <div className="text-center">
          <motion.div
            initial={{ scale: 0 }}
            animate={{ scale: 1 }}
            transition={{ duration: 0.5, type: 'spring' }}
            className="mx-auto mb-6 inline-flex h-20 w-20 items-center justify-center rounded-full border border-[#C7F000]/30 bg-[#C7F000]/10"
          >
            <Check size={36} strokeWidth={2.5} className="text-[#C7F000]" />
          </motion.div>

          <h1 className="font-display text-3xl font-medium tracking-tight">Check your email</h1>
          <p className="mt-3 text-sm text-white/60">
            We&apos;ve sent a password reset link to{' '}
            <span className="font-medium text-[#C7F000]">{email}</span>
          </p>

          <div className="mt-6 rounded-2xl border border-white/[0.08] bg-white/[0.02] p-5 text-left">
            <p className="text-sm text-white/50">The link expires in 1 hour for security.</p>
            <p className="mt-2 text-sm text-white/50">If you don&apos;t see it, check your spam folder.</p>
          </div>

          <Link href="/signin" className={`mt-7 inline-block ${authPrimaryBtn}`}>Back to sign in</Link>
        </div>
      )}
    </AuthShell>
  );
}
