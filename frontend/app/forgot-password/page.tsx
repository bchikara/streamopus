'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { motion } from 'framer-motion';
import { ArrowLeft, Check } from 'lucide-react';
import { AuthShell, authInput, authLabel, authPrimaryBtn } from '@/components/tape/AuthShell';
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
    <AuthShell visual={{ art: 'key', line: 'Back to your studio in a minute.' }}>
      {!emailSent ? (
        <>
          <div className="mb-8">
            <h1 className="font-tape-display text-[36px] font-medium leading-tight tracking-[-0.02em]">Reset your password</h1>
            <p className="mt-2 text-sm text-[#4A4E55]">Enter your email and we&apos;ll send you a reset link</p>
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
                  <div className="h-5 w-5 animate-spin rounded-full border-2 border-white/30 border-t-white" />
                  Sending...
                </span>
              ) : (
                'Send reset link'
              )}
            </button>
          </form>

          <Link href="/signin" className="mt-6 flex items-center justify-center gap-2 text-sm text-[#4A4E55] transition-colors hover:text-black">
            <ArrowLeft size={15} /> Back to sign in
          </Link>
        </>
      ) : (
        <div className="text-center">
          <motion.div
            initial={{ scale: 0 }}
            animate={{ scale: 1 }}
            transition={{ duration: 0.5, type: 'spring' }}
            className="mx-auto mb-6 inline-flex h-20 w-20 items-center justify-center rounded-full border-2 border-black bg-[#C7F000]"
          >
            <Check size={36} strokeWidth={2.5} className="text-black" />
          </motion.div>

          <h1 className="font-tape-display text-[36px] font-medium leading-tight tracking-[-0.02em]">Check your email</h1>
          <p className="mt-3 text-sm text-[#4A4E55]">
            We&apos;ve sent a password reset link to{' '}
            <span className="font-semibold text-black">{email}</span>
          </p>

          <div className="mt-6 rounded-2xl border border-[#E3E5E8] bg-white p-5 text-left">
            <p className="text-sm text-[#4A4E55]">The link expires in 1 hour for security.</p>
            <p className="mt-2 text-sm text-[#4A4E55]">If you don&apos;t see it, check your spam folder.</p>
          </div>

          <Link href="/signin" className={`mt-7 inline-block ${authPrimaryBtn}`}>Back to sign in</Link>
        </div>
      )}
    </AuthShell>
  );
}
