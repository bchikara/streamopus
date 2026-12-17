'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { AuthShell, authLink } from '@/components/tape/AuthShell';
import { api } from '@/lib/api';
import { useAuth } from '@/contexts/auth';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { safeRedirect } from '@/lib/auth/safeRedirect';
import { TEST_FLAG } from '@/lib/sso/api';

/**
 * The identity provider sends the person back here with `code` and `state`
 * (adv-sso). Like the GitHub return page: the code leaves the address bar at
 * once, the page posts both to POST /api/auth/sso/callback (which checks the
 * state against its HTTP-only cookie, PKCE and the ID token), then goes on.
 * An owner's test sign-in comes back to Settings > Single sign-on instead.
 */

type View = { kind: 'working' } | { kind: 'failed'; message: string };

function failureFor(params: URLSearchParams): string | null {
  if (params.get('error') === 'access_denied') return 'Sign-in was cancelled at your identity provider.';
  // From the SAML ACS (backend services/sso/saml.ts): codes only, never the IdP's own text.
  if (params.get('error') === 'state') return 'This sign-in expired or was started in another browser. Start again.';
  if (params.get('error') === 'sso-off') return 'Single sign-on is turned off for this workspace.';
  if (params.get('error')?.startsWith('saml-')) return 'The sign-in from your identity provider could not be verified. Try again, or ask your workspace owner to check the SAML setup.';
  if (params.get('error')) return 'Your identity provider could not sign you in. Try again.';
  if (!params.get('code') || !params.get('state')) return 'This sign-in link is incomplete. Start again.';
  return null;
}

function takeTestFlag(): boolean {
  try { const v = sessionStorage.getItem(TEST_FLAG); sessionStorage.removeItem(TEST_FLAG); return Boolean(v); } catch { return false; }
}

export default function SsoCallbackPage() {
  const router = useRouter();
  const { ssoLogin } = useAuth();
  const { refetchUser } = useUserProfile();
  const [view, setView] = useState<View>({ kind: 'working' });
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const params = new URLSearchParams(window.location.search);
    window.history.replaceState({}, '', '/sso/callback');
    const early = failureFor(params);
    if (early) { setView({ kind: 'failed', message: early }); return; }
    const body = { code: params.get('code') ?? '', state: params.get('state') ?? '' };
    void (async () => {
      if (takeTestFlag()) {
        const r = await api.post<unknown>('/api/auth/sso/callback', body) as { success?: boolean; test?: boolean; message?: string };
        if (r.success && r.test) { router.replace('/dashboard/settings?s=sso&tested=1'); return; }
        setView({ kind: 'failed', message: r.message || 'The test sign-in did not work. Check the connection and try again.' });
        return;
      }
      const result = await ssoLogin(body.code, body.state);
      if (result.twoStep) return;
      if (!result.success) { setView({ kind: 'failed', message: result.message || 'Single sign-on did not finish. Try again.' }); return; }
      await refetchUser();
      router.replace(safeRedirect(null));
    })();
  }, [ssoLogin, refetchUser, router]);

  return (
    <AuthShell visual={{ art: 'key', line: 'Your studio is right where you left it.' }}>
      <h1 className="font-tape-display text-[36px] font-medium leading-tight tracking-[-0.02em] text-black">
        {view.kind === 'working' ? 'Signing you in' : 'Sign-in did not finish'}
      </h1>
      {view.kind === 'working' ? (
        <p role="status" className="mt-3 flex items-center gap-2 text-[15px] text-[#4A4E55]"><Loader2 size={16} className="animate-spin" /> Finishing single sign-on.</p>
      ) : (
        <>
          <p role="alert" className="mt-3 text-[15px] text-[#4A4E55]">{view.message}</p>
          <p className="mt-6 text-[15px]"><Link href="/sso" className={authLink}>Back to SSO sign-in</Link></p>
        </>
      )}
    </AuthShell>
  );
}
