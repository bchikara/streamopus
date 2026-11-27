import { logger } from '@/lib/logger';
import type {
  ApiResponse,
  AuthTokenPayload,
  UserProfileData,
  SignupData,
  SigninData,
} from './types';

import { API_BASE_URL } from '@/lib/api-config';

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

  resendVerification: (email: string) =>
    api.post('/api/auth/resend-verification', { email }),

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
};

// OAuth API
export const oauthApi = {
  google: (credential: string) =>
    api.post('/api/oauth/google', { credential }),

  github: (code: string) => api.post('/api/oauth/github', { code }),

  getGithubUrl: () => api.get('/api/oauth/github/url'),
};

// User Profile API
export const userApi = {
  updateProfile: (data: UserProfileData) => api.put('/api/user/profile', data),

  getProfile: () => api.get('/api/user/profile'),
};

// Re-export types for convenience
export type { ApiResponse, AuthTokenPayload, UserProfileData, SignupData, SigninData } from './types';
