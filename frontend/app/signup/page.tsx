'use client';

import { logger } from '@/lib/logger';

import { motion } from 'framer-motion';
import Link from 'next/link';
import { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { Zap, Sparkles, Radio, Scissors, Star } from 'lucide-react';
import { AuthShell, authInput, authInputError, authLabel, authPrimaryBtn, authLink } from '@/components/dark/AuthShell';
import { useAuth } from '@/contexts/auth';
import { useToast } from '@/contexts/ToastContext';
import { useUserProfile } from '@/contexts/UserProfileContext';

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
        showToast('success', 'Account created successfully! Redirecting...');
        // Redirect to verification page
        setTimeout(() => {
          router.push(`/verify-email?email=${encodeURIComponent(formData.email)}`);
        }, 1000);
      } else {
        showToast('error', result.message || 'Signup failed. Please try again.');
      }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : '';
      showToast('error', message || 'An error occurred. Please try again.');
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
          router.push('/dashboard');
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
          window.google!.accounts!.id!.initialize({
            client_id: clientId,
            callback: handleGoogleSuccess,
            auto_select: false,
            cancel_on_tap_outside: true,
          });

          // Render the Google Sign-In button
          const buttonDiv = document.getElementById('googleSignUpButton');
          if (buttonDiv) {
            // Clear any existing content
            buttonDiv.innerHTML = '';

            window.google!.accounts!.id!.renderButton(
              buttonDiv,
              {
                theme: 'filled_black',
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

  const aside = (
    <div>
      <h1 className="font-display text-5xl font-medium tracking-tight leading-[1.05]">
        Join thousands of <span className="text-[#C7F000]">creators</span>
      </h1>
      <p className="mt-4 text-lg text-white/60">
        The all-in-one creator studio. Record studio-quality, go live, auto-clip, and grow — start in minutes.
      </p>

      <div className="mt-10 space-y-6">
        {[
          {
            Icon: Zap,
            title: 'Studio-quality recording',
            description: 'Capture in crisp local quality, no matter the connection',
          },
          {
            Icon: Radio,
            title: 'Go live & multistream',
            description: 'Stream to every platform at once from one place',
          },
          {
            Icon: Scissors,
            title: 'Auto-clip the best moments',
            description: 'Turn long recordings into share-ready clips automatically',
          },
          {
            Icon: Sparkles,
            title: 'Grow your audience',
            description: 'Polished, on-brand content that compounds over time',
          },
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

      {/* Social Proof */}
      <div className="mt-10 rounded-2xl border border-white/[0.08] bg-white/[0.02] p-6">
        <div className="mb-4 flex items-center gap-4">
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
        <p className="text-sm italic text-white/55">
          &ldquo;Switched from our old platform and cut our workflow time in half. Cue is a game-changer!&rdquo;
        </p>
      </div>
    </div>
  );

  return (
    <AuthShell aside={aside}>
      <div className="mb-8 text-center">
        <h2 className="font-display text-3xl font-medium tracking-tight">Create your account</h2>
        <p className="mt-2 text-sm text-white/55">Get started with Cue in seconds</p>
      </div>

      {/* Google Sign-Up Button */}
      <div className="mb-6 flex justify-center">
        <div id="googleSignUpButton" className="flex w-full justify-center"></div>
      </div>

      <div className="relative my-6">
        <div className="absolute inset-0 flex items-center"><div className="w-full border-t border-white/10" /></div>
        <div className="relative flex justify-center text-xs">
          <span className="bg-[#121010] px-4 font-cockpit uppercase tracking-wider text-white/40">Or sign up with email</span>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        {/* Full Name */}
        <div>
          <label className={authLabel}>Full name</label>
          <input
            type="text"
            name="fullName"
            value={formData.fullName}
            onChange={handleChange}
            required
            className={`${authInput} ${errors.fullName ? authInputError : ''}`}
            placeholder="John Doe"
          />
          {errors.fullName && <p className="mt-1 text-sm text-[#FF6B60]">{errors.fullName}</p>}
        </div>

        {/* Email */}
        <div>
          <label className={authLabel}>Email address</label>
          <input
            type="email"
            name="email"
            value={formData.email}
            onChange={handleChange}
            required
            className={`${authInput} ${errors.email ? authInputError : ''}`}
            placeholder="you@example.com"
          />
          {errors.email && <p className="mt-1 text-sm text-[#FF6B60]">{errors.email}</p>}
        </div>

        {/* Password */}
        <div>
          <label className={authLabel}>Password</label>
          <input
            type="password"
            name="password"
            value={formData.password}
            onChange={handleChange}
            required
            minLength={8}
            className={`${authInput} ${errors.password ? authInputError : ''}`}
            placeholder="••••••••"
          />
          {errors.password ? (
            <p className="mt-1 text-sm text-[#FF6B60]">{errors.password}</p>
          ) : (
            <p className="mt-1 text-xs text-white/40">Min 8 chars with uppercase, lowercase &amp; number</p>
          )}
        </div>

        {/* Confirm Password */}
        <div>
          <label className={authLabel}>Confirm password</label>
          <input
            type="password"
            name="confirmPassword"
            value={formData.confirmPassword}
            onChange={handleChange}
            required
            className={`${authInput} ${errors.confirmPassword ? authInputError : ''}`}
            placeholder="••••••••"
          />
          {errors.confirmPassword && <p className="mt-1 text-sm text-[#FF6B60]">{errors.confirmPassword}</p>}
        </div>

        {/* Terms Agreement */}
        <label className="flex cursor-pointer items-start gap-3">
          <input
            type="checkbox"
            name="agreeToTerms"
            checked={formData.agreeToTerms}
            onChange={handleChange}
            className="mt-0.5 h-4 w-4 rounded border-white/20 bg-white/5 accent-[#C7F000]"
          />
          <span className="text-sm text-white/55">
            I agree to the{' '}
            <Link href="/terms" className={authLink}>Terms of Service</Link>{' '}
            and{' '}
            <Link href="/privacy" className={authLink}>Privacy Policy</Link>
          </span>
        </label>

        <button type="submit" disabled={isLoading} className={authPrimaryBtn}>
          {isLoading ? (
            <span className="flex items-center justify-center gap-2">
              <div className="h-5 w-5 animate-spin rounded-full border-2 border-[#0A0807]/30 border-t-[#0A0807]" />
              Creating account...
            </span>
          ) : (
            'Create account'
          )}
        </button>
      </form>

      {/* Sign-in Link */}
      <p className="mt-6 text-center text-sm text-white/50">
        Already have an account?{' '}
        <Link href="/signin" className={`font-medium ${authLink}`}>Sign in</Link>
      </p>
    </AuthShell>
  );
}
