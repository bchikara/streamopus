'use client';

import { logger } from '@/lib/logger';

import { motion } from 'framer-motion';
import Link from 'next/link';
import { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/contexts/auth';
import { useToast } from '@/contexts/ToastContext';
import { useUserProfile } from '@/contexts/UserProfileContext';

export default function SignupPage() {
  const { signup, googleLogin } = useAuth();
  const { showToast } = useToast();
  const router = useRouter();
  const { refetchUser } = useUserProfile();
  const [step, setStep] = useState(1);
  const [formData, setFormData] = useState({
    fullName: '',
    email: '',
    password: '',
    confirmPassword: '',
    useCase: '',
    teamSize: '',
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

  const validateStep1 = () => {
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

  const handleNext = () => {
    if (validateStep1()) {
      setStep(2);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!formData.agreeToTerms) {
      showToast('error', 'Please accept the terms and conditions');
      return;
    }

    if (!formData.useCase || !formData.teamSize) {
      showToast('error', 'Please fill in all fields');
      return;
    }

    setIsLoading(true);

    try {
      const result = await signup({
        name: formData.fullName,
        email: formData.email,
        password: formData.password,
        useCase: formData.useCase,
        teamSize: formData.teamSize,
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
    if (step !== 1) return; // Only load on step 1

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
          const buttonDiv = document.getElementById('googleSignUpButton');
          if (buttonDiv) {
            // Clear any existing content
            buttonDiv.innerHTML = '';

            window.google!.accounts!.id!.renderButton(
              buttonDiv,
              {
                theme: 'filled_black',
                size: 'large',
                width: 400,
                text: 'signup_with',
                shape: 'rectangular',
                logo_alignment: 'left',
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
  }, [step, handleGoogleSuccess]);

  return (
    <div className="min-h-screen relative overflow-hidden flex items-center justify-center py-12">
      {/* Premium Animated Background */}
      <div className="fixed inset-0 z-0">
        <div className="absolute inset-0 bg-gradient-to-br from-opus-dark-900 via-opus-purple-900/10 to-opus-dark-900" />
        <div className="absolute top-1/4 left-1/4 w-[500px] h-[500px] bg-opus-purple-600/20 rounded-full blur-[128px] animate-pulse-slow" />
        <div className="absolute bottom-1/4 right-1/4 w-[600px] h-[600px] bg-opus-gold-500/15 rounded-full blur-[128px] animate-pulse-slow" style={{ animationDelay: '1s' }} />
      </div>

      {/* Content */}
      <div className="relative z-10 w-full max-w-6xl px-6">
        {/* Logo & Back */}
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

        <div className="grid lg:grid-cols-2 gap-12 items-center">
          {/* Left Side - Benefits */}
          <motion.div
            initial={{ opacity: 0, x: -20 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.5, delay: 0.1 }}
            className="hidden lg:block"
          >
            <div className="mb-8">
              <h1 className="text-5xl font-bold mb-4">
                Join Thousands of <span className="gradient-text">Creators</span>
              </h1>
              <p className="text-xl text-gray-300">
                Start creating professional content in minutes. No credit card required.
              </p>
            </div>

            <div className="space-y-6">
              {[
                {
                  icon: 'M13 10V3L4 14h7v7l9-11h-7z',
                  title: 'Real-Time Processing',
                  description: 'See your edits instantly, export in minutes not hours',
                },
                {
                  icon: 'M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z',
                  title: 'AI-Powered Features',
                  description: 'Automatic editing, noise removal, and smart framing',
                },
                {
                  icon: 'M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z',
                  title: 'Transparent Pricing',
                  description: 'Start free, upgrade for $12/mo - 50% less than competitors',
                },
                {
                  icon: 'M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z',
                  title: 'Secure & Private',
                  description: 'End-to-end encryption, GDPR compliant, SOC 2 certified',
                },
              ].map((benefit, index) => (
                <motion.div
                  key={index}
                  initial={{ opacity: 0, x: -20 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ duration: 0.5, delay: 0.2 + index * 0.1 }}
                  className="flex items-start gap-4"
                >
                  <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-opus-purple-600 to-opus-gold-500 flex items-center justify-center flex-shrink-0">
                    <svg className="w-6 h-6 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={benefit.icon} />
                    </svg>
                  </div>
                  <div>
                    <h3 className="text-white font-bold mb-1">{benefit.title}</h3>
                    <p className="text-gray-400 text-sm">{benefit.description}</p>
                  </div>
                </motion.div>
              ))}
            </div>

            {/* Social Proof */}
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.5, delay: 0.6 }}
              className="mt-12 glass-card rounded-2xl p-6"
            >
              <div className="flex items-center gap-4 mb-4">
                <div className="flex -space-x-2">
                  {[1, 2, 3, 4].map((i) => (
                    <div key={i} className="w-10 h-10 rounded-full bg-gradient-to-br from-opus-purple-600 to-opus-gold-500 border-2 border-opus-dark-900 flex items-center justify-center text-sm font-bold">
                      {String.fromCharCode(64 + i)}
                    </div>
                  ))}
                </div>
                <div>
                  <div className="flex gap-0.5">
                    {[1, 2, 3, 4, 5].map((i) => (
                      <svg key={i} className="w-4 h-4 text-opus-gold-400" fill="currentColor" viewBox="0 0 20 20">
                        <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z" />
                      </svg>
                    ))}
                  </div>
                  <p className="text-gray-300 text-sm font-semibold mt-1">Loved by 10,000+ creators</p>
                </div>
              </div>
              <p className="text-gray-400 text-sm italic">
                "Switched from our old platform and cut our workflow time in half. Opus is a game-changer!"
              </p>
            </motion.div>
          </motion.div>

          {/* Right Side - Signup Form */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.2 }}
            className="relative group"
          >
            {/* Glow effect */}
            <div className="absolute -inset-4 bg-gradient-to-r from-opus-purple-600 to-opus-gold-500 rounded-[32px] blur-3xl opacity-20 group-hover:opacity-30 transition-opacity duration-500" />

            {/* Card */}
            <div className="relative glass-dark rounded-[32px] p-10 border-2 border-white/10">
              {/* Progress Indicator */}
              <div className="flex justify-between mb-8">
                {[1, 2].map((i) => (
                  <div key={i} className="flex items-center flex-1">
                    <div className={`w-10 h-10 rounded-full flex items-center justify-center font-bold transition-all ${
                      step >= i
                        ? 'bg-gradient-to-br from-opus-purple-600 to-opus-gold-500 text-white'
                        : 'bg-white/10 text-gray-500'
                    }`}>
                      {i}
                    </div>
                    {i < 2 && (
                      <div className={`flex-1 h-1 mx-2 rounded-full transition-all ${
                        step > i ? 'bg-gradient-to-r from-opus-purple-600 to-opus-gold-500' : 'bg-white/10'
                      }`} />
                    )}
                  </div>
                ))}
              </div>

              <div className="text-center mb-8">
                <h2 className="text-3xl font-bold mb-2">
                  {step === 1 ? 'Create Your Account' : 'Tell Us About Yourself'}
                </h2>
                <p className="text-gray-400">
                  {step === 1 ? 'Get started with Opus in seconds' : 'Help us personalize your experience'}
                </p>
              </div>

              <form onSubmit={step === 2 ? handleSubmit : (e) => { e.preventDefault(); handleNext(); }}>
                {step === 1 ? (
                  <div className="space-y-6">
                    {/* Full Name */}
                    <div>
                      <label className="block text-sm font-medium text-gray-300 mb-2">
                        Full Name
                      </label>
                      <input
                        type="text"
                        name="fullName"
                        value={formData.fullName}
                        onChange={handleChange}
                        required
                        className={`w-full glass-card px-4 py-3 rounded-xl border ${
                          errors.fullName ? 'border-red-500/50' : 'border-white/10'
                        } focus:border-opus-purple-500 focus:ring-2 focus:ring-opus-purple-500/50 outline-none transition-all text-white placeholder-gray-500`}
                        placeholder="John Doe"
                      />
                      {errors.fullName && (
                        <p className="mt-1 text-sm text-red-400">{errors.fullName}</p>
                      )}
                    </div>

                    {/* Email */}
                    <div>
                      <label className="block text-sm font-medium text-gray-300 mb-2">
                        Email Address
                      </label>
                      <input
                        type="email"
                        name="email"
                        value={formData.email}
                        onChange={handleChange}
                        required
                        className={`w-full glass-card px-4 py-3 rounded-xl border ${
                          errors.email ? 'border-red-500/50' : 'border-white/10'
                        } focus:border-opus-purple-500 focus:ring-2 focus:ring-opus-purple-500/50 outline-none transition-all text-white placeholder-gray-500`}
                        placeholder="you@example.com"
                      />
                      {errors.email && (
                        <p className="mt-1 text-sm text-red-400">{errors.email}</p>
                      )}
                    </div>

                    {/* Password */}
                    <div>
                      <label className="block text-sm font-medium text-gray-300 mb-2">
                        Password
                      </label>
                      <input
                        type="password"
                        name="password"
                        value={formData.password}
                        onChange={handleChange}
                        required
                        minLength={8}
                        className={`w-full glass-card px-4 py-3 rounded-xl border ${
                          errors.password ? 'border-red-500/50' : 'border-white/10'
                        } focus:border-opus-purple-500 focus:ring-2 focus:ring-opus-purple-500/50 outline-none transition-all text-white placeholder-gray-500`}
                        placeholder="••••••••"
                      />
                      {errors.password ? (
                        <p className="mt-1 text-sm text-red-400">{errors.password}</p>
                      ) : (
                        <p className="text-gray-500 text-xs mt-1">Min 8 chars with uppercase, lowercase & number</p>
                      )}
                    </div>

                    {/* Confirm Password */}
                    <div>
                      <label className="block text-sm font-medium text-gray-300 mb-2">
                        Confirm Password
                      </label>
                      <input
                        type="password"
                        name="confirmPassword"
                        value={formData.confirmPassword}
                        onChange={handleChange}
                        required
                        className={`w-full glass-card px-4 py-3 rounded-xl border ${
                          errors.confirmPassword ? 'border-red-500/50' : 'border-white/10'
                        } focus:border-opus-purple-500 focus:ring-2 focus:ring-opus-purple-500/50 outline-none transition-all text-white placeholder-gray-500`}
                        placeholder="••••••••"
                      />
                      {errors.confirmPassword && (
                        <p className="mt-1 text-sm text-red-400">{errors.confirmPassword}</p>
                      )}
                    </div>

                    <button type="submit" className="btn-primary w-full py-4 text-lg">
                      <span className="flex items-center justify-center gap-2">
                        Continue
                        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7l5 5m0 0l-5 5m5-5H6" />
                        </svg>
                      </span>
                    </button>
                  </div>
                ) : (
                  <div className="space-y-6">
                    {/* Use Case */}
                    <div>
                      <label className="block text-sm font-medium text-gray-300 mb-2">
                        What will you use Opus for?
                      </label>
                      <select
                        name="useCase"
                        value={formData.useCase}
                        onChange={handleChange}
                        required
                        className="w-full glass-card px-4 py-3 rounded-xl border border-white/10 focus:border-opus-purple-500 focus:ring-2 focus:ring-opus-purple-500/50 outline-none transition-all text-white"
                      >
                        <option value="">Select your primary use case</option>
                        <option value="podcasting">Podcasting</option>
                        <option value="gaming">Gaming & Streaming</option>
                        <option value="education">Education & Tutoring</option>
                        <option value="business">Business & Meetings</option>
                        <option value="content">Content Creation</option>
                        <option value="other">Other</option>
                      </select>
                    </div>

                    {/* Team Size */}
                    <div>
                      <label className="block text-sm font-medium text-gray-300 mb-2">
                        Team Size
                      </label>
                      <select
                        name="teamSize"
                        value={formData.teamSize}
                        onChange={handleChange}
                        required
                        className="w-full glass-card px-4 py-3 rounded-xl border border-white/10 focus:border-opus-purple-500 focus:ring-2 focus:ring-opus-purple-500/50 outline-none transition-all text-white"
                      >
                        <option value="">Select team size</option>
                        <option value="solo">Just me</option>
                        <option value="2-5">2-5 people</option>
                        <option value="6-10">6-10 people</option>
                        <option value="11-50">11-50 people</option>
                        <option value="50+">50+ people</option>
                      </select>
                    </div>

                    {/* Terms Agreement */}
                    <div>
                      <label className="flex items-start gap-3 cursor-pointer">
                        <input
                          type="checkbox"
                          name="agreeToTerms"
                          checked={formData.agreeToTerms}
                          onChange={handleChange}
                          className="opus-checkbox mt-0.5"
                        />
                        <span className="text-gray-400 text-sm">
                          I agree to the{' '}
                          <Link href="/terms" className="text-opus-purple-400 hover:text-opus-purple-300">
                            Terms of Service
                          </Link>{' '}
                          and{' '}
                          <Link href="/privacy" className="text-opus-purple-400 hover:text-opus-purple-300">
                            Privacy Policy
                          </Link>
                        </span>
                      </label>
                    </div>

                    <div className="flex gap-4">
                      <button
                        type="button"
                        onClick={() => setStep(1)}
                        className="btn-secondary flex-1 py-4 text-lg"
                      >
                        Back
                      </button>
                      <button
                        type="submit"
                        disabled={isLoading}
                        className="btn-primary flex-1 py-4 text-lg disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        {isLoading ? (
                          <span className="flex items-center justify-center gap-2">
                            <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                            Creating...
                          </span>
                        ) : (
                          'Create Account'
                        )}
                      </button>
                    </div>
                  </div>
                )}
              </form>

              {step === 1 && (
                <>
                  {/* Divider */}
                  <div className="relative my-8">
                    <div className="absolute inset-0 flex items-center">
                      <div className="w-full border-t border-white/10"></div>
                    </div>
                    <div className="relative flex justify-center text-sm">
                      <span className="px-4 bg-opacity-0 text-gray-400">Or continue with</span>
                    </div>
                  </div>

                  {/* Google Sign-Up Button */}
                  <div className="mb-8">
                    <div id="googleSignUpButton" className="w-full flex justify-center"></div>
                  </div>
                </>
              )}

              {/* Login Link */}
              <div className="mt-8 text-center text-sm">
                <span className="text-gray-400">Already have an account? </span>
                <Link href="/login" className="text-opus-purple-400 hover:text-opus-purple-300 font-semibold transition-colors">
                  Sign in
                </Link>
              </div>
            </div>
          </motion.div>
        </div>

        {/* Trust Indicators */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.5, delay: 0.4 }}
          className="mt-12 text-center text-sm text-gray-500"
        >
          <p>🔒 Secured with enterprise-grade encryption • 🎁 No credit card required • ⚡ Start creating in 60 seconds</p>
        </motion.div>
      </div>
    </div>
  );
}
