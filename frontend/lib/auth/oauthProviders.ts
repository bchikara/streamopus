'use client';

import { useEffect, useState } from 'react';
import { oauthApi } from '@/lib/api';

/**
 * Which Google/GitHub buttons to show. The server says which providers have
 * keys (GET /api/oauth/providers); Google also needs the public client id
 * here. Unknown or unreachable: nothing extra is shown, no error.
 */

/**
 * `google`: Google sign-in is set up (One Tap, and the button Google draws as a fallback); `googleCode`: the
 * server can also run the code flow, so "Continue with Google" is our own button, the same as GitHub's.
 */
export interface OAuthProviders { google: boolean; googleCode: boolean; github: boolean }

const NONE: OAuthProviders = { google: false, googleCode: false, github: false };
const GOOGLE_CLIENT_ID = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID ?? '';
let cached: Promise<OAuthProviders> | null = null;

function loadProviders(): Promise<OAuthProviders> {
  cached ??= oauthApi.providers().then((r) => {
    if (!r.success || !r.data) { cached = null; return NONE; }
    return { google: Boolean(r.data.google && GOOGLE_CLIENT_ID), googleCode: Boolean(r.data.googleCode), github: Boolean(r.data.github) };
  });
  return cached;
}

export function useOAuthProviders(): OAuthProviders {
  const [providers, setProviders] = useState<OAuthProviders>(NONE);
  useEffect(() => {
    let live = true;
    void loadProviders().then((p) => { if (live) setProviders(p); });
    return () => { live = false; };
  }, []);
  return providers;
}

export const googleClientId = () => GOOGLE_CLIENT_ID;

/** GitHub leaves the site; the page to come back to waits here until the callback page reads it. */
const RETURN_KEY = 'cue:oauth-return';

export function keepOAuthReturn(path: string): void {
  try { sessionStorage.setItem(RETURN_KEY, path); } catch { /* private mode: lands on the dashboard */ }
}

export function takeOAuthReturn(): string | null {
  try {
    const path = sessionStorage.getItem(RETURN_KEY);
    sessionStorage.removeItem(RETURN_KEY);
    return path;
  } catch {
    return null;
  }
}
