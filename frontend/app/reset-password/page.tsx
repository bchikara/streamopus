'use client';

import React, { useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { motion } from 'framer-motion';
import { ArrowLeft, X } from 'lucide-react';
import { AuthShell, authInput, authInputError, authLabel, authPrimaryBtn } from '@/components/tape/AuthShell';
import { useAuth } from '@/contexts/auth';
import { useToast } from '@/contexts/ToastContext';

export default function ResetPasswordPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const token = searchParams.get('token');
  const { resetPassword } = useAuth();
  const { showToast } = useToast();

  const [formData, setFormData] = useState({
    password: '',
    confirmPassword: '',
  });
  const [errors, setErrors] = useState<{ [key: string]: string }>({});
  // local submit state — NOT the global auth-bootstrap `loading` (true on mount).
  const [submitting, setSubmitting] = useState(false);
  /** The server said the link is used up or expired: show the "new link" state instead of the form. */
  const [expired, setExpired] = useState(false);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setFormData({ ...formData, [e.target.name]: e.target.value });
    if (errors[e.target.name]) {
      setErrors((prev) => ({ ...prev, [e.target.name]: '' }));
    }
  };

  const validateForm = () => {
    const newErrors: { [key: string]: string } = {};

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

    if (!token || expired) {
      showToast('error', 'Invalid reset link');
      return;
    }

    if (!validateForm()) return;

    setSubmitting(true);
    try {
      const response = await resetPassword(token, formData.password);

      if (response.success) {
        showToast('success', 'Password changed. Every device was signed out; sign in with the new one.');
        setTimeout(() => {
          router.push('/signin');
        }, 2000);
      } else if (response.code === 'expired') {
        setExpired(true);
        setSubmitting(false);
      } else {
        setErrors((prev) => ({ ...prev, form: response.message || 'Password reset failed. Please try again.' }));
        setSubmitting(false);
      }
    } catch {
      setErrors((prev) => ({ ...prev, form: 'Cue could not be reached. Try again in a moment.' }));
      setSubmitting(false);
    }
  };

  if (!token || expired) {
    return (
      <AuthShell visual={{ art: 'password', line: 'A fresh password, and you are back in.' }}>
        <div className="text-center">
          <motion.div
            initial={{ scale: 0 }}
            animate={{ scale: 1 }}
            transition={{ duration: 0.5, type: 'spring' }}
            className="mx-auto mb-6 inline-flex h-20 w-20 items-center justify-center rounded-full border-2 border-black bg-[#FF3B1F] text-white"
          >
            <X size={36} strokeWidth={2.5} />
          </motion.div>

          <h1 className="font-tape-display text-[36px] font-medium leading-tight tracking-[-0.02em]">{expired ? 'This link did not work' : 'Invalid reset link'}</h1>
          <p className="mt-3 text-sm text-[#4A4E55]">
            {expired ? 'This link was already used or has expired. Each link works once, for 1 hour.' : 'This password reset link is invalid or has expired.'}
          </p>

          <Link href="/forgot-password" className={`mt-7 inline-block ${authPrimaryBtn}`}>Request new link</Link>

          <Link href="/signin" className="mt-6 flex items-center justify-center gap-2 text-sm text-[#4A4E55] transition-colors hover:text-black">
            <ArrowLeft size={15} /> Back to sign in
          </Link>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell visual={{ art: 'password', line: 'A fresh password, and you are back in.' }}>
      <div className="mb-8">
        <h1 className="font-tape-display text-[36px] font-medium leading-tight tracking-[-0.02em]">Set new password</h1>
        <p className="mt-2 text-sm text-[#4A4E55]">Choose a strong password for your account</p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-5">
        <div>
          <label htmlFor="password" className={authLabel}>New password</label>
          <input
            type="password"
            id="password"
            name="password"
            value={formData.password}
            onChange={handleChange}
            aria-invalid={Boolean(errors.password) || undefined} aria-describedby={errors.password ? 'password-error' : 'password-hint'} className={`${authInput} ${errors.password ? authInputError : ''}`}
            placeholder="Enter new password"
          />
          {errors.password ? (
            <p id="password-error" className="mt-1 text-sm text-[#C42A14]">{errors.password}</p>
          ) : (
            <p id="password-hint" className="mt-1 text-xs text-[#4A4E55]">Min 8 chars with uppercase, lowercase &amp; number</p>
          )}
        </div>

        <div>
          <label htmlFor="confirmPassword" className={authLabel}>Confirm password</label>
          <input
            type="password"
            id="confirmPassword"
            name="confirmPassword"
            value={formData.confirmPassword}
            onChange={handleChange}
            aria-invalid={Boolean(errors.confirmPassword) || undefined} aria-describedby={errors.confirmPassword ? 'confirmPassword-error' : undefined} className={`${authInput} ${errors.confirmPassword ? authInputError : ''}`}
            placeholder="Confirm new password"
          />
          {errors.confirmPassword && (
            <p id="confirmPassword-error" className="mt-1 text-sm text-[#C42A14]">{errors.confirmPassword}</p>
          )}
        </div>

        {errors.form && <p role="alert" className="rounded-[12px] border-[1.5px] border-[#FF3B1F] bg-white px-3 py-2 text-[14px] text-[#C42A14]">{errors.form}</p>}
        <button type="submit" disabled={submitting} className={authPrimaryBtn}>
          {submitting ? (
            <span className="flex items-center justify-center gap-2">
              <div className="h-5 w-5 animate-spin rounded-full border-2 border-white/30 border-t-white" />
              Resetting...
            </span>
          ) : (
            'Reset password'
          )}
        </button>
      </form>

      <Link href="/signin" className="mt-6 flex items-center justify-center gap-2 text-sm text-[#4A4E55] transition-colors hover:text-black">
        <ArrowLeft size={15} /> Back to sign in
      </Link>
    </AuthShell>
  );
}
