'use client';

import { API_BASE_URL } from '@/lib/api-config';
import { asLoadError, kindOfStatus, LoadError } from '@/lib/net/loadError';
import { onReachability } from '@/lib/net/reachability';
import { logger } from '@/lib/logger';

import React, { createContext, useCallback, useContext, useEffect, useState, ReactNode } from 'react';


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
  /** Linked under the recording consent line guests see. */
  recordingTermsUrl?: string | null;
  /** The account has a Cue password (deletion and email change ask for it). */
  hasPassword?: boolean;
  /** An email change waiting for the new address to confirm. */
  pendingEmail?: string | null;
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

/** The API returns social links flat; the app reads them grouped. */
function toUser(raw?: Record<string, unknown>): User | null {
  if (!raw) return null;
  const link = (k: string) => (typeof raw[k] === 'string' && raw[k] ? String(raw[k]) : undefined);
  return {
    ...(raw as unknown as User),
    id: String(raw.id ?? raw._id ?? ''),
    socialLinks: { website: link('website'), twitter: link('twitter'), instagram: link('instagram'), linkedin: link('linkedin'), youtube: link('youtube'), tiktok: link('tiktok'), facebook: link('facebook') },
  };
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

  // The signed-in person's profile over REST (GET/PUT /api/user/profile).
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const request = useCallback(async (method: 'GET' | 'PUT', body?: unknown) => {
    const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
    const res = await fetch(`${API_BASE_URL}/api/user/profile`, {
      method,
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (await res.json().catch(() => ({}))) as { message?: string; data?: { user?: Record<string, unknown> } };
    if (!res.ok) throw new LoadError(kindOfStatus(res.status), res.status, json.message || 'Profile request failed');
    return toUser(json.data?.user);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    // A server or network fault is not a sign-out: keep who we know, so no page treats it as signed out.
    try { setUser(await request('GET')); setError(null); } catch (err) { setError(err); if (asLoadError(err).kind === 'signed-out') setUser(null); } finally { setLoading(false); }
  }, [request]);

  // Cue reachable again: a profile that failed to load loads now.
  const failed = Boolean(error);
  useEffect(() => onReachability((up) => { if (up && failed && hasToken) void load(); }), [failed, hasToken, load]);

  useEffect(() => { if (hasToken) void load(); else if (hasToken === false) setUser(null); }, [hasToken, load]);

  const updateProfile = async (input: UpdateProfileInput) => {
    try {
      setUser(await request('PUT', input));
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
      await load();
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
