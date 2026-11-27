'use client';

import { logger } from '@/lib/logger';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { motion } from 'framer-motion';
import { AuthShell, authInput, authInputError, authLabel, authPrimaryBtn, authLink } from '@/components/tape/AuthShell';
import { useAuth } from '@/contexts/auth';
import { useToast } from '@/contexts/ToastContext';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { safeRedirect } from '@/lib/auth/safeRedirect';

const GOOGLE_ENABLED = Boolean(process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID);
/** Google Identity must be initialised once per page load; React dev mode mounts effects twice. */
let gsiInitialized = false;
let gsiPrompted = false;

/** Where to go once signed in: the page that sent them here (this site only, lib/auth/safeRedirect), else home. */
function afterSignInPath(): string {
  return safeRedirect(new URLSearchParams(window.location.search).get('redirect'));
}

export default function SignInPage() {
  const router = useRouter();
  const { login, googleLogin } = useAuth();
  const { showToast } = useToast();
  const { refetchUser } = useUserProfile();

  const [formData, setFormData] = useState({
    email: '',
    password: '',
    rememberMe: true,
  });

  const [errors, setErrors] = useState<{ [key: string]: string }>({});
  const [loading, setLoading] = useState(false);

  // Check for session expiration message
  React.useEffect(() => {
    if (typeof window !== 'undefined') {
      const urlParams = new URLSearchParams(window.location.search);
      let ended = false;
      try { ended = sessionStorage.getItem('cue:signed-out') === 'expired'; sessionStorage.removeItem('cue:signed-out'); } catch { /* private mode */ }
      if (urlParams.get('expired') === 'true' || ended) {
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
      const result = await login(formData.email, formData.password, formData.rememberMe);

      if (result.success) {
        showToast('success', 'Sign in successful! Redirecting...');

        // Fetch user data immediately after successful login
        await refetchUser();

        setTimeout(() => {
          router.push(afterSignInPath());
        }, 1000);
      } else {
        // On the page, not only a toast: a failed sign-in must stay readable until they try again.
        setErrors((prev) => ({ ...prev, form: result.message || 'Sign in failed. Please try again.', unverified: result.unverified ? '1' : '' }));
      }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'An error occurred. Please try again.';
      setErrors((prev) => ({ ...prev, form: message }));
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
          router.push(afterSignInPath());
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
          if (!gsiInitialized) window.google!.accounts!.id!.initialize({
            client_id: clientId,
            callback: handleGoogleSuccess,
            auto_select: false,
            cancel_on_tap_outside: true,
          });
          gsiInitialized = true;

          // Render the Google Sign-In button
          const buttonDiv = document.getElementById('googleSignInButton');
          if (buttonDiv) {
            // Clear any existing content
            buttonDiv.innerHTML = '';

            window.google!.accounts!.id!.renderButton(
              buttonDiv,
              {
                theme: 'outline',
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
            if (!gsiPrompted) { gsiPrompted = true; window.google!.accounts!.id!.prompt(); }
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
    <AuthShell visual={{ art: 'story', line: 'Your studio is right where you left it.' }}>
      {/* Header */}
      <div className="mb-8">
        <h1 className="font-tape-display text-[36px] font-medium leading-tight tracking-[-0.02em] text-black">Sign in to Cue</h1>
        <p className="mt-2 text-sm text-[#4A4E55]">Sign in to continue to your studio</p>
      </div>

      {GOOGLE_ENABLED && (
        <>
      {/* Google Sign-In Button */}
      <div className="mb-6 flex justify-center">
        <div id="googleSignInButton" className="flex w-full justify-center"></div>
      </div>

      <div className="relative my-6">
        <div className="absolute inset-0 flex items-center"><div className="w-full border-t border-[#E3E5E8]" /></div>
        <div className="relative flex justify-center text-xs">
          <span className="bg-white px-4 text-[#6B6F76]">Or continue with email</span>
        </div>
      </div>
        </>
      )}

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
            aria-invalid={Boolean(errors.email) || undefined} aria-describedby={errors.email ? 'email-error' : undefined} className={`${authInput} ${errors.email ? authInputError : ''}`}
            placeholder="you@example.com"
          />
          {errors.email && <p id="email-error" className="mt-1 text-sm text-[#C42A14]">{errors.email}</p>}
        </div>

        <div>
          <label htmlFor="password" className={authLabel}>Password</label>
          <input
            type="password"
            id="password"
            name="password"
            value={formData.password}
            onChange={handleChange}
            aria-invalid={Boolean(errors.password) || undefined} aria-describedby={errors.password ? 'password-error' : undefined} className={`${authInput} ${errors.password ? authInputError : ''}`}
            placeholder="Enter your password"
          />
          {errors.password && <p id="password-error" className="mt-1 text-sm text-[#C42A14]">{errors.password}</p>}
        </div>

        <div className="flex items-center justify-between">
          <label className="flex items-center gap-2 text-sm text-[#4A4E55]">
            <input
              type="checkbox"
              name="rememberMe"
              checked={formData.rememberMe}
              onChange={handleChange}
              className="h-4 w-4 rounded border-[#E3E5E8] bg-white accent-[#C7F000]"
            />
            Keep me signed in
          </label>
          <Link href="/forgot-password" className={`text-sm ${authLink}`}>Forgot password?</Link>
        </div>

        {errors.form && (
          <p role="alert" className="mb-3 rounded-[12px] border-[1.5px] border-[#FF3B1F] bg-white px-3 py-2 text-[14px] text-[#C42A14]">
            {errors.form}
            {errors.unverified && <> <Link href={`/verify-email?email=${encodeURIComponent(formData.email)}`} className={`font-medium ${authLink}`}>Send a new link</Link></>}
          </p>
        )}
        <motion.button
          type="submit"
          disabled={loading}
          whileHover={{ scale: loading ? 1 : 1.02 }}
          whileTap={{ scale: loading ? 1 : 0.98 }}
          className={authPrimaryBtn}
        >
          {loading ? (
            <span className="flex items-center justify-center gap-2">
              <div className="h-5 w-5 animate-spin rounded-full border-2 border-white/30 border-t-white" />
              Signing in...
            </span>
          ) : (
            'Sign in'
          )}
        </motion.button>
      </form>

      {/* Sign Up Link */}
      <p className="mt-6 text-center text-sm text-[#4A4E55]">
        Don&apos;t have an account?{' '}
        <Link href="/signup" className={`font-medium ${authLink}`}>Sign up</Link>
      </p>
    </AuthShell>
  );
}
