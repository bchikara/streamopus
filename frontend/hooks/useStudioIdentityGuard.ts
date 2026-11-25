'use client';

import { useEffect } from 'react';

import { identityDecision, userIdOfToken, type StudioRemoval } from '@/lib/studio/identityGuard';

interface Options {
  /** Who this tab entered the green room / studio as; null until then. */
  joinedUserId: string | null;
  /** The account the profile holds now (refetched on cross-tab storage changes). */
  profileUserId: string | null;
  stop: (why: StudioRemoval) => void;
}

/**
 * Stops this studio tab the moment the browser's account changes in another
 * tab (a guest or producer link opened in the same profile), instead of letting
 * it rejoin as that other person. Two signals: the token's storage event, which
 * fires in every other tab at once, and the refetched profile.
 */
export function useStudioIdentityGuard({ joinedUserId, profileUserId, stop }: Options): void {
  useEffect(() => {
    if (!joinedUserId) return;
    const onStorage = (e: StorageEvent) => {
      // key null: storage was cleared (signed out everywhere).
      if (e.key !== 'token' && e.key !== null) return;
      const decision = identityDecision({ joinedUserId, currentUserId: userIdOfToken(e.newValue) });
      if (decision !== 'rejoin') stop('identity-changed');
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [joinedUserId, stop]);

  useEffect(() => {
    if (!joinedUserId || !profileUserId) return;
    if (identityDecision({ joinedUserId, currentUserId: profileUserId }) !== 'rejoin') stop('identity-changed');
  }, [joinedUserId, profileUserId, stop]);
}
