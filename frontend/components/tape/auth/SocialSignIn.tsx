'use client';

import { useEffect, useRef, useState } from 'react';
import { Github, Loader2 } from 'lucide-react';
import { logger } from '@/lib/logger';
import { oauthApi } from '@/lib/api';
import { googleClientId, keepOAuthReturn, useOAuthProviders } from '@/lib/auth/oauthProviders';
import { BTN_SECONDARY } from '../ui';

/**
 * Google and GitHub buttons above the email form (Linear, Vercel and Figma
 * pattern: providers first, then "or continue with email"). A provider whose
 * keys are not set on the server is simply absent, no error.
 *
 * Google: every attempt carries a fresh nonce from GET /api/oauth/google/nonce
 * (kept by the server in an HTTP-only cookie and checked in the ID token).
 * GitHub: the server builds the authorize URL (state + PKCE); GitHub returns to
 * /oauth/github/callback.
 */

const GSI_SRC = 'https://accounts.google.com/gsi/client';
let gsiLoading: Promise<boolean> | null = null;
let oneTapShown = false;
let latestInit = 0;

function loadGsi(): Promise<boolean> {
  gsiLoading ??= new Promise<boolean>((resolve) => {
    const ready = () => Boolean(window.google?.accounts?.id);
    if (ready()) { resolve(true); return; }
    const script = document.createElement('script');
    script.src = GSI_SRC; script.async = true; script.defer = true;
    script.onload = () => resolve(ready());
    script.onerror = () => { logger.warn('Google sign-in script did not load'); gsiLoading = null; resolve(false); };
    document.body.appendChild(script);
  });
  return gsiLoading;
}

function GoogleButton({ onCredential, oneTap }: { onCredential: (credential: string) => Promise<unknown>; oneTap?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const handler = useRef(onCredential);
  const [round, setRound] = useState(0);
  useEffect(() => { handler.current = onCredential; }, [onCredential]);

  useEffect(() => {
    let live = true;
    const mine = ++latestInit;
    void (async () => {
      if (!(await loadGsi()) || !live) return;
      const nonce = await oauthApi.googleNonce();
      const id = window.google?.accounts?.id;
      // Only the newest request initialises, so the page's nonce is the one in the cookie.
      if (!live || mine !== latestInit || !id || !nonce.success || !nonce.data?.nonce) return;
      id.initialize({
        client_id: googleClientId(), nonce: nonce.data.nonce, auto_select: false, cancel_on_tap_outside: true,
        // One nonce per attempt: the server clears it, so the next try gets a fresh one.
        callback: (r) => { void handler.current(r.credential).finally(() => setRound((n) => n + 1)); },
      });
      if (box.current) {
        box.current.innerHTML = '';
        id.renderButton(box.current, { theme: 'outline', size: 'large', width: box.current.offsetWidth || 360, text: 'continue_with', shape: 'pill', logo_alignment: 'center' });
      }
      if (oneTap && !oneTapShown) { oneTapShown = true; id.prompt(); }
    })();
    return () => { live = false; };
  }, [round, oneTap]);

  return <div ref={box} className="flex min-h-[44px] w-full justify-center" />;
}

function GithubButton({ returnTo }: { returnTo: string }) {
  const [state, setState] = useState<'idle' | 'going' | 'error'>('idle');
  const go = async () => {
    setState('going');
    const r = await oauthApi.getGithubUrl();
    const url = r.success ? r.data?.url : undefined;
    if (!url || !url.startsWith('https://github.com/login/oauth/authorize?')) { setState('error'); return; }
    keepOAuthReturn(returnTo);
    window.location.assign(url);
  };
  return (
    <div className="w-full">
      <button type="button" onClick={() => void go()} disabled={state === 'going'} className={`${BTN_SECONDARY} w-full py-2.5 text-[15px]`}>
        {state === 'going' ? <Loader2 size={17} className="animate-spin" /> : <Github size={17} aria-hidden />} Continue with GitHub
      </button>
      {state === 'error' && <p role="alert" className="mt-2 text-center text-[14px] text-[#4A4E55]">GitHub sign-in is not available right now. Use email instead.</p>}
    </div>
  );
}

/** Both buttons and the divider; renders nothing when neither provider is set up. */
export function SocialSignIn({ onGoogleCredential, returnTo, oneTap, dividerLabel }: {
  onGoogleCredential: (credential: string) => Promise<unknown>;
  returnTo: string;
  oneTap?: boolean;
  dividerLabel: string;
}) {
  const providers = useOAuthProviders();
  if (!providers.google && !providers.github) return null;
  return (
    <>
      <div className="mb-6 flex flex-col items-center gap-3">
        {providers.google && <GoogleButton onCredential={onGoogleCredential} oneTap={oneTap} />}
        {providers.github && <GithubButton returnTo={returnTo} />}
      </div>
      <div className="relative my-6">
        <div className="absolute inset-0 flex items-center"><div className="w-full border-t border-[#E3E5E8]" /></div>
        <div className="relative flex justify-center text-xs"><span className="bg-white px-4 text-[#6B6F76]">{dividerLabel}</span></div>
      </div>
    </>
  );
}
