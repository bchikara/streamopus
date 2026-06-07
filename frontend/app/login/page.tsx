'use client';

import { logger } from '@/lib/logger';

import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { motion } from 'framer-motion';
import { Zap, Sparkles, Radio, Scissors, Star } from 'lucide-react';
import { AuthShell, authLink } from '@/components/dark/AuthShell';
import { useAuth } from '@/contexts/auth';
import { useToast } from '@/contexts/ToastContext';
import { useUserProfile } from '@/contexts/UserProfileContext';
import React from 'react';

interface GoogleCredentialResponse {
  credential: string;
}

interface GoogleAccountsId {
  initialize: (config: {
    client_id: string | undefined;
    callback: (response: GoogleCredentialResponse) => void;
    auto_select: boolean;
    cancel_on_tap_outside: boolean;
  }) => void;
  renderButton: (
    parent: HTMLElement,
    options: {
      theme: string;
      size: string;
      width: number;
      text: string;
      shape: string;
      logo_alignment: string;
    }
  ) => void;
}

interface GoogleAccounts {
  google?: {
    accounts?: {
      id?: GoogleAccountsId;
    };
  };
}

export default function LoginPage() {
  const router = useRouter();
  const { googleLogin } = useAuth();
  const { showToast } = useToast();
  const { refetchUser } = useUserProfile();

  // Check for session expiration message
  React.useEffect(() => {
    if (typeof window !== 'undefined') {
      const urlParams = new URLSearchParams(window.location.search);
      if (urlParams.get('expired') === 'true') {
        showToast('warning', 'Your session has expired. Please sign in again.');
        // Clean up the URL
        window.history.replaceState({}, '', '/login');
      }
    }
  }, [showToast]);

  const handleGoogleSuccess = React.useCallback(async (response: GoogleCredentialResponse) => {
    try {
      const result = await googleLogin(response.credential);

      if (result.success) {
        showToast('success', 'Google sign in successful! Redirecting...');

        // Fetch user data immediately after successful login
        await refetchUser();

        // Check for redirect parameter in URL
        const urlParams = new URLSearchParams(window.location.search);
        const redirectUrl = urlParams.get('redirect') || '/dashboard';

        setTimeout(() => {
          router.push(redirectUrl);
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
      const googleId = (window as unknown as GoogleAccounts).google?.accounts?.id;
      if (googleId) {
        try {
          googleId.initialize({
            client_id: process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID,
            callback: handleGoogleSuccess,
            auto_select: false,
            cancel_on_tap_outside: true,
          });

          // Render the Google Sign-In button
          const buttonDiv = document.getElementById('googleSignInButton');
          if (buttonDiv) {
            // Clear any existing content
            buttonDiv.innerHTML = '';

            googleId.renderButton(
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
      <h1 className="font-display text-5xl font-medium tracking-tight leading-[1.05]">
        Welcome back to <span className="text-[#C7F000]">Cue</span>
      </h1>
      <p className="mt-4 text-lg text-white/60">
        Pick up right where you left off. Your studio, your streams, and your clips are waiting.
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
        <h2 className="font-display text-3xl font-medium tracking-tight">Welcome back</h2>
        <p className="mt-2 text-sm text-white/55">Sign in to continue to your studio</p>
      </div>

      {/* Google Sign-In Button */}
      <div className="mb-6 flex justify-center">
        <div id="googleSignInButton" className="flex w-full justify-center"></div>
      </div>

      {/* Divider */}
      <div className="relative my-6">
        <div className="absolute inset-0 flex items-center"><div className="w-full border-t border-white/10" /></div>
        <div className="relative flex justify-center text-xs">
          <span className="bg-[#121010] px-4 font-cockpit uppercase tracking-wider text-white/40">Or use email and password</span>
        </div>
      </div>

      {/* Sign In with Email Button */}
      <Link
        href="/signin"
        className="block w-full rounded-full border border-white/15 px-5 py-3 text-center text-sm font-medium text-white transition-colors hover:bg-white/5"
      >
        Sign in with email
      </Link>

      {/* Sign Up Link */}
      <p className="mt-6 text-center text-sm text-white/50">
        Don&apos;t have an account?{' '}
        <Link href="/signup" className={`font-medium ${authLink}`}>Sign up</Link>
      </p>
    </AuthShell>
  );
}
