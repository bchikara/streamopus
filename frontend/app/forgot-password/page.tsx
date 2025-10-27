'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { motion } from 'framer-motion';
import { useAuth } from '@/contexts/auth';
import { useToast } from '@/contexts/ToastContext';

export default function ForgotPasswordPage() {
  const { forgotPassword, loading } = useAuth();
  const { showToast } = useToast();
  const [email, setEmail] = useState('');
  const [emailSent, setEmailSent] = useState(false);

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

    const response = await forgotPassword(email);

    if (response.success) {
      setEmailSent(true);
      showToast('success', response.message || 'Password reset link sent! Please check your email.');
    } else {
      showToast('error', response.message || 'Failed to send reset link. Please try again.');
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
      <div className="relative z-10 w-full max-w-md px-6">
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
            <div className="relative glass-dark rounded-[32px] p-8 border-2 border-white/10">
              {/* Header */}
              <div className="text-center mb-8">
                <h2 className="text-3xl font-bold mb-2">Reset your password</h2>
                <p className="text-gray-400">
                  Enter your email and we will send you a reset link
                </p>
              </div>

              {!emailSent ? (
                <>
                  {/* Form */}
                  <form onSubmit={handleSubmit} className="space-y-6">
                    <div>
                      <label htmlFor="email" className="block text-sm font-medium text-gray-300 mb-2 text-left">
                        Email address
                      </label>
                      <input
                        type="email"
                        id="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        className="w-full px-4 py-3 rounded-xl bg-white/5 border border-white/10 text-white placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-opus-purple-500/50 focus:border-transparent transition-all"
                        placeholder="you@example.com"
                        disabled={loading}
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={loading}
                      className="btn-primary w-full py-3 disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {loading ? (
                        <span className="flex items-center justify-center gap-2">
                          <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                          Sending...
                        </span>
                      ) : (
                        'Send Reset Link'
                      )}
                    </button>
                  </form>

                  {/* Divider */}
                  <div className="relative my-6">
                    <div className="absolute inset-0 flex items-center">
                      <div className="w-full border-t border-white/10"></div>
                    </div>
                  </div>

                  {/* Back to login */}
                  <Link href="/login">
                    <button className="btn-secondary w-full py-3">
                      <span className="flex items-center justify-center gap-2">
                        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
                        </svg>
                        Back to Login
                      </span>
                    </button>
                  </Link>
                </>
              ) : (
                <>
                  {/* Success Icon */}
                  <motion.div
                    initial={{ scale: 0 }}
                    animate={{ scale: 1 }}
                    transition={{ duration: 0.5, type: 'spring' }}
                    className="inline-flex items-center justify-center w-24 h-24 rounded-full bg-gradient-to-br from-green-500 to-emerald-600 mb-6 shadow-2xl"
                  >
                    <svg className="w-12 h-12 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                    </svg>
                  </motion.div>

                  <h2 className="text-3xl font-bold mb-3">Check your email! 📧</h2>
                  <p className="text-gray-300 mb-6">
                    We have sent a password reset link to{' '}
                    <span className="text-opus-purple-400 font-semibold">{email}</span>
                  </p>

                  {/* Instructions */}
                  <div className="glass-card rounded-2xl p-6 mb-8 text-left">
                    <p className="text-gray-400 text-sm mb-4">
                      The link will expire in 1 hour for security reasons.
                    </p>
                    <p className="text-gray-400 text-sm">
                      If you don't see the email, please check your spam folder.
                    </p>
                  </div>

                  {/* Back to Login */}
                  <Link href="/login">
                    <button className="btn-primary w-full py-3">
                      Back to Login
                    </button>
                  </Link>
                </>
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
