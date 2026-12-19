'use client';

import { useUserProfile } from '@/contexts/UserProfileContext';
import { useApiData } from '@/lib/net/useApiData';
import { PAYWALL_EVENT } from '@/lib/billing/paywall';
import type { Access } from '@/lib/billing/accessView';
import { loadAccess } from '../settings/billing/billingApi';

/**
 * The signed-in account's trial or read-only state (GET /api/billing/access).
 * Guests and signed-out visitors have none: guests are always free. Loads
 * again when a refusal arrives, so a banner appears the moment the trial ends.
 */
export function useAccess(): Access | null {
  const { user } = useUserProfile();
  const host = Boolean(user) && user?.provider !== 'guest';
  const q = useApiData(host ? 'billing-access' : null, loadAccess, { events: [PAYWALL_EVENT] });
  return host ? q.data?.access ?? null : null;
}
