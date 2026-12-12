'use client';

import { useEffect, useRef } from 'react';
import type { Socket } from 'socket.io-client';

/**
 * A take started with a booked guest on stage who has not signed the
 * release (backend services/guestBooking/takeWarning.ts): one calm warning
 * line for whoever pressed Record. Never stops the take; the guest can still
 * sign in the green room or from their booking link.
 */
export function useReleaseWarning(socket: Socket | null, notify: (message: string) => void): void {
  const notifyRef = useRef(notify);
  notifyRef.current = notify;
  useEffect(() => {
    if (!socket) return;
    const on = (d: { message?: unknown }) => { if (typeof d?.message === 'string' && d.message) notifyRef.current(d.message); };
    socket.on('release:unsigned', on);
    return () => { socket.off('release:unsigned', on); };
  }, [socket]);
}
