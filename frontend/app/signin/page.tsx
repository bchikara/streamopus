'use client';

import { logger } from '@/lib/logger';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { motion } from 'framer-motion';
import { useAuth } from '@/contexts/auth';
import { useToast } from '@/contexts/ToastContext';
import { useUserProfile } from '@/contexts/UserProfileContext';

export default function SignInPage() {
  const router = useRouter();
  const { login, googleLogin } = useAuth();
  const { showToast } = useToast();
  const { refetchUser } = useUserProfile();

  const [formData, setFormData] = useState({
    email: '',
    password: '',
    rememberMe: false,
  });

  const [errors, setErrors] = useState<{ [key: string]: string }>({});
  const [loading, setLoading] = useState(false);

  // Check for session expiration message
  React.useEffect(() => {
    if (typeof window !== 'undefined') {
      const urlParams = new URLSearchParams(window.location.search);
      if (urlParams.get('expired') === 'true') {
        showToast('warning', 'Your session has expired. Please sign in again.');
        // Clean up the URL
        window.history.replaceState({}, '', '/signin');
      }
    }
  }, [showToast]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, value, type, checked } = e.target;
    setFormData((prev) => ({
      ...prev,
      [name]: type === 'checkbox' ? checked : value,
    }));
    // Clear error when user starts typing
    if (errors[name]) {
      setErrors((prev) => ({ ...prev, [name]: '' }));
    }
  };

  const validateForm = () => {
    const newErrors: { [key: string]: string } = {};

    if (!formData.email) {
      newErrors.email = 'Email is required';
    } else if (!/\S+@\S+\.\S+/.test(formData.email)) {
      newErrors.email = 'Please enter a valid email';
    }

    if (!formData.password) {
      newErrors.password = 'Password is required';
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!validateForm()) return;

    setLoading(true);

    try {
      const result = await login(formData.email, formData.password);

      if (result.success) {
        showToast('success', 'Sign in successful! Redirecting...');

        // Fetch user data immediately after successful login
        await refetchUser();

        setTimeout(() => {
          router.push('/dashboard');
        }, 1000);
      } else {
        showToast('error', result.message || 'Sign in failed. Please try again.');
      }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'An error occurred. Please try again.';
      showToast('error', message);
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSuccess = React.useCallback(async (response: { credential: string }) => {
    try {
      const result = await googleLogin(response.credential);

      if (result.success) {
        showToast('success', 'Google sign in successful! Redirecting...');

        // Fetch user data immediately after successful login
        await refetchUser();

        setTimeout(() => {
          router.push('/dashboard');
        }, 1000);
      } else {
        showToast('error', result.message || 'Google sign in failed');
      }
    } catch {
      showToast('error', 'Google sign in failed. Please try again.');
    }
  }, [googleLogin, showToast, router, refetchUser]);

  // Load Google Sign-In
  React.useEffect(() => {
    const initializeGoogle = () => {
      if (window.google?.accounts?.id) {
        try {
          window.google!.accounts!.id!.initialize({
            client_id: process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID || '',
            callback: handleGoogleSuccess,
            auto_select: false,
            cancel_on_tap_outside: true,
          });

          // Render the Google Sign-In button
          const buttonDiv = document.getElementById('googleSignInButton');
          if (buttonDiv) {
            // Clear any existing content
            buttonDiv.innerHTML = '';

            window.google!.accounts!.id!.renderButton(
              buttonDiv,
              {
                theme: 'filled_black',
                size: 'large',
                width: 400,
                text: 'continue_with',
                shape: 'rectangular',
                logo_alignment: 'left',
              }
            );
          } else {
            logger.error('Google Sign-In button div not found');
          }

          // Only show One Tap prompt if still on signin page
          if (window.location.pathname === '/signin') {
            window.google!.accounts!.id!.prompt();
          }
        } catch (error) {
          logger.error('Error initializing Google Sign-In:', error);
        }
      } else {
        // If Google library not loaded yet, try again
        setTimeout(initializeGoogle, 100);
      }
    };

    // Check if script already exists
    const existingScript = document.querySelector('script[src="https://accounts.google.com/gsi/client"]');

    if (existingScript) {
      // Script exists, wait a bit to ensure it's loaded
      setTimeout(initializeGoogle, 100);
    } else {
      // Load the script
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      script.onload = () => {
        initializeGoogle();
      };
      script.onerror = (error) => {
        logger.error('Failed to load Google Sign-In script:', error);
      };
      document.body.appendChild(script);
    }
  }, [handleGoogleSuccess]);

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
        {/* Logo */}
        <motion.div
          initial={{ opacity: 0, y: -20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5 }}
          className="mb-8 text-center"
        >
          <Link href="/" className="inline-flex items-center gap-3 group">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-opus-purple-600 to-opus-gold-500 flex items-center justify-center glow shadow-2xl group-hover:scale-110 transition-transform">
              <svg className="w-7 h-7 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M9 19V6l12-3v13M9 19c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zm12-3c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zM9 10l12-3" />
              </svg>
            </div>
            <span className="text-2xl font-bold gradient-text">Opus</span>
          </Link>
        </motion.div>

        {/* Card */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: 0.1 }}
          className="relative group"
        >
          {/* Glow effect */}
          <div className="absolute -inset-4 bg-gradient-to-r from-opus-purple-600 to-opus-gold-500 rounded-[32px] blur-3xl opacity-20 group-hover:opacity-30 transition-opacity duration-500" />

          {/* Glass container */}
          <div className="relative glass-dark rounded-[32px] p-10 border-2 border-white/10">
            {/* Header */}
            <div className="text-center mb-8">
              <h2 className="text-3xl font-bold mb-2 text-white">Welcome Back</h2>
              <p className="text-gray-400">
                Sign in to continue to your recordings
              </p>
            </div>

          {/* Google Sign-In Button */}
          <div className="mb-6 px-4">
            <div id="googleSignInButton" className="w-full flex justify-center"></div>
          </div>

          <div className="relative my-6">
            <div className="absolute inset-0 flex items-center">
              <div className="w-full border-t border-white/10"></div>
            </div>
            <div className="relative flex justify-center text-sm">
              <span className="px-4 bg-opacity-0 text-gray-400">Or continue with email</span>
            </div>
          </div>

          {/* Sign In Form */}
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="email" className="block text-sm font-medium text-gray-300 mb-2">
                Email address
              </label>
              <input
                type="email"
                id="email"
                name="email"
                value={formData.email}
                onChange={handleChange}
                className={`w-full px-4 py-3 rounded-xl bg-white/5 border ${
                  errors.email ? 'border-red-500/50' : 'border-white/10'
                } text-white placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-opus-purple-500/50 focus:border-transparent transition-all`}
                placeholder="you@example.com"
              />
              {errors.email && (
                <p className="mt-1 text-sm text-red-400">{errors.email}</p>
              )}
            </div>

            <div>
              <label htmlFor="password" className="block text-sm font-medium text-gray-300 mb-2">
                Password
              </label>
              <input
                type="password"
                id="password"
                name="password"
                value={formData.password}
                onChange={handleChange}
                className={`w-full px-4 py-3 rounded-xl bg-white/5 border ${
                  errors.password ? 'border-red-500/50' : 'border-white/10'
                } text-white placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-opus-purple-500/50 focus:border-transparent transition-all`}
                placeholder="Enter your password"
              />
              {errors.password && (
                <p className="mt-1 text-sm text-red-400">{errors.password}</p>
              )}
            </div>

            <div className="flex items-center justify-between">
              <label className="flex items-center">
                <input
                  type="checkbox"
                  name="rememberMe"
                  checked={formData.rememberMe}
                  onChange={handleChange}
                  className="opus-checkbox"
                />
                <span className="ml-2 text-sm text-gray-300">Remember me</span>
              </label>
              <Link
                href="/forgot-password"
                className="text-sm text-opus-purple-400 hover:text-opus-purple-300 transition-colors"
              >
                Forgot password?
              </Link>
            </div>

            <motion.button
              type="submit"
              disabled={loading}
              whileHover={{ scale: loading ? 1 : 1.02 }}
              whileTap={{ scale: loading ? 1 : 0.98 }}
              className="btn-primary w-full py-3 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {loading ? (
                <span className="flex items-center justify-center gap-2">
                  <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  Signing in...
                </span>
              ) : (
                'Sign In'
              )}
            </motion.button>
          </form>

          {/* Sign Up Link */}
          <p className="mt-6 text-center text-sm text-gray-400">
            Do not have an account?{' '}
            <Link
              href="/signup"
              className="text-opus-purple-400 hover:text-opus-purple-300 font-medium transition-colors"
            >
              Sign up
            </Link>
          </p>
        </div>
      </motion.div>
    </div>
    </div>
  );
}
