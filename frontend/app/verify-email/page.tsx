'use client';

import { motion } from 'framer-motion';
import Link from 'next/link';
import { useState, useEffect } from 'react';
import { useSearchParams } from 'next/navigation';
import { useToast } from '@/contexts/ToastContext';
import { useMutation } from '@apollo/client/react';
import { RESEND_VERIFICATION } from '@/lib/graphql/auth';

export default function VerifyEmailPage() {
  const searchParams = useSearchParams();
  const { showToast } = useToast();
  const [email, setEmail] = useState('');
  const [resending, setResending] = useState(false);
  const [canResend, setCanResend] = useState(true);
  const [countdown, setCountdown] = useState(0);
  const [resendVerificationMutation] = useMutation(RESEND_VERIFICATION);

  useEffect(() => {
    const emailParam = searchParams.get('email');
    if (emailParam) {
      setEmail(emailParam);
    }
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
      const { data } = await resendVerificationMutation({
        variables: { email }
      }) as any;

      if (data?.resendVerification?.success) {
        showToast('success', 'Verification email sent! Please check your inbox.');
        setCanResend(false);
        setCountdown(60); // 60 second cooldown
      } else {
        showToast('error', data?.resendVerification?.message || 'Failed to resend email. Please try again.');
      }
    } catch (error: any) {
      const errorMessage = error?.graphQLErrors?.[0]?.message || error?.message || 'An error occurred. Please try again.';
      showToast('error', errorMessage);
    } finally {
      setResending(false);
    }
  };

  return (
    <div className="min-h-screen relative overflow-hidden flex items-center justify-center py-12">
      {/* Premium Animated Background */}
      <div className="fixed inset-0 z-0">
        <div className="absolute inset-0 bg-gradient-to-br from-opus-dark-900 via-opus-purple-900/10 to-opus-dark-900" />
        <div className="absolute top-1/4 left-1/4 w-[500px] h-[500px] bg-opus-purple-600/20 rounded-full blur-[128px] animate-pulse-slow" />
        <div className="absolute bottom-1/4 right-1/4 w-[600px] h-[600px] bg-opus-gold-500/15 rounded-full blur-[128px] animate-pulse-slow" style={{ animationDelay: '1s' }} />
      </div>

      {/* Content */}
      <div className="relative z-10 w-full max-w-2xl px-6">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5 }}
          className="text-center"
        >
          {/* Logo */}
          <Link href="/" className="inline-flex items-center gap-3 group mb-8">
            <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-opus-purple-600 to-opus-gold-500 flex items-center justify-center glow shadow-2xl group-hover:scale-110 transition-transform">
              <svg className="w-9 h-9 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M9 19V6l12-3v13M9 19c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zm12-3c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zM9 10l12-3" />
              </svg>
            </div>
            <span className="text-3xl font-bold gradient-text">Opus</span>
          </Link>

          {/* Main Card */}
          <div className="relative group">
            {/* Glow effect */}
            <div className="absolute -inset-4 bg-gradient-to-r from-opus-purple-600 to-opus-gold-500 rounded-[32px] blur-3xl opacity-20 group-hover:opacity-30 transition-opacity duration-500" />

            {/* Card */}
            <div className="relative glass-dark rounded-[32px] p-12 border-2 border-white/10">
              {/* Success Icon */}
              <motion.div
                initial={{ scale: 0 }}
                animate={{ scale: 1 }}
                transition={{ duration: 0.5, delay: 0.2, type: 'spring' }}
                className="inline-flex items-center justify-center w-24 h-24 rounded-full bg-gradient-to-br from-green-500 to-emerald-600 mb-6 shadow-2xl"
              >
                <svg className="w-12 h-12 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                </svg>
              </motion.div>

              {/* Heading */}
              <h1 className="text-5xl font-bold mb-4">
                Congratulations! <span className="gradient-text">🎉</span>
              </h1>

              <p className="text-2xl text-gray-300 mb-8">
                Your account has been created successfully!
              </p>

              {/* Email verification instructions */}
              <div className="glass-card rounded-2xl p-6 mb-8">
                <div className="flex items-start gap-4 mb-4">
                  <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-opus-purple-600 to-opus-gold-500 flex items-center justify-center flex-shrink-0">
                    <svg className="w-6 h-6 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
                    </svg>
                  </div>
                  <div className="text-left flex-1">
                    <h3 className="text-white font-bold mb-2">Check Your Email</h3>
                    <p className="text-gray-400 text-sm leading-relaxed">
                      We've sent a verification link to{' '}
                      <span className="text-opus-purple-400 font-semibold">{email}</span>
                    </p>
                  </div>
                </div>

                <div className="border-t border-white/10 pt-4 text-left">
                  <h4 className="text-white font-semibold mb-3 text-sm">Next Steps:</h4>
                  <ol className="space-y-2 text-gray-400 text-sm">
                    <li className="flex items-start gap-2">
                      <span className="text-opus-gold-400 font-bold">1.</span>
                      <span>Open the email from Opus (check spam if you don't see it)</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="text-opus-gold-400 font-bold">2.</span>
                      <span>Click the verification link in the email</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="text-opus-gold-400 font-bold">3.</span>
                      <span>You'll be automatically verified and ready to start creating!</span>
                    </li>
                  </ol>
                </div>
              </div>

              {/* Resend Email Button */}
              <button
                onClick={handleResendEmail}
                disabled={!canResend || resending}
                className="btn-secondary py-3 px-6 disabled:opacity-50 disabled:cursor-not-allowed mb-4"
              >
                {resending ? (
                  <span className="flex items-center justify-center gap-2">
                    <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    Sending...
                  </span>
                ) : canResend ? (
                  'Resend Verification Email'
                ) : (
                  `Resend in ${countdown}s`
                )}
              </button>

              {/* Help text */}
              <p className="text-gray-500 text-sm">
                Didn't receive the email?{' '}
                <Link href="/contact" className="text-opus-purple-400 hover:text-opus-purple-300">
                  Contact Support
                </Link>
              </p>

              {/* Divider */}
              <div className="relative my-8">
                <div className="absolute inset-0 flex items-center">
                  <div className="w-full border-t border-white/10"></div>
                </div>
                <div className="relative flex justify-center text-sm">
                  <span className="px-4 bg-opacity-0 text-gray-500">or</span>
                </div>
              </div>

              {/* Back to Home */}
              <Link href="/">
                <button className="btn-primary py-3 px-8">
                  <span className="flex items-center gap-2">
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
                    </svg>
                    Back to Home
                  </span>
                </button>
              </Link>
            </div>
          </div>

          {/* Additional Info */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.5, delay: 0.4 }}
            className="mt-8 text-sm text-gray-500"
          >
            <p>🔒 Your data is secure and encrypted • 🎁 Start with 2 hours free recording</p>
          </motion.div>
        </motion.div>
      </div>
    </div>
  );
}
