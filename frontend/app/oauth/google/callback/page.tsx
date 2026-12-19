'use client';

import { useAuth } from '@/contexts/auth';
import { OAuthCallback } from '@/components/tape/auth/OAuthCallback';

/**
 * Google's return page for our own "Continue with Google" button: POST /api/oauth/google/code checks the state,
 * finishes PKCE and verifies the ID token's audience and nonce (components/tape/auth/OAuthCallback.tsx).
 */
export default function GoogleCallbackPage() {
  const { googleCodeLogin } = useAuth();
  return <OAuthCallback name="Google" path="/oauth/google/callback" finish={googleCodeLogin} />;
}
