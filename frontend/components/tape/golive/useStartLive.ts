'use client';

import { useCallback, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useSession } from '@/contexts/SessionContext';
import { useToast } from '@/contexts/ToastContext';
import { logger } from '@/lib/logger';

/**
 * Opens a fresh session in the studio with a setup's scenes: `live` also opens
 * the Go live dialog with that setup's destinations; otherwise the host lands
 * in the room to bring guests on first. The studio reads ?setup= and ?golive=.
 */
export function useStartLive() {
  const router = useRouter();
  const { createQuickSession } = useSession();
  const { showToast } = useToast();
  const [busy, setBusy] = useState<'live' | 'room' | null>(null);

  const start = useCallback(async (opts: { setupId?: string; name?: string; live: boolean }) => {
    if (busy) return;
    setBusy(opts.live ? 'live' : 'room');
    try {
      const day = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
      const s = await createQuickSession(opts.name ? `${opts.name} – ${day}` : undefined);
      const q = new URLSearchParams();
      if (opts.setupId) q.set('setup', opts.setupId);
      if (opts.live) q.set('golive', '1');
      router.push(`/studio/${s.id}${q.size ? `?${q.toString()}` : ''}`);
    } catch (err) {
      logger.error('Could not open the studio', err);
      showToast('error', 'Could not open the studio. Check your connection and try again.');
      setBusy(null);
    }
  }, [busy, createQuickSession, router, showToast]);

  return { start, busy };
}
