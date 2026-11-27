'use client';

import { logger } from '@/lib/logger';

import Link from 'next/link';
import { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { safeRedirect } from '@/lib/auth/safeRedirect';
import { AuthShell, authInput, authInputError, authLabel, authPrimaryBtn, authLink } from '@/components/tape/AuthShell';
import { useAuth } from '@/contexts/auth';
import { useToast } from '@/contexts/ToastContext';
import { useUserProfile } from '@/contexts/UserProfileContext';

const GOOGLE_ENABLED = Boolean(process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID);
/** Google Identity must be initialised once per page load; React dev mode mounts effects twice. */
let gsiInitialized = false;

export default function SignupPage() {
  const { signup, googleLogin } = useAuth();
  const { showToast } = useToast();
  const router = useRouter();
  const { refetchUser } = useUserProfile();
  const [formData, setFormData] = useState({
    fullName: '',
    email: '',
    password: '',
    confirmPassword: '',
    agreeToTerms: false,
  });
  const [isLoading, setIsLoading] = useState(false);
  const [errors, setErrors] = useState<{ [key: string]: string }>({});

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const value = e.target.type === 'checkbox' ? (e.target as HTMLInputElement).checked : e.target.value;
    setFormData({ ...formData, [e.target.name]: value });
    // Clear errors
    if (errors[e.target.name]) {
      setErrors((prev) => ({ ...prev, [e.target.name]: '' }));
    }
  };

  const validateForm = () => {
    const newErrors: { [key: string]: string } = {};

    if (!formData.fullName.trim()) {
      newErrors.fullName = 'Name is required';
    } else if (formData.fullName.trim().length < 2) {
      newErrors.fullName = 'Name must be at least 2 characters';
    }

    if (!formData.email) {
      newErrors.email = 'Email is required';
    } else if (!/\S+@\S+\.\S+/.test(formData.email)) {
      newErrors.email = 'Please enter a valid email';
    }

    if (!formData.password) {
      newErrors.password = 'Password is required';
    } else if (formData.password.length < 8) {
      newErrors.password = 'Password must be at least 8 characters';
    } else if (!/(?=.*[a-z])(?=.*[A-Z])(?=.*\d)/.test(formData.password)) {
      newErrors.password = 'Password must contain uppercase, lowercase, and number';
    }

    if (!formData.confirmPassword) {
      newErrors.confirmPassword = 'Please confirm your password';
    } else if (formData.password !== formData.confirmPassword) {
      newErrors.confirmPassword = 'Passwords do not match';
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!validateForm()) return;

    if (!formData.agreeToTerms) {
      showToast('error', 'Please accept the terms and conditions');
      return;
    }

    setIsLoading(true);

    try {
      const result = await signup({
        name: formData.fullName,
        email: formData.email,
        password: formData.password,
      });

      if (result.success) {
        // Same answer whether or not the address already has an account (the email says which).
        showToast('success', 'Check your email to finish signing up.');
        // Redirect to verification page
        setTimeout(() => {
          router.push(`/verify-email?email=${encodeURIComponent(formData.email)}`);
        }, 1000);
      } else {
        setErrors((prev) => ({ ...prev, form: result.message || 'Sign up failed. Please try again.' }));
      }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : '';
      setErrors((prev) => ({ ...prev, form: message || 'Something went wrong. Please try again.' }));
    } finally {
      setIsLoading(false);
    }
  };

  const handleGoogleSuccess = useCallback(async (response: { credential: string }) => {
    try {
      const result = await googleLogin(response.credential);

      if (result.success) {
        showToast('success', 'Google sign up successful! Redirecting...');

        // Fetch user data immediately after successful signup
        await refetchUser();

        setTimeout(() => {
          router.push(safeRedirect(new URLSearchParams(window.location.search).get('redirect')));
        }, 1000);
      } else {
        showToast('error', result.message || 'Google sign up failed');
      }
    } catch {
      showToast('error', 'Google sign up failed. Please try again.');
    }
  }, [googleLogin, showToast, router, refetchUser]);

  // Load Google Sign-In
  useEffect(() => {
    const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
    // Skip entirely when unconfigured — avoids GSI's "Missing client_id" error.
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
          const buttonDiv = document.getElementById('googleSignUpButton');
          if (buttonDiv) {
            // Clear any existing content
            buttonDiv.innerHTML = '';

            window.google!.accounts!.id!.renderButton(
              buttonDiv,
              {
                theme: 'outline',
                size: 'large',
                width: buttonDiv.offsetWidth || 360,
                text: 'signup_with',
                shape: 'pill',
                logo_alignment: 'center',
              }
            );
          } else {
            logger.error('Google Sign-Up button div not found');
          }
        } catch (error) {
          logger.error('Error initializing Google Sign-Up:', error);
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
        logger.error('Failed to load Google Sign-Up script:', error);
      };
      document.body.appendChild(script);
    }
  }, [handleGoogleSuccess]);


  return (
    <AuthShell visual={{ art: 'firstShow', line: 'Your first episode is one invite away.', note: 'Free to start, no card needed.' }}>
      <div className="mb-8">
        <h1 className="font-tape-display text-[36px] font-medium leading-tight tracking-[-0.02em]">Create your account</h1>
        <p className="mt-2 text-sm text-[#4A4E55]">Get started with Cue in seconds</p>
      </div>

      {GOOGLE_ENABLED && (
        <>
      {/* Google Sign-Up Button */}
      <div className="mb-6 flex justify-center">
        <div id="googleSignUpButton" className="flex w-full justify-center"></div>
      </div>

      <div className="relative my-6">
        <div className="absolute inset-0 flex items-center"><div className="w-full border-t border-[#E3E5E8]" /></div>
        <div className="relative flex justify-center text-xs">
          <span className="bg-white px-4 text-[#6B6F76]">Or sign up with email</span>
        </div>
      </div>
        </>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        {/* Full Name */}
        <div>
          <label htmlFor="fullName" className={authLabel}>Full name</label>
          <input
            id="fullName"
            type="text"
            name="fullName"
            value={formData.fullName}
            onChange={handleChange}
            required
            aria-invalid={Boolean(errors.fullName) || undefined} aria-describedby={errors.fullName ? 'fullName-error' : undefined} className={`${authInput} ${errors.fullName ? authInputError : ''}`}
            placeholder="John Doe"
          />
          {errors.fullName && <p id="fullName-error" className="mt-1 text-sm text-[#C42A14]">{errors.fullName}</p>}
        </div>

        {/* Email */}
        <div>
          <label htmlFor="email" className={authLabel}>Email address</label>
          <input
            id="email"
            type="email"
            name="email"
            value={formData.email}
            onChange={handleChange}
            required
            aria-invalid={Boolean(errors.email) || undefined} aria-describedby={errors.email ? 'email-error' : undefined} className={`${authInput} ${errors.email ? authInputError : ''}`}
            placeholder="you@example.com"
          />
          {errors.email && <p id="email-error" className="mt-1 text-sm text-[#C42A14]">{errors.email}</p>}
        </div>

        {/* Password */}
        <div>
          <label htmlFor="password" className={authLabel}>Password</label>
          <input
            id="password"
            type="password"
            name="password"
            value={formData.password}
            onChange={handleChange}
            required
            minLength={8}
            aria-invalid={Boolean(errors.password) || undefined} aria-describedby={errors.password ? 'password-error' : 'password-hint'} className={`${authInput} ${errors.password ? authInputError : ''}`}
            placeholder="••••••••"
          />
          {errors.password ? (
            <p id="password-error" className="mt-1 text-sm text-[#C42A14]">{errors.password}</p>
          ) : (
            <p id="password-hint" className="mt-1 text-xs text-[#4A4E55]">Min 8 chars with uppercase, lowercase &amp; number</p>
          )}
        </div>

        {/* Confirm Password */}
        <div>
          <label htmlFor="confirmPassword" className={authLabel}>Confirm password</label>
          <input
            id="confirmPassword"
            type="password"
            name="confirmPassword"
            value={formData.confirmPassword}
            onChange={handleChange}
            required
            aria-invalid={Boolean(errors.confirmPassword) || undefined} aria-describedby={errors.confirmPassword ? 'confirmPassword-error' : undefined} className={`${authInput} ${errors.confirmPassword ? authInputError : ''}`}
            placeholder="••••••••"
          />
          {errors.confirmPassword && <p id="confirmPassword-error" className="mt-1 text-sm text-[#C42A14]">{errors.confirmPassword}</p>}
        </div>

        {/* Terms Agreement */}
        <label className="flex cursor-pointer items-start gap-3">
          <input
            type="checkbox"
            name="agreeToTerms"
            checked={formData.agreeToTerms}
            onChange={handleChange}
            className="mt-0.5 h-4 w-4 rounded border-[#E3E5E8] bg-white accent-[#C7F000]"
          />
          <span className="text-sm text-[#4A4E55]">
            I agree to the{' '}
            <Link href="/terms" className={authLink}>Terms of Service</Link>{' '}
            and{' '}
            <Link href="/privacy" className={authLink}>Privacy Policy</Link>
          </span>
        </label>

        {errors.form && <p role="alert" className="mb-3 rounded-[12px] border-[1.5px] border-[#FF3B1F] bg-white px-3 py-2 text-[14px] text-[#C42A14]">{errors.form}</p>}
        <button type="submit" disabled={isLoading} className={authPrimaryBtn}>
          {isLoading ? (
            <span className="flex items-center justify-center gap-2">
              <div className="h-5 w-5 animate-spin rounded-full border-2 border-white/30 border-t-white" />
              Creating account...
            </span>
          ) : (
            'Create account'
          )}
        </button>
      </form>

      {/* Sign-in Link */}
      <p className="mt-6 text-center text-sm text-[#4A4E55]">
        Already have an account?{' '}
        <Link href="/signin" className={`font-medium ${authLink}`}>Sign in</Link>
      </p>
    </AuthShell>
  );
}
