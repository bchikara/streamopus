'use client';

import React, { createContext, useContext, useState, useEffect, ReactNode } from 'react';
import { useQuery, useMutation } from '@apollo/client/react';
import { usePathname } from 'next/navigation';
import { GET_ME, UPDATE_PROFILE, DELETE_ACCOUNT } from '@/lib/graphql/auth';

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
  provider: 'local' | 'google' | 'github';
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
  error: any;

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
  const pathname = usePathname();

  // Check if we should query based on current route
  const protectedRoutes = ['/dashboard', '/studio', '/editor', '/settings', '/profile'];
  const shouldQuery = protectedRoutes.some(route => pathname?.startsWith(route));

  // Query to get current user - only on protected pages
  const { data, loading, error, refetch } = useQuery(GET_ME, {
    fetchPolicy: 'cache-and-network',
    skip: !shouldQuery, // Skip query on public pages like /signin, /signup
  });

  // Mutations
  const [updateProfileMutation] = useMutation(UPDATE_PROFILE);
  const [deleteAccountMutation] = useMutation(DELETE_ACCOUNT);

  const user = data?.me || null;

  // Note: Authentication errors are handled automatically by errorLink in apollo-client.ts

  const updateProfile = async (input: UpdateProfileInput) => {
    try {
      await updateProfileMutation({
        variables: { input },
        refetchQueries: [{ query: GET_ME }],
      });
    } catch (err) {
      console.error('Failed to update profile:', err);
      throw err;
    }
  };

  const deleteAccount = async () => {
    try {
      await deleteAccountMutation();
      localStorage.removeItem('token');
      window.location.href = '/signin';
    } catch (err) {
      console.error('Failed to delete account:', err);
      throw err;
    }
  };

  const refetchUser = async () => {
    try {
      await refetch();
    } catch (err) {
      console.error('Failed to refetch user:', err);
    }
  };

  const value = {
    user,
    loading,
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
