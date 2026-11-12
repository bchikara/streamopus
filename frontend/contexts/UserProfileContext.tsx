'use client';

import { API_BASE_URL } from '@/lib/api-config';
import { logger } from '@/lib/logger';

import React, { createContext, useContext, useState, ReactNode } from 'react';
import { useQuery, useMutation } from '@apollo/client/react';
import { GET_ME, UPDATE_PROFILE } from '@/lib/graphql/auth';


interface SocialLinks {
  website?: string;
  twitter?: string;
  instagram?: string;
  linkedin?: string;
  youtube?: string;
  tiktok?: string;
  facebook?: string;
}

interface User {
  id: string;
  name: string;
  email: string;
  picture?: string;
  bio?: string;
  provider: 'local' | 'google' | 'github' | 'guest';
  emailVerified: boolean;
  useCase?: 'podcasting' | 'gaming' | 'education' | 'business' | 'content' | 'other';
  teamSize?: 'solo' | 'SMALL' | 'MEDIUM' | 'LARGE' | 'XLARGE';
  socialLinks?: SocialLinks;
  createdAt: string;
  updatedAt: string;
}

interface UpdateProfileInput {
  name?: string;
  bio?: string;
  picture?: string;
  useCase?: 'podcasting' | 'gaming' | 'education' | 'business' | 'content' | 'other';
  teamSize?: 'solo' | 'SMALL' | 'MEDIUM' | 'LARGE' | 'XLARGE';
  website?: string;
  twitter?: string;
  instagram?: string;
  linkedin?: string;
  youtube?: string;
  tiktok?: string;
  facebook?: string;
}

interface UserProfileContextType {
  // User data
  user: User | null;
  loading: boolean;
  error: unknown;

  // Actions
  updateProfile: (input: UpdateProfileInput) => Promise<void>;
  deleteAccount: () => Promise<void>;
  refetchUser: () => Promise<void>;

  // UI states
  profileModalOpen: boolean;
  setProfileModalOpen: (open: boolean) => void;

  settingsModalOpen: boolean;
  setSettingsModalOpen: (open: boolean) => void;

  deleteAccountModalOpen: boolean;
  setDeleteAccountModalOpen: (open: boolean) => void;
}

const UserProfileContext = createContext<UserProfileContextType | undefined>(undefined);

export function UserProfileProvider({ children }: { children: ReactNode }) {
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [deleteAccountModalOpen, setDeleteAccountModalOpen] = useState(false);

  // Check if token exists before running query (Discord approach)
  // Use state to make it reactive
  // null = not checked yet. Until the first check runs, the user is unknown, not signed out:
  // reporting "not loading, no user" on the first render sent a refreshed studio to sign-in.
  const [hasToken, setHasToken] = React.useState<boolean | null>(null);

  React.useEffect(() => {
    const checkToken = () => {
      if (typeof window === 'undefined') return false;
      const localToken = localStorage.getItem('token');
      const cookies = document.cookie.split(';');
      const accessTokenCookie = cookies.find(c => c.trim().startsWith('accessToken='));
      const hasTokenValue = !!(localToken || accessTokenCookie);
      return hasTokenValue;
    };

    // Check immediately
    setHasToken(checkToken());

    // Re-check when storage changes (cross-tab)
    const handleStorageChange = () => setHasToken(checkToken());
    window.addEventListener('storage', handleStorageChange);

    // Re-check when custom auth event fires (same-tab)
    window.addEventListener('auth-token-changed', handleStorageChange);

    return () => {
      window.removeEventListener('storage', handleStorageChange);
      window.removeEventListener('auth-token-changed', handleStorageChange);
    };
  }, []);

  // Query to get current user (skip if no token available)
  const { data, loading, error, refetch } = useQuery(GET_ME, {
    fetchPolicy: 'cache-and-network',
    skip: !hasToken, // Don't run query if no token exists
  });

  // Mutations
  const [updateProfileMutation] = useMutation(UPDATE_PROFILE);

  const user = (data as { me?: User } | undefined)?.me || null;

  // Note: Authentication errors are handled automatically by errorLink in apollo-client.ts

  const updateProfile = async (input: UpdateProfileInput) => {
    try {
      await updateProfileMutation({
        variables: { input },
        refetchQueries: [{ query: GET_ME }],
      });
    } catch (err) {
      logger.error('Failed to update profile:', err);
      throw err;
    }
  };

  const deleteAccount = async () => {
    try {
      const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
      const response = await fetch(`${API_BASE_URL}/api/auth/account`, {
        method: 'DELETE',
        credentials: 'include',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!response.ok) {
        const err = await response.json().catch(() => ({ message: 'Failed to delete account' }));
        throw new Error(err.message);
      }
      localStorage.removeItem('token');
      window.location.href = '/signin';
    } catch (err) {
      logger.error('Failed to delete account:', err);
      throw err;
    }
  };

  const refetchUser = async () => {
    try {
      await refetch();
    } catch (err) {
      logger.error('Failed to refetch user:', err);
    }
  };

  const value = {
    user,
    loading: hasToken === null || loading,
    error,
    updateProfile,
    deleteAccount,
    refetchUser,
    profileModalOpen,
    setProfileModalOpen,
    settingsModalOpen,
    setSettingsModalOpen,
    deleteAccountModalOpen,
    setDeleteAccountModalOpen,
  };

  return (
    <UserProfileContext.Provider value={value}>
      {children}
    </UserProfileContext.Provider>
  );
}

export function useUserProfile() {
  const context = useContext(UserProfileContext);
  if (context === undefined) {
    throw new Error('useUserProfile must be used within a UserProfileProvider');
  }
  return context;
}
