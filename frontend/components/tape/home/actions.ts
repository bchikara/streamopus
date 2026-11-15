'use client';

import { useCallback, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useSession } from '@/contexts/SessionContext';
import { useToast } from '@/contexts/ToastContext';
import { logger } from '@/lib/logger';
import type { Booking } from './data';

/**
 * The two actions that should take one click from the home:
 * Record (start a take now, straight into the green room) and Invite
 * (put a guest link on the clipboard for the next booking, or for a fresh
 * session if nothing is booked). Both say exactly what happened.
 */
export function useStudioActions(nextBooking?: Booking, openLink?: Booking) {
  const router = useRouter();
  const { createQuickSession } = useSession();
  const { showToast } = useToast();
  const [busy, setBusy] = useState<'record' | 'invite' | 'live' | null>(null);

  const record = useCallback(async () => {
    if (busy) return;
    setBusy('record');
    try {
      const s = await createQuickSession();
      router.push(`/studio/${s.id}`);
    } catch (err) {
      logger.error('Could not start a take', err);
      showToast('error', 'Could not start a take. Check your connection and try again.');
      setBusy(null);
    }
  }, [busy, createQuickSession, router, showToast]);

  // Go live: a fresh session, through the green room, into the studio with the Go live dialog open.
  const goLive = useCallback(async () => {
    if (busy) return;
    setBusy('live');
    try {
      const s = await createQuickSession();
      router.push(`/studio/${s.id}?golive=1`);
    } catch (err) {
      logger.error('Could not open the studio to go live', err);
      showToast('error', 'Could not open the studio. Check your connection and try again.');
      setBusy(null);
    }
  }, [busy, createQuickSession, router, showToast]);

  const invite = useCallback(async () => {
    if (busy) return;
    setBusy('invite');
    try {
      const use = nextBooking?.shareToken ? nextBooking : openLink;
      let token = use?.shareToken;
      let label = use ? `for ${use.name}` : '';
      if (!token) {
        const s = await createQuickSession();
        token = s.shareToken;
        label = 'for a new session';
      }
      if (!token) throw new Error('No join link on session');
      await navigator.clipboard.writeText(`${window.location.origin}/join/${token}`);
      showToast('success', `Guest link copied ${label}. Paste it anywhere.`);
    } catch (err) {
      logger.error('Could not copy invite link', err);
      showToast('error', 'Could not copy the guest link. Try again from the session page.');
    } finally {
      setBusy(null);
    }
  }, [busy, createQuickSession, nextBooking, openLink, showToast]);

  return { record, invite, goLive, busy };
}
