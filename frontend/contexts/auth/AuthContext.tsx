'use client';

import React, { createContext, useContext, useReducer, useEffect, useCallback } from 'react';
import { api, authApi } from '@/lib/api';
import { useMutation } from '@apollo/client/react';
import { LOGOUT } from '@/lib/graphql/auth';
import { client } from '@/lib/apollo/apollo-client';
import { AuthContextType, SignupData, AuthResponse } from './types';
import { authReducer, initialAuthState } from './reducer';
import { setUser, setLoading, setError, clearError as clearErrorAction, logoutAction } from './actions';

// Create Context
const AuthContext = createContext<AuthContextType | undefined>(undefined);

// Provider Component
export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [state, dispatch] = useReducer(authReducer, initialAuthState);
  const [logoutMutation] = useMutation(LOGOUT);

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
        // Store token in localStorage (Discord approach) for immediate availability
        if (response.data.accessToken) {
          localStorage.setItem('token', response.data.accessToken);
          // Dispatch custom event to notify contexts in same tab
          window.dispatchEvent(new Event('auth-token-changed'));
        }
        // Backend also sets HTTP-only cookies as fallback
        dispatch(setUser(response.data.user));
        dispatch(setLoading(false));
        return { success: true };
      } else {
        const errorMsg = response.message || 'Login failed';
        dispatch(setError(errorMsg));
        return { success: false, message: errorMsg };
      }
    } catch (error: any) {
      const errorMsg = error.message || 'Login failed';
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
    } catch (error: any) {
      const errorMsg = error.message || 'Signup failed';
      dispatch(setError(errorMsg));
      return { success: false, message: errorMsg };
    }
  }, []);

  // Google Login
  const googleLogin = useCallback(async (credential: string): Promise<AuthResponse> => {
    try {
      dispatch(setLoading(true));
      const response = await api.post('/api/oauth/google', { credential });

      if (response.success && response.data) {
        // Store token in localStorage (Discord approach) for immediate availability
        if (response.data.accessToken) {
          localStorage.setItem('token', response.data.accessToken);
          // Dispatch custom event to notify contexts in same tab
          window.dispatchEvent(new Event('auth-token-changed'));
        }
        // Backend also sets HTTP-only cookies as fallback
        dispatch(setUser(response.data.user));
        dispatch(setLoading(false));
        return { success: true };
      } else {
        const errorMsg = response.message || 'Google login failed';
        dispatch(setError(errorMsg));
        return { success: false, message: errorMsg };
      }
    } catch (error: any) {
      const errorMsg = error.message || 'Google login failed';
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
    } catch (error: any) {
      const errorMsg = error.message || 'Failed to send reset email';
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
    } catch (error: any) {
      const errorMsg = error.message || 'Failed to reset password';
      dispatch(setError(errorMsg));
      return { success: false, message: errorMsg };
    }
  }, []);

  // Logout
  const logout = useCallback(async () => {
    console.log('🚪 Logging out user...');

    // AGGRESSIVE COOKIE DELETION - Try EVERY possible combination
    const deleteCookie = (name: string) => {
      // Get all possible paths
      const paths = ['/', '/api', '/graphql', '/dashboard'];

      // Get all possible domains
      const hostname = window.location.hostname;
      const domains = [
        hostname,
        `.${hostname}`,
        'localhost',
        '.localhost',
        '127.0.0.1',
        '', // No domain
      ];

      // Try EVERY combination
      paths.forEach(path => {
        domains.forEach(domain => {
          if (domain) {
            // With domain
            document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=${path}; domain=${domain}`;
            document.cookie = `${name}=; max-age=0; path=${path}; domain=${domain}`;
          }
          // Without domain
          document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=${path}`;
          document.cookie = `${name}=; max-age=0; path=${path}`;
        });
      });

      // Also try without path
      domains.forEach(domain => {
        if (domain) {
          document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 UTC; domain=${domain}`;
          document.cookie = `${name}=; max-age=0; domain=${domain}`;
        }
      });

      // And without any attributes at all
      document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 UTC`;
      document.cookie = `${name}=; max-age=0`;

      console.log(`🗑️ Attempted to delete cookie: ${name}`);
    };

    // Delete all auth cookies
    deleteCookie('accessToken');
    deleteCookie('refreshToken');
    deleteCookie('token');

    console.log('🍪 Cookie deletion attempted with all combinations');

    // Clear localStorage
    localStorage.removeItem('token');
    localStorage.clear();

    // Dispatch custom event to notify contexts
    window.dispatchEvent(new Event('auth-token-changed'));

    console.log('💾 LocalStorage cleared');

    try {
      // Call logout mutation to clear server-side session
      await logoutMutation();
      console.log('🔐 Backend logout called');
    } catch (error) {
      console.log('⚠️ Backend logout failed, but continuing with client cleanup');
    }

    try {
      // Clear Apollo cache
      await client.clearStore();
      console.log('🗑️ Apollo cache cleared');
    } catch (error) {
      console.log('⚠️ Cache clear failed');
    }

    // Clear context state
    dispatch(logoutAction());

    console.log('✅ LOGOUT COMPLETE - ALL DATA CLEARED');

    // Log remaining cookies to debug
    console.log('📋 Remaining cookies:', document.cookie);
  }, [logoutMutation]);

  // Update User (for profile updates without re-fetching)
  const updateUser = useCallback((userData: Partial<any>) => {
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
