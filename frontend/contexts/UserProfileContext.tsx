'use client';

import { API_BASE_URL } from '@/lib/api-config';
import { asLoadError, kindOfStatus, LoadError } from '@/lib/net/loadError';
import { onReachability } from '@/lib/net/reachability';
import { logger } from '@/lib/logger';
import { cookieSessionUser, fetchSignedIn, noteCookieSession } from '@/lib/auth/session';
import { userIdOf } from '@/lib/auth/sessionRules';

const storedToken = (): string | null => {
  if (typeof window === 'undefined') return null;
  try { return localStorage.getItem('token'); } catch { return null; }
};
const storedTokenUser = (): string | null => userIdOf(storedToken());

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
  /** Two-step sign-in on, and the workspaces that require it (backend controllers/userSessionController.ts). */
  twoStep?: { enabled: boolean; requiredBy: Array<{ id: string; name: string }> };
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
  // Account deletion lives in Settings (components/tape/settings/AccountSections DeleteAccount, authApi.deleteAccount):
  // it needs re-authentication, which the old context helper here never sent.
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

  // The signed-in person's profile over REST (GET/PUT /api/user/profile).
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const request = useCallback(async (method: 'GET' | 'PUT', body?: unknown) => {
    const token = storedToken();
    const res = await fetchSignedIn(`${API_BASE_URL}/api/user/profile`, {
      method,
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (await res.json().catch(() => ({}))) as { message?: string; data?: { user?: Record<string, unknown> } };
    if (!res.ok) throw new LoadError(kindOfStatus(res.status), res.status, json.message || 'Profile request failed');
    return toUser(json.data?.user);
  }, []);

  // Signed in = the server answers the profile, with a kept token or the HTTP-only cookie alone
  // (lib/auth/sessionRules.ts). Until the first answer the person is unknown, not signed out:
  // reporting "not loading, no user" on the first render sent a refreshed studio to sign-in.
  const [checked, setChecked] = useState(false);
  const userRef = React.useRef<User | null>(null);
  userRef.current = user;

  const load = useCallback(async () => {
    setLoading(true);
    // A server or network fault is not a sign-out: keep who we know, so no page treats it as signed out.
    try {
      const u = await request('GET');
      setUser(u);
      setError(null);
      noteCookieSession(u && !storedToken() ? u.id : null);
    } catch (err) {
      setError(err);
      if (asLoadError(err).kind === 'signed-out') { setUser(null); noteCookieSession(null); }
    } finally {
      setLoading(false);
      setChecked(true);
    }
  }, [request]);

  // Cue reachable again: a profile that failed to load loads now.
  const failed = Boolean(error);
  useEffect(() => onReachability((up) => { if (up && failed) void load(); }), [failed, load]);

  useEffect(() => {
    void load();
    // A sign-in, sign-out or another account in this or another tab. A renewed token for the
    // same person changes nothing here, so a live studio is not re-checked every 15 minutes.
    // Anything else asks the server, so a cookie-only sign-in (a verify link) counts as one.
    const onChange = () => {
      const now = storedTokenUser() ?? cookieSessionUser();
      if (now && userRef.current?.id === now) return;
      void load();
    };
    window.addEventListener('storage', onChange);
    window.addEventListener('auth-token-changed', onChange);
    return () => {
      window.removeEventListener('storage', onChange);
      window.removeEventListener('auth-token-changed', onChange);
    };
  }, [load]);

  const updateProfile = async (input: UpdateProfileInput) => {
    try {
      setUser(await request('PUT', input));
    } catch (err) {
      logger.error('Failed to update profile:', err);
      throw err;
    }
  };

  const refetchUser = useCallback(async () => {
    try {
      await load();
    } catch (err) {
      logger.error('Failed to refetch user:', err);
    }
  }, [load]);

  const value = {
    user,
    loading: !checked || loading,
    error,
    updateProfile,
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
