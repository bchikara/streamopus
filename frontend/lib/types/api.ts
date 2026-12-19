export interface ApiResponse<T = unknown> {
  success: boolean;
  message?: string;
  data?: T;
  errors?: Array<{ field?: string; message: string }>;
  error?: string;
  /** HTTP status of a failed request (409 = conflict), so callers can tell cases apart. */
  status?: number;
  /** Sign-in with the right password but an address not yet verified. */
  emailVerified?: boolean;
  /** Re-authentication needed: 'password' (wrong) or 'recent-sign-in'. */
  reauth?: 'password' | 'recent-sign-in';
  /** Why a link failed: 'expired', 'invalid', 'taken'. */
  code?: string;
}

export interface UserProfileData {
  name?: string;
  bio?: string;
  website?: string;
  twitter?: string;
  instagram?: string;
  linkedin?: string;
  youtube?: string;
  tiktok?: string;
  facebook?: string;
  /** The host's own terms for guests, linked under the recording consent line (https only; empty clears it). */
  recordingTermsUrl?: string | null;
}

export interface SignupData {
  name: string;
  email: string;
  password: string;
  useCase?: string;
  teamSize?: string;
  /** Same-site page to land on after the verification link (kept with the token). */
  redirect?: string;
  /** Where the sign-up started ('guest-end' from the guest end screen), for the signed_up event's `via`. */
  from?: string;
}

export interface SigninData {
  email: string;
  password: string;
  /** false: this sign-in ends when the browser closes (and after 1 idle day). */
  rememberMe?: boolean;
}

export interface AuthTokenPayload {
  accessToken: string;
  user: {
    id: string;
    name: string;
    email: string;
    picture?: string;
    provider?: string;
    emailVerified: boolean;
  };
}

export interface AuthResponse {
  success: boolean;
  message?: string;
  data?: AuthTokenPayload;
}
