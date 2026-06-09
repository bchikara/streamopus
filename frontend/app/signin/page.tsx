'use client';

import { logger } from '@/lib/logger';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { motion } from 'framer-motion';
import { Radio, Scissors, Video, Star } from 'lucide-react';
import { AuthShell, authInput, authInputError, authLabel, authPrimaryBtn, authLink } from '@/components/dark/AuthShell';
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
    const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
    // Skip entirely when unconfigured — avoids GSI's "Missing client_id" console
    // error in environments without an OAuth client set.
    if (!clientId) return;

    const initializeGoogle = () => {
      if (window.google?.accounts?.id) {
        try {
          window.google!.accounts!.id!.initialize({
            client_id: clientId,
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
                width: buttonDiv.offsetWidth || 360,
                text: 'continue_with',
                shape: 'pill',
                logo_alignment: 'center',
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

  const aside = (
    <div>
      <h1 className="font-display text-5xl font-medium leading-[1.05] tracking-tight">
        Welcome back to <span className="text-[#C7F000]">Cue</span>
      </h1>
      <p className="mt-4 text-lg text-white/60">
        Your studio is right where you left it. Sign in to record, go live, and ship your next clip.
      </p>

      <div className="mt-10 space-y-6">
        {[
          { Icon: Video, title: 'Pick up your recordings', description: 'Drafts, takes, and projects waiting for you' },
          { Icon: Radio, title: 'Jump back on air', description: 'Multistream to every platform in one click' },
          { Icon: Scissors, title: 'Clips, already cut', description: 'Your latest highlights are ready to post' },
        ].map(({ Icon, title, description }, index) => (
          <motion.div
            key={index}
            initial={{ opacity: 0, x: -20 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.5, delay: 0.2 + index * 0.1 }}
            className="flex items-start gap-4"
          >
            <div className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#C7F000] to-[#6B8000] text-[#0A0807]">
              <Icon size={20} />
            </div>
            <div>
              <h3 className="font-medium text-white">{title}</h3>
              <p className="mt-0.5 text-sm text-white/55">{description}</p>
            </div>
          </motion.div>
        ))}
      </div>

      <div className="mt-10 rounded-2xl border border-white/[0.08] bg-white/[0.02] p-6">
        <div className="flex items-center gap-4">
          <div className="flex -space-x-2">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="flex h-10 w-10 items-center justify-center rounded-full border-2 border-[#0A0807] bg-gradient-to-br from-[#C7F000] to-[#6B8000] text-sm font-semibold text-[#0A0807]">
                {String.fromCharCode(64 + i)}
              </div>
            ))}
          </div>
          <div>
            <div className="flex gap-0.5">
              {[1, 2, 3, 4, 5].map((i) => (
                <Star key={i} size={15} className="fill-[#C7F000] text-[#C7F000]" />
              ))}
            </div>
            <p className="mt-1 text-sm font-medium text-white/70">Loved by 10,000+ creators</p>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <AuthShell aside={aside}>
      {/* Header */}
      <div className="mb-8 text-center">
        <h1 className="font-display text-3xl font-medium tracking-tight text-white">Welcome back</h1>
        <p className="mt-2 text-sm text-white/55">Sign in to continue to your studio</p>
      </div>

      {/* Google Sign-In Button */}
      <div className="mb-6 flex justify-center">
        <div id="googleSignInButton" className="flex w-full justify-center"></div>
      </div>

      <div className="relative my-6">
        <div className="absolute inset-0 flex items-center"><div className="w-full border-t border-white/10" /></div>
        <div className="relative flex justify-center text-xs">
          <span className="bg-[#121010] px-4 font-cockpit uppercase tracking-wider text-white/40">Or continue with email</span>
        </div>
      </div>

      {/* Sign In Form */}
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label htmlFor="email" className={authLabel}>Email address</label>
          <input
            type="email"
            id="email"
            name="email"
            value={formData.email}
            onChange={handleChange}
            className={`${authInput} ${errors.email ? authInputError : ''}`}
            placeholder="you@example.com"
          />
          {errors.email && <p className="mt-1 text-sm text-[#FF6B60]">{errors.email}</p>}
        </div>

        <div>
          <label htmlFor="password" className={authLabel}>Password</label>
          <input
            type="password"
            id="password"
            name="password"
            value={formData.password}
            onChange={handleChange}
            className={`${authInput} ${errors.password ? authInputError : ''}`}
            placeholder="Enter your password"
          />
          {errors.password && <p className="mt-1 text-sm text-[#FF6B60]">{errors.password}</p>}
        </div>

        <div className="flex items-center justify-between">
          <label className="flex items-center gap-2 text-sm text-white/70">
            <input
              type="checkbox"
              name="rememberMe"
              checked={formData.rememberMe}
              onChange={handleChange}
              className="h-4 w-4 rounded border-white/20 bg-white/5 accent-[#C7F000]"
            />
            Remember me
          </label>
          <Link href="/forgot-password" className={`text-sm ${authLink}`}>Forgot password?</Link>
        </div>

        <motion.button
          type="submit"
          disabled={loading}
          whileHover={{ scale: loading ? 1 : 1.02 }}
          whileTap={{ scale: loading ? 1 : 0.98 }}
          className={authPrimaryBtn}
        >
          {loading ? (
            <span className="flex items-center justify-center gap-2">
              <div className="h-5 w-5 animate-spin rounded-full border-2 border-[#0A0807]/30 border-t-[#0A0807]" />
              Signing in...
            </span>
          ) : (
            'Sign in'
          )}
        </motion.button>
      </form>

      {/* Sign Up Link */}
      <p className="mt-6 text-center text-sm text-white/50">
        Don&apos;t have an account?{' '}
        <Link href="/signup" className={`font-medium ${authLink}`}>Sign up</Link>
      </p>
    </AuthShell>
  );
}
