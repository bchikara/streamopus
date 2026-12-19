'use client';

import Link from 'next/link';
import { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { safeRedirect } from '@/lib/auth/safeRedirect';
import { SocialSignIn } from '@/components/tape/auth/SocialSignIn';
import { AuthShell, authInput, authInputError, authLabel, authPrimaryBtn, authLink } from '@/components/tape/AuthShell';
import { useAuth } from '@/contexts/auth';
import { useToast } from '@/contexts/ToastContext';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { noteRefVisit, takePrefill } from '@/lib/growth/api';
import { CHECKBOX } from '@/components/tape/ui';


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
  // The page they were heading to: kept with the verification link (server utils/returnPath), and for Google/GitHub.
  const [returnTo, setReturnTo] = useState('/dashboard');
  const [from, setFrom] = useState<string | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    setReturnTo(safeRedirect(q.get('redirect')));
    // Growth loops: a referral, badge or guest end screen link (first touch, set by the API) and the guest's own pre-fill.
    noteRefVisit(q.get('ref'), q.get('via'));
    if (q.get('from') === 'guest-end') setFrom('guest-end');
    const kept = takePrefill();
    if (kept) setFormData((f) => ({ ...f, fullName: kept.name || f.fullName, email: kept.email || f.email }));
  }, []);
  const keepReturn = returnTo !== '/dashboard' ? `redirect=${encodeURIComponent(returnTo)}` : '';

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
        ...(keepReturn ? { redirect: returnTo } : {}),
        ...(from ? { from } : {}),
      });

      if (result.success) {
        // Same answer whether or not the address already has an account (the email says which).
        showToast('success', 'Check your email to finish signing up.');
        // Redirect to verification page
        setTimeout(() => {
          router.push(`/verify-email?email=${encodeURIComponent(formData.email)}${keepReturn ? `&${keepReturn}` : ''}`);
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

  const handleGoogleSuccess = useCallback(async (credential: string) => {
    try {
      const result = await googleLogin(credential);

      if (result.success) {
        showToast('success', 'Google sign up successful! Redirecting...');

        // Fetch user data immediately after successful signup
        await refetchUser();

        setTimeout(() => {
          router.push(returnTo);
        }, 1000);
      } else if (!result.twoStep) {
        showToast('error', result.message || 'Google sign up failed');
      }
    } catch {
      showToast('error', 'Google sign up failed. Please try again.');
    }
  }, [googleLogin, showToast, router, refetchUser, returnTo]);



  return (
    <AuthShell visual={{ art: 'firstShow', line: 'Your first episode is one invite away.', note: 'Free to start, no card needed.' }}>
      <div className="mb-8">
        <h1 className="font-tape-display text-[36px] font-medium leading-tight tracking-[-0.02em]">Create your account</h1>
        <p className="mt-2 text-sm text-[#4A4E55]">Get started with Cue in seconds</p>
      </div>

      <SocialSignIn onGoogleCredential={handleGoogleSuccess} returnTo={returnTo} dividerLabel="Or sign up with email" />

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
            className={`${CHECKBOX} mt-0.5`}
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
        <Link href={keepReturn ? `/signin?${keepReturn}` : '/signin'} className={`font-medium ${authLink}`}>Sign in</Link>
      </p>
    </AuthShell>
  );
}
