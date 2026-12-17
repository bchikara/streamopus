'use client';

import { useEffect, useState } from 'react';
import { ReleaseSignCard, SignedLine } from '@/components/tape/booking/ReleaseSign';
import { loadBooking, markSeen, signRelease, type GuestBookingView } from '@/lib/booking/api';
import { logger } from '@/lib/logger';

/**
 * The guest release in the green room, for a guest who came through their
 * booking email's link (it carries `?b=<booking key>`). Riverside and
 * Zencastr put guest paperwork before the call; here it sits under the
 * recording notice as a card, never a blocking modal: joining still works,
 * and the host is warned (not stopped) if they record before it is signed.
 * Once signed it shrinks to one line.
 */

const KEY = (sessionId: string) => `cue-booking:${sessionId}`;

function bookingKey(sessionId: string, fromUrl: string | null): string | null {
  try {
    if (fromUrl) { sessionStorage.setItem(KEY(sessionId), fromUrl); return fromUrl; }
    return sessionStorage.getItem(KEY(sessionId));
  } catch { return fromUrl; }
}

export function BookedRelease({ sessionId, fromUrl, isGuest }: { sessionId: string; fromUrl: string | null; isGuest: boolean }) {
  const [token, setToken] = useState<string | null>(null);
  const [b, setB] = useState<GuestBookingView | null>(null);
  useEffect(() => { setToken(bookingKey(sessionId, fromUrl)); }, [sessionId, fromUrl]);
  useEffect(() => {
    if (!token || !isGuest) return;
    let alive = true;
    void markSeen(token, sessionId);
    loadBooking(token).then((v) => { if (alive && v.sessionId === sessionId) setB(v); }).catch((e: unknown) => logger.warn('[green-room] booking not loaded', { error: String(e) }));
    return () => { alive = false; };
  }, [token, isGuest, sessionId]);
  if (!token || !b?.release) return null;
  // A booking-form signature nobody confirmed does not count here either: the guest signs fresh (never confirms it in the green room).
  const signed = b.release.signed?.verified ? b.release.signed : null;
  return (
    <section aria-label="Guest release" data-testid="green-room-release" className="mt-3 space-y-2 rounded-[16px] border-[1.5px] border-black bg-white p-4">
      <p className="text-[15px] font-semibold">{signed ? b.release.name : `${b.host} asks you to sign the guest release`}</p>
      {signed ? <SignedLine signed={signed} /> : (
        <ReleaseSignCard release={b.release} signed={null} onSign={async (name) => {
          const r = await signRelease(token, name, 'greenroom');
          if (r.ok) { setB(r.value); return null; }
          return r.message;
        }} />
      )}
    </section>
  );
}
