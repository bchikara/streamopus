'use client';

import { motion } from 'framer-motion';
import Link from 'next/link';
import { useState, useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useToast } from '@/contexts/ToastContext';
import { useMutation } from '@apollo/client/react';
import { VERIFY_EMAIL } from '@/lib/graphql/auth';

export default function VerifyTokenPage() {
  const params = useParams();
  const router = useRouter();
  const { showToast } = useToast();
  const [status, setStatus] = useState<'verifying' | 'success' | 'error' | 'already-verified'>('verifying');
  const [message, setMessage] = useState('');
  const [verifyEmailMutation] = useMutation(VERIFY_EMAIL);

  useEffect(() => {
    const verifyEmail = async () => {
      try {
        const token = params.token as string;

        const { data } = await verifyEmailMutation({
          variables: { token }
        }) as any;

        if (data?.verifyEmail?.success) {
          // Check if user was already verified (by checking the message or a specific field)
          const isAlreadyVerified = data.verifyEmail.message?.toLowerCase().includes('already verified');

          if (isAlreadyVerified) {
            setStatus('already-verified');
            setMessage('Your email is already verified!');
            showToast('info', 'Your email is already verified. You can sign in now.');
          } else {
            setStatus('success');
            setMessage('Email verified successfully!');
            showToast('success', 'Email verified successfully! Redirecting to login...');
            // Redirect to login after 3 seconds
            setTimeout(() => {
              router.push('/login');
            }, 3000);
          }
        } else {
          setStatus('error');
          setMessage(data?.verifyEmail?.message || 'Verification failed. The link may be invalid or expired.');
          showToast('error', data?.verifyEmail?.message || 'Verification failed. Please try again.');
        }
      } catch (error: any) {
        setStatus('error');
        const errorMessage = error?.graphQLErrors?.[0]?.message || error?.message || 'An error occurred during verification. Please try again.';
        setMessage(errorMessage);
        showToast('error', errorMessage);
      }
    };

    if (params.token) {
      verifyEmail();
    }
  }, [params.token, router, verifyEmailMutation, showToast]);

  const getStatusIcon = () => {
    switch (status) {
      case 'verifying':
        return (
          <div className="w-24 h-24 rounded-full bg-gradient-to-br from-opus-purple-600 to-opus-gold-500 flex items-center justify-center mb-6 shadow-2xl">
            <div className="w-12 h-12 border-4 border-white/30 border-t-white rounded-full animate-spin" />
          </div>
        );
      case 'success':
        return (
          <motion.div
            initial={{ scale: 0 }}
            animate={{ scale: 1 }}
            transition={{ duration: 0.5, type: 'spring' }}
            className="w-24 h-24 rounded-full bg-gradient-to-br from-green-500 to-emerald-600 flex items-center justify-center mb-6 shadow-2xl"
          >
            <svg className="w-12 h-12 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
            </svg>
          </motion.div>
        );
      case 'already-verified':
        return (
          <motion.div
            initial={{ scale: 0 }}
            animate={{ scale: 1 }}
            transition={{ duration: 0.5, type: 'spring' }}
            className="w-24 h-24 rounded-full bg-gradient-to-br from-blue-500 to-cyan-600 flex items-center justify-center mb-6 shadow-2xl"
          >
            <svg className="w-12 h-12 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
          </motion.div>
        );
      case 'error':
        return (
          <motion.div
            initial={{ scale: 0 }}
            animate={{ scale: 1 }}
            transition={{ duration: 0.5, type: 'spring' }}
            className="w-24 h-24 rounded-full bg-gradient-to-br from-red-500 to-rose-600 flex items-center justify-center mb-6 shadow-2xl"
          >
            <svg className="w-12 h-12 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </motion.div>
        );
    }
  };

  const getStatusTitle = () => {
    switch (status) {
      case 'verifying':
        return 'Verifying Your Email...';
      case 'success':
        return 'Email Verified! 🎉';
      case 'already-verified':
        return 'Already Verified ✓';
      case 'error':
        return 'Verification Failed';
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
              {/* Status Icon */}
              {getStatusIcon()}

              {/* Title */}
              <h1 className="text-5xl font-bold mb-4">
                {getStatusTitle()}
              </h1>

              {/* Message */}
              <p className="text-2xl text-gray-300 mb-8">
                {message}
              </p>

              {/* Additional Info based on status */}
              {status === 'success' && (
                <div className="glass-card rounded-2xl p-6 mb-8">
                  <div className="flex items-center justify-center gap-2 mb-4">
                    <svg className="w-5 h-5 text-green-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
                    </svg>
                    <p className="text-white font-semibold">You're all set!</p>
                  </div>
                  <p className="text-gray-400 text-sm">
                    Redirecting you to the login page in a few seconds...
                  </p>
                </div>
              )}

              {status === 'already-verified' && (
                <div className="glass-card rounded-2xl p-6 mb-8">
                  <p className="text-gray-400 text-sm">
                    Your email was verified previously. You can now sign in to your account.
                  </p>
                </div>
              )}

              {status === 'error' && (
                <div className="glass-card rounded-2xl p-6 mb-8 border border-red-500/20">
                  <p className="text-gray-400 text-sm mb-4">
                    The verification link may have expired or is invalid.
                  </p>
                  <p className="text-gray-400 text-sm">
                    Please try signing up again or contact support if the problem persists.
                  </p>
                </div>
              )}

              {/* Action Buttons */}
              {status !== 'verifying' && (
                <div className="flex gap-4 justify-center">
                  {(status === 'success' || status === 'already-verified') && (
                    <Link href="/login">
                      <button className="btn-primary py-3 px-8">
                        <span className="flex items-center gap-2">
                          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 16l-4-4m0 0l4-4m-4 4h14m-5 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h7a3 3 0 013 3v1" />
                          </svg>
                          Go to Login
                        </span>
                      </button>
                    </Link>
                  )}

                  {status === 'error' && (
                    <>
                      <Link href="/signup">
                        <button className="btn-primary py-3 px-8">
                          Sign Up Again
                        </button>
                      </Link>
                      <Link href="/">
                        <button className="btn-secondary py-3 px-8">
                          Back to Home
                        </button>
                      </Link>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Additional Info */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.5, delay: 0.4 }}
            className="mt-8 text-sm text-gray-500"
          >
            <p>🔒 Your data is secure and encrypted</p>
          </motion.div>
        </motion.div>
      </div>
    </div>
  );
}
