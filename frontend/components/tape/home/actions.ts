'use client';

import { useCallback, useState } from 'react';
import { useRouter } from 'next/navigation';
import { defaultSessionFields, useSession } from '@/contexts/SessionContext';
import { useToast } from '@/contexts/ToastContext';
import { logger } from '@/lib/logger';
import { isPaywallError } from '@/lib/billing/paywall';
import type { Booking } from './data';

/**
 * The two actions that should take one click from the home:
 * Record (start a take now, straight into the green room) and Invite
 * (put a guest link on the clipboard for the next booking, or for a fresh
 * session if nothing is booked). Both say exactly what happened.
 */
export function useStudioActions(nextBooking?: Booking, openLink?: Booking) {
  const router = useRouter();
  const { createQuickSession, createSession } = useSession();
  const { showToast } = useToast();
  const [busy, setBusy] = useState<'record' | 'invite' | 'meeting' | null>(null);

  const record = useCallback(async () => {
    if (busy) return;
    setBusy('record');
    try {
      const s = await createQuickSession();
      router.push(`/studio/${s.id}`);
    } catch (err) {
      // Read-only after the trial: the upgrade dialog explains (lib/billing/paywall.ts), so no red toast here.
      if (isPaywallError(err)) { setBusy(null); return; }
      logger.error('Could not start a take', err);
      showToast('error', 'Could not start a take. Check your connection and try again.');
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
      if (isPaywallError(err)) return;
      logger.error('Could not copy invite link', err);
      showToast('error', 'Could not copy the guest link. Try again from the session page.');
    } finally {
      setBusy(null);
    }
  }, [busy, createQuickSession, nextBooking, openLink, showToast]);

  // A team meeting (components/studio/meeting): "Just a call" (notes off, the default) or "With notes"
  // (live transcript and assistant from the start); nothing is recorded either way (mtg-plain-call).
  const meeting = useCallback(async (notes = false) => {
    if (busy) return;
    setBusy('meeting');
    try {
      const day = new Date().toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
      const s = await createSession({ name: notes ? `Meeting – ${day}` : `Call – ${day}`, kind: 'meeting', meetingNotes: notes ? 'on' : 'off', ...defaultSessionFields() });
      router.push(`/studio/${s.id}`);
    } catch (err) {
      logger.error('Could not start a meeting', err);
      showToast('error', 'Could not start a meeting. Check your connection and try again.');
      setBusy(null);
    }
  }, [busy, createSession, router, showToast]);

  return { record, invite, meeting, busy };
}
