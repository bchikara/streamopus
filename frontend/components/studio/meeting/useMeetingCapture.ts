'use client';

import { useEffect, useState } from 'react';
import { startCapture, type CaptureTrouble } from '@/lib/meeting/recorder';

/**
 * Sends this person's mic to the live transcript while `active` (see
 * lib/meeting/capture.ts shouldTranscribe). Restarts when the mic track
 * changes (another device picked in Settings). Returns a calm trouble state
 * when the transcriber is busy or not running.
 */
export function useMeetingCapture(sessionId: string, stream: MediaStream | null, active: boolean): CaptureTrouble {
  const [trouble, setTrouble] = useState<CaptureTrouble>(null);
  const track = stream?.getAudioTracks()[0] ?? null;
  const trackId = track?.id ?? '';
  useEffect(() => {
    if (!active || !track || track.readyState === 'ended') return;
    return startCapture(sessionId, track, setTrouble);
    // The track object is identified by its id; a new device gives a new id.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, active, trackId]);
  return active ? trouble : null;
}
