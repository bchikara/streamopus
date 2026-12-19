'use client';

import React, { createContext, useContext, useReducer, useEffect, useCallback } from 'react';
import { api, authApi } from '@/lib/api';
import type { AuthTokenPayload } from '@/lib/api';
import { AuthContextType, SignupData, AuthResponse, User } from './types';
import { authReducer, initialAuthState } from './reducer';
import { setUser, setLoading, setError, clearError as clearErrorAction, logoutAction } from './actions';
import { forgetPageCookie, rememberToken } from '@/lib/auth/rememberToken';
import { noteCookieSession, startSessionKeeper } from '@/lib/auth/session';
import { twoStepPath } from '@/lib/auth/twoStepApi';

/**
 * Two-step sign-in: the server answered "a code is needed" (backend
 * services/twoStep/gate.ts). Nothing is signed in yet; the code page finishes
 * it and goes on to the page the person was heading to.
 */
function toCodePage(response: unknown): boolean {
  if (!(response && typeof response === 'object' && (response as { twoStep?: unknown }).twoStep === true)) return false;
  const back = new URLSearchParams(window.location.search).get('redirect');
  window.location.assign(twoStepPath(back));
  return true;
}

// Create Context
const AuthContext = createContext<AuthContextType | undefined>(undefined);

// Provider Component
export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [state, dispatch] = useReducer(authReducer, initialAuthState);

  // Keep the sign-in alive: renew the 15-minute token and retry after a 401 (lib/auth/session).
  // Also drops the readable accessToken cookie older versions wrote (lib/auth/rememberToken).
  useEffect(() => { forgetPageCookie(); return startSessionKeeper(); }, []);

  // Refresh user data - now handled by UserProfileContext with GraphQL
  const refreshUser = useCallback(async () => {
    // User data is now fetched by UserProfileContext using GraphQL GET_ME query
    // This function is kept for backward compatibility but does nothing
    // The actual user state is managed by UserProfileContext
  }, []);

  // Login
  const login = useCallback(async (email: string, password: string, rememberMe = true): Promise<AuthResponse> => {
    try {
      dispatch(setLoading(true));
      const response = await authApi.signin({ email, password, rememberMe });
      if (toCodePage(response)) { dispatch(setLoading(false)); return { success: false, twoStep: true }; }

      if (response.success && response.data) {
        const { accessToken, user } = response.data;
        if (accessToken) {
          rememberToken(accessToken);
        }
        dispatch(setUser(user));
        dispatch(setLoading(false));
        return { success: true };
      } else {
        const errorMsg = response.message || 'Login failed';
        dispatch(setError(errorMsg));
        return { success: false, message: errorMsg, unverified: response.emailVerified === false, code: (response as { code?: string }).code };
      }
    } catch (error) {
      const errorMsg = (error as Error).message || 'Login failed';
      dispatch(setError(errorMsg));
      return { success: false, message: errorMsg };
    }
  }, []);

  // Signup
  const signup = useCallback(async (data: SignupData): Promise<AuthResponse> => {
    try {
      dispatch(setLoading(true));
      const response = await authApi.signup(data);

      if (response.success) {
        dispatch(setLoading(false));
        return {
          success: true,
          message: response.message || 'Signup successful! Please check your email to verify your account.',
        };
      } else {
        const errorMsg = response.message || 'Signup failed';
        dispatch(setError(errorMsg));
        return { success: false, message: errorMsg };
      }
    } catch (error) {
      const errorMsg = (error as Error).message || 'Signup failed';
      dispatch(setError(errorMsg));
      return { success: false, message: errorMsg };
    }
  }, []);

  // Google / GitHub: the server answers an access token like a password sign-in.
  const socialLogin = useCallback(async (path: string, body: Record<string, string>, label: string): Promise<AuthResponse> => {
    try {
      dispatch(setLoading(true));
      const response = await api.post<AuthTokenPayload>(path, body);
      if (toCodePage(response)) { dispatch(setLoading(false)); return { success: false, twoStep: true }; }
      if (response.success && response.data) {
        const { accessToken, user: oauthUser } = response.data;
        if (accessToken) rememberToken(accessToken);
        dispatch(setUser(oauthUser));
        dispatch(setLoading(false));
        return { success: true };
      }
      const errorMsg = response.message || `${label} sign-in failed`;
      dispatch(setError(errorMsg));
      return { success: false, message: errorMsg, code: response.code };
    } catch (error) {
      const errorMsg = (error as Error).message || `${label} sign-in failed`;
      dispatch(setError(errorMsg));
      return { success: false, message: errorMsg };
    }
  }, []);

  const googleLogin = useCallback((credential: string) => socialLogin('/api/oauth/google', { credential }, 'Google'), [socialLogin]);
  const githubLogin = useCallback((code: string, state: string) => socialLogin('/api/oauth/github', { code, state }, 'GitHub'), [socialLogin]);
  const googleCodeLogin = useCallback((code: string, state: string) => socialLogin('/api/oauth/google/code', { code, state }, 'Google'), [socialLogin]);
  // Workspace single sign-on: the provider's return page posts its code and state (backend services/sso/signIn.ts).
  const ssoLogin = useCallback((code: string, state: string) => socialLogin('/api/auth/sso/callback', { code, state }, 'Single sign-on'), [socialLogin]);

  // Forgot Password
  const forgotPassword = useCallback(async (email: string): Promise<AuthResponse> => {
    try {
      dispatch(setLoading(true));
      const response = await authApi.forgotPassword(email);

      dispatch(setLoading(false));
      if (response.success) {
        return {
          success: true,
          message: response.message || 'Password reset link sent! Please check your email.',
        };
      } else {
        const errorMsg = response.message || 'Failed to send reset email';
        dispatch(setError(errorMsg));
        return { success: false, message: errorMsg };
      }
    } catch (error) {
      const errorMsg = (error as Error).message || 'Failed to send reset email';
      dispatch(setError(errorMsg));
      return { success: false, message: errorMsg };
    }
  }, []);

  // Reset Password
  const resetPassword = useCallback(async (token: string, password: string): Promise<AuthResponse> => {
    try {
      dispatch(setLoading(true));
      const response = await authApi.resetPassword(token, password);

      dispatch(setLoading(false));
      if (response.success) {
        return {
          success: true,
          message: response.message || 'Password reset successful! You can now sign in with your new password.',
        };
      } else {
        const errorMsg = response.message || 'Failed to reset password';
        dispatch(setError(errorMsg));
        return { success: false, message: errorMsg, code: response.code };
      }
    } catch (error) {
      const errorMsg = (error as Error).message || 'Failed to reset password';
      dispatch(setError(errorMsg));
      return { success: false, message: errorMsg };
    }
  }, []);

  // Logout
  const logout = useCallback(async () => {
    // The sign-in cookies are HTTP-only and the API clears them (with COOKIE_DOMAIN, on the shared
    // domain too); the page only drops its own copies: the token and any readable cookie from before.
    forgetPageCookie();
    localStorage.removeItem('token');
    localStorage.clear();

    try {
      await authApi.logout();
    } catch {
      // server logout failure is non-fatal — local state is already cleared
    }
    // After the server cleared its HTTP-only cookies, so the profile re-check (which also
    // counts a cookie-only sign-in) finds this browser signed out.
    noteCookieSession(null);
    window.dispatchEvent(new Event('auth-token-changed'));

    dispatch(logoutAction());
  }, []);

  // Update User (for profile updates without re-fetching)
  const updateUser = useCallback((userData: Partial<User>) => {
    if (state.user) {
      dispatch(setUser({ ...state.user, ...userData }));
    }
  }, [state.user]);

  // Clear Error
  const clearError = useCallback(() => {
    dispatch(clearErrorAction());
  }, []);

  // Context Value
  const value: AuthContextType = {
    ...state,
    login,
    signup,
    logout,
    googleLogin,
    githubLogin,
    googleCodeLogin,
    ssoLogin,
    forgotPassword,
    resetPassword,
    refreshUser,
    updateUser,
    clearError,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

// Custom Hook
export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
