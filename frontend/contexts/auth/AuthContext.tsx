'use client';

import React, { createContext, useContext, useReducer, useEffect, useCallback } from 'react';
import { api, authApi } from '@/lib/api';
import type { AuthTokenPayload } from '@/lib/api';
import { client } from '@/lib/apollo/apollo-client';
import { AuthContextType, SignupData, AuthResponse, User } from './types';
import { authReducer, initialAuthState } from './reducer';
import { setUser, setLoading, setError, clearError as clearErrorAction, logoutAction } from './actions';

// Set the `accessToken` cookie the middleware reads to gate /dashboard. Client
// JS can't set httpOnly, so this is a readable cookie scoped to the site; the
// JWT itself is the bearer. Secure only over HTTPS so it still works on
// http://localhost during plain `npm run dev`.
function setAuthCookie(token: string, maxAgeSeconds = 60 * 60 * 24 * 7) {
  if (typeof document === 'undefined') return;
  const secure = window.location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `accessToken=${token}; path=/; max-age=${maxAgeSeconds}; SameSite=Lax${secure}`;
}

// Create Context
const AuthContext = createContext<AuthContextType | undefined>(undefined);

// Provider Component
export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [state, dispatch] = useReducer(authReducer, initialAuthState);

  // Initialize auth on mount - now handled by UserProfileContext
  useEffect(() => {
    // User authentication is now handled by UserProfileContext using GraphQL
    // This is kept for backward compatibility but does nothing
  }, []);

  // Refresh user data - now handled by UserProfileContext with GraphQL
  const refreshUser = useCallback(async () => {
    // User data is now fetched by UserProfileContext using GraphQL GET_ME query
    // This function is kept for backward compatibility but does nothing
    // The actual user state is managed by UserProfileContext
  }, []);

  // Login
  const login = useCallback(async (email: string, password: string): Promise<AuthResponse> => {
    try {
      dispatch(setLoading(true));
      const response = await authApi.signin({ email, password });

      if (response.success && response.data) {
        const { accessToken, user } = response.data;
        if (accessToken) {
          localStorage.setItem('token', accessToken);
          setAuthCookie(accessToken);
          window.dispatchEvent(new Event('auth-token-changed'));
        }
        dispatch(setUser(user));
        dispatch(setLoading(false));
        return { success: true };
      } else {
        const errorMsg = response.message || 'Login failed';
        dispatch(setError(errorMsg));
        return { success: false, message: errorMsg };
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

  // Google Login
  const googleLogin = useCallback(async (credential: string): Promise<AuthResponse> => {
    try {
      dispatch(setLoading(true));
      const response = await api.post<AuthTokenPayload>('/api/oauth/google', { credential });

      if (response.success && response.data) {
        const { accessToken, user: oauthUser } = response.data;
        if (accessToken) {
          localStorage.setItem('token', accessToken);
          setAuthCookie(accessToken);
          window.dispatchEvent(new Event('auth-token-changed'));
        }
        dispatch(setUser(oauthUser));
        dispatch(setLoading(false));
        return { success: true };
      } else {
        const errorMsg = response.message || 'Google login failed';
        dispatch(setError(errorMsg));
        return { success: false, message: errorMsg };
      }
    } catch (error) {
      const errorMsg = (error as Error).message || 'Google login failed';
      dispatch(setError(errorMsg));
      return { success: false, message: errorMsg };
    }
  }, []);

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
        return { success: false, message: errorMsg };
      }
    } catch (error) {
      const errorMsg = (error as Error).message || 'Failed to reset password';
      dispatch(setError(errorMsg));
      return { success: false, message: errorMsg };
    }
  }, []);

  // Logout
  const logout = useCallback(async () => {
    const deleteCookie = (name: string) => {
      const paths = ['/', '/api', '/graphql', '/dashboard'];
      const hostname = window.location.hostname;
      const domains = [hostname, `.${hostname}`, 'localhost', '.localhost', '127.0.0.1', ''];

      paths.forEach(path => {
        domains.forEach(domain => {
          if (domain) {
            document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=${path}; domain=${domain}`;
            document.cookie = `${name}=; max-age=0; path=${path}; domain=${domain}`;
          }
          document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=${path}`;
          document.cookie = `${name}=; max-age=0; path=${path}`;
        });
        domains.forEach(domain => {
          if (domain) {
            document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 UTC; domain=${domain}`;
            document.cookie = `${name}=; max-age=0; domain=${domain}`;
          }
        });
      });

      document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 UTC`;
      document.cookie = `${name}=; max-age=0`;
    };

    deleteCookie('accessToken');
    deleteCookie('refreshToken');
    deleteCookie('token');

    localStorage.removeItem('token');
    localStorage.clear();
    window.dispatchEvent(new Event('auth-token-changed'));

    try {
      await authApi.logout();
    } catch {
      // server logout failure is non-fatal — local state is already cleared
    }

    try {
      await client.clearStore();
    } catch {
      // non-fatal
    }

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
