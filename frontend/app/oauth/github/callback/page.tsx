'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { AuthShell, authLink } from '@/components/tape/AuthShell';
import { useAuth } from '@/contexts/auth';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { safeRedirect } from '@/lib/auth/safeRedirect';
import { takeOAuthReturn } from '@/lib/auth/oauthProviders';

/**
 * GitHub sends the person back here with `code` and `state`. The page posts
 * both to POST /api/oauth/github, which checks the state against its
 * HTTP-only cookie and finishes PKCE, then goes to the page they started from
 * (kept in sessionStorage, checked again by lib/auth/safeRedirect).
 */

type View = { kind: 'working' } | { kind: 'failed'; message: string };

function failureFor(params: URLSearchParams): string | null {
  if (params.get('error') === 'access_denied') return 'GitHub sign-in was cancelled.';
  if (params.get('error')) return 'GitHub could not sign you in. Try again.';
  if (!params.get('code') || !params.get('state')) return 'This GitHub sign-in link is incomplete. Start again.';
  return null;
}

export default function GithubCallbackPage() {
  const router = useRouter();
  const { githubLogin } = useAuth();
  const { refetchUser } = useUserProfile();
  const [view, setView] = useState<View>({ kind: 'working' });
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const params = new URLSearchParams(window.location.search);
    const returnTo = safeRedirect(takeOAuthReturn());
    // The code is single use; keep it out of history and referrers.
    window.history.replaceState({}, '', '/oauth/github/callback');
    const early = failureFor(params);
    if (early) { setView({ kind: 'failed', message: early }); return; }
    void (async () => {
      const result = await githubLogin(params.get('code') ?? '', params.get('state') ?? '');
      if (result.twoStep) return;
      if (!result.success) { setView({ kind: 'failed', message: result.message || 'GitHub sign-in failed. Try again.' }); return; }
      await refetchUser();
      router.replace(returnTo);
    })();
  }, [githubLogin, refetchUser, router]);

  return (
    <AuthShell visual={{ art: 'key', line: 'Your studio is right where you left it.' }}>
      <h1 className="font-tape-display text-[36px] font-medium leading-tight tracking-[-0.02em] text-black">
        {view.kind === 'working' ? 'Signing you in' : 'Sign-in did not finish'}
      </h1>
      {view.kind === 'working' ? (
        <p role="status" className="mt-3 flex items-center gap-2 text-[15px] text-[#4A4E55]"><Loader2 size={16} className="animate-spin" /> Finishing GitHub sign-in.</p>
      ) : (
        <>
          <p role="alert" className="mt-3 text-[15px] text-[#4A4E55]">{view.message}</p>
          <p className="mt-6 text-[15px]"><Link href="/signin" className={authLink}>Back to sign in</Link></p>
        </>
      )}
    </AuthShell>
  );
}
