import { logger } from '@/lib/logger';
import type {
  ApiResponse,
  AuthTokenPayload,
  UserProfileData,
  SignupData,
  SigninData,
} from './types';

import { API_BASE_URL } from '@/lib/api-config';
import { notePaywall } from '@/lib/billing/paywall';

class ApiClient {
  private baseUrl: string;

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl;
  }

  private async request<T>(
    endpoint: string,
    options: RequestInit = {}
  ): Promise<ApiResponse<T>> {
    const url = `${this.baseUrl}${endpoint}`;

    const headers: HeadersInit = {
      'Content-Type': 'application/json',
      ...options.headers,
    };

    let response: Response;
    try {
      response = await fetch(url, {
        ...options,
        headers,
        credentials: 'include', // Include HTTP-only cookies automatically
      });
    } catch (error) {
      // No answer at all (server down, offline): status 0 so screens can say "can't reach Cue", not "failed".
      logger.warn(`API request got no answer: ${endpoint}`, error);
      return { success: false, status: 0, message: 'Network error' };
    }

    try {
      // A crashed server or a proxy can answer with HTML; treat that as the status it came with.
      const data = await response.json().catch(() => null);
      if (data === null) return response.ok ? { success: true } : { success: false, status: response.status, message: 'Request failed' };

      if (!response.ok) {
        // A refused action (trial ended, plan feature, hours used up) opens the one upgrade dialog (lib/billing/paywall.ts).
        notePaywall(options.method, response.status, data);
        return {
          ...data,
          success: false,
          // Rate limits and some handlers send `error`, not `message` (e.g. "Too many sign-in attempts").
          message: data.message || data.error || 'Request failed',
          errors: data.errors,
          error: data.error,
          status: response.status,
        };
      }

      return data;
    } catch (error) {
      logger.error('API request error:', error);
      return {
        success: false,
        message: (error as Error).message || 'Network error',
      };
    }
  }

  async get<T>(endpoint: string): Promise<ApiResponse<T>> {
    return this.request<T>(endpoint, { method: 'GET' });
  }

  async post<T>(endpoint: string, data?: unknown): Promise<ApiResponse<T>> {
    return this.request<T>(endpoint, {
      method: 'POST',
      body: data ? JSON.stringify(data) : undefined,
    });
  }

  async put<T>(endpoint: string, data?: unknown): Promise<ApiResponse<T>> {
    return this.request<T>(endpoint, {
      method: 'PUT',
      body: data ? JSON.stringify(data) : undefined,
    });
  }

  async patch<T>(endpoint: string, data?: unknown): Promise<ApiResponse<T>> {
    return this.request<T>(endpoint, {
      method: 'PATCH',
      body: data ? JSON.stringify(data) : undefined,
    });
  }

  async delete<T>(endpoint: string, data?: unknown): Promise<ApiResponse<T>> {
    return this.request<T>(endpoint, { method: 'DELETE', body: data ? JSON.stringify(data) : undefined });
  }
}

export const api = new ApiClient(API_BASE_URL);

// Auth API
export const authApi = {
  signup: (data: SignupData) => api.post('/api/auth/signup', data),

  signin: (data: SigninData) => api.post<AuthTokenPayload>('/api/auth/signin', data),

  verifyEmail: (token: string) =>
    api.get(`/api/auth/verify-email/${encodeURIComponent(token)}`),

  /** `redirect`: the page to land on after verifying (kept with the new link, server utils/returnPath). */
  resendVerification: (email: string, redirect?: string | null) =>
    api.post('/api/auth/resend-verification', { email, ...(redirect ? { redirect } : {}) }),

  forgotPassword: (email: string) =>
    api.post('/api/auth/forgot-password', { email }),

  resetPassword: (token: string, password: string) =>
    api.post('/api/auth/reset-password', { token, password }),

  logout: () => api.post('/api/auth/logout'),

  /** Deletes the account and everything in it (server: services/accountDeletion). Needs the password, or a sign-in in the last 10 minutes. */
  deleteAccount: (password?: string) => api.delete('/api/auth/account', password ? { password } : undefined),

  /** Starts an email change: a link to the new address, a notice to the old one. */
  requestEmailChange: (email: string, password?: string) => api.post<{ pendingEmail: string }>('/api/auth/email-change', { email, ...(password ? { password } : {}) }),

  confirmEmailChange: (token: string) => api.post<{ email: string }>('/api/auth/email-change/confirm', { token }),

  getCurrentUser: () => api.get('/api/auth/me'),

  /** The password and the linked Google/GitHub identities (Settings > Account). */
  signInMethods: () => api.get<SignInMethods>('/api/auth/sign-in-methods'),

  /** Unlinks one identity; needs the password, or a sign-in in the last 10 minutes. Never the last way in (409). */
  unlinkIdentity: (provider: string, providerId: string, password?: string) =>
    api.delete<SignInMethods>(`/api/auth/identities/${encodeURIComponent(provider)}/${encodeURIComponent(providerId)}`, password ? { password } : undefined),

  /** Adds a password to a Google/GitHub-only account (needs a sign-in in the last 10 minutes). */
  addPassword: (password: string) => api.post('/api/auth/password', { password }),
};

export interface SignInMethods {
  password: boolean;
  identities: Array<{ provider: 'google' | 'github'; providerId: string; email: string | null; linkedAt: string }>;
}

// OAuth API
export const oauthApi = {
  /** Which sign-in buttons the server can serve (keys configured). */
  providers: () => api.get<{ google: boolean; googleCode?: boolean; github: boolean }>('/api/oauth/providers'),

  /** A nonce for Google Identity Services; the server keeps it in an HTTP-only cookie and checks the ID token. */
  googleNonce: () => api.get<{ nonce: string }>('/api/oauth/google/nonce'),

  getGithubUrl: () => api.get<{ url: string }>('/api/oauth/github/url'),

  /** Google sign-in from our own button: the server builds the URL (state, nonce, PKCE kept in its cookie). */
  getGoogleUrl: () => api.get<{ url: string }>('/api/oauth/google/url'),
};

// User Profile API
export const userApi = {
  updateProfile: (data: UserProfileData) => api.put('/api/user/profile', data),

  getProfile: () => api.get('/api/user/profile'),
};

// Re-export types for convenience
export type { ApiResponse, AuthTokenPayload, UserProfileData, SignupData, SigninData } from './types';
