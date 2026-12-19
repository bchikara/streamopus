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
 * Both are the same tape button (Linear and Vercel draw their provider buttons
 * alike): Google's branding guidelines allow our own button with the standard
 * multicolour "G" and "Continue with Google". It starts Google's code flow the
 * way GitHub's does: the server builds the URL (state, nonce, PKCE in its
 * cookie), Google returns to /oauth/google/callback, and the server verifies
 * the ID token (audience and nonce) with the same check as One Tap.
 * Without the client secret on the server, the button Google draws is the
 * fallback. One Tap (oneTap) still runs through Google Identity Services with
 * a fresh nonce from GET /api/oauth/google/nonce.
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

/** Both provider buttons: same size, outline, radius, font and weight. */
const PROVIDER_BTN = `${BTN_SECONDARY} w-full py-2.5 text-[15px]`;

/** Google's standard multicolour "G" (branding guidelines: 18 px beside the text, not recoloured). */
function GoogleG() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden className="shrink-0">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

/** Our own Google button: starts the code flow (the server's URL), like GitHub's. */
function GoogleCodeButton({ returnTo }: { returnTo: string }) {
  const [state, setState] = useState<'idle' | 'going' | 'error'>('idle');
  const go = async () => {
    setState('going');
    const r = await oauthApi.getGoogleUrl();
    const url = r.success ? r.data?.url : undefined;
    if (!url || !url.startsWith('https://accounts.google.com/o/oauth2/v2/auth?')) { setState('error'); return; }
    keepOAuthReturn(returnTo);
    window.location.assign(url);
  };
  return (
    <div className="w-full">
      <button type="button" onClick={() => void go()} disabled={state === 'going'} className={PROVIDER_BTN} data-testid="google-signin">
        {state === 'going' ? <Loader2 size={17} className="animate-spin" /> : <GoogleG />} Continue with Google
      </button>
      {state === 'error' && <p role="alert" className="mt-2 text-center text-[14px] text-[#4A4E55]">Google sign-in is not available right now. Use email instead.</p>}
    </div>
  );
}

/**
 * Google Identity Services: One Tap (`oneTap`), and the button Google draws (`drawn`) only when the server
 * cannot run the code flow. Every attempt has a fresh nonce from the server.
 */
function GoogleIdentity({ onCredential, oneTap, drawn }: { onCredential: (credential: string) => Promise<unknown>; oneTap?: boolean; drawn: boolean }) {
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
      if (drawn && box.current) {
        box.current.innerHTML = '';
        id.renderButton(box.current, { theme: 'outline', size: 'large', width: box.current.offsetWidth || 360, text: 'continue_with', shape: 'pill', logo_alignment: 'center' });
      }
      if (oneTap && !oneTapShown) { oneTapShown = true; id.prompt(); }
    })();
    return () => { live = false; };
  }, [round, oneTap, drawn]);

  return drawn ? <div ref={box} className="flex min-h-[44px] w-full justify-center" /> : null;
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
      <button type="button" onClick={() => void go()} disabled={state === 'going'} className={PROVIDER_BTN} data-testid="github-signin">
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
  if (!providers.google && !providers.googleCode && !providers.github) return null;
  return (
    <>
      <div className="mb-6 flex flex-col items-center gap-3">
        {providers.googleCode && <GoogleCodeButton returnTo={returnTo} />}
        {providers.google && (oneTap || !providers.googleCode) && <GoogleIdentity onCredential={onGoogleCredential} oneTap={oneTap} drawn={!providers.googleCode} />}
        {providers.github && <GithubButton returnTo={returnTo} />}
      </div>
      <div className="relative my-6">
        <div className="absolute inset-0 flex items-center"><div className="w-full border-t border-[#E3E5E8]" /></div>
        <div className="relative flex justify-center text-xs"><span className="bg-white px-4 text-[#6B6F76]">{dividerLabel}</span></div>
      </div>
    </>
  );
}
