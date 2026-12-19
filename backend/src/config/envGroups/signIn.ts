import { IS_PROD } from './mode';
import { optional, required } from '../envReaders';

/** Sign in with Google / GitHub. One part of config/env.ts (the DEPLOY.md table group of the same name). */
export interface SignInEnv {
  /** Google sign-in web client id (same value as the frontend NEXT_PUBLIC_GOOGLE_CLIENT_ID). */
  GOOGLE_CLIENT_ID: string;
  /**
   * The same Google web client's secret. With it, "Continue with Google" is our own button and a code flow
   * (GET /api/oauth/google/url, POST /api/oauth/google/code; redirect URI <FRONTEND_URL>/oauth/google/callback).
   * Without it the page falls back to the button Google draws. One Tap needs only the client id.
   */
  GOOGLE_CLIENT_SECRET: string;
  /** GitHub sign-in (not wired in the app yet). */
  GITHUB_CLIENT_ID: string;
  GITHUB_CLIENT_SECRET: string;
}

export const signInEnv: SignInEnv = {
  GOOGLE_CLIENT_ID: IS_PROD ? required('GOOGLE_CLIENT_ID') : optional('GOOGLE_CLIENT_ID', ''),
  GOOGLE_CLIENT_SECRET: optional('GOOGLE_CLIENT_SECRET', ''),
  GITHUB_CLIENT_ID: optional('GITHUB_CLIENT_ID', ''),
  GITHUB_CLIENT_SECRET: optional('GITHUB_CLIENT_SECRET', ''),
};
