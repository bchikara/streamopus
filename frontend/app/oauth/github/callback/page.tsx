'use client';

import { useAuth } from '@/contexts/auth';
import { OAuthCallback } from '@/components/tape/auth/OAuthCallback';

/** GitHub's return page: POST /api/oauth/github checks the state and finishes PKCE (components/tape/auth/OAuthCallback.tsx). */
export default function GithubCallbackPage() {
  const { githubLogin } = useAuth();
  return <OAuthCallback name="GitHub" path="/oauth/github/callback" finish={githubLogin} />;
}
