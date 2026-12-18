'use client';

import { useEffect, useRef, useState } from 'react';
import { readRoom } from '@/lib/meeting/large/roomApi';
import { startsQuiet } from '@/lib/meeting/large/joinDefaults';

/**
 * A big meeting's green room starts with the mic and camera switches off
 * (lib/meeting/large/joinDefaults.ts); the person turns them on if they want,
 * and joins with whatever they left. Moves the switches once, only after the
 * preview is up and only if the person has not touched them yet. Returns
 * whether it did, so the green room can say why they are off.
 */
export function useQuietEntry(i: {
  sessionId: string; meeting: boolean; role: 'host' | 'producer' | 'guest' | null; ready: boolean;
  cameraOn: boolean; micOn: boolean; toggleCamera: () => unknown; toggleMic: () => unknown;
}): { quiet: boolean; touched: () => void } {
  const [present, setPresent] = useState<number | null>(null);
  const [quiet, setQuiet] = useState(false);
  const done = useRef(false);
  const { sessionId, meeting } = i;

  useEffect(() => {
    if (!meeting) return;
    let alive = true;
    void readRoom(sessionId).then((r) => { if (alive) setPresent(typeof r.body?.present === 'number' ? r.body.present : 0); });
    return () => { alive = false; };
  }, [sessionId, meeting]);

  useEffect(() => {
    if (done.current || !i.ready || present === null || i.role === null) return;
    done.current = true;
    if (!startsQuiet({ meeting, role: i.role, present })) return;
    if (i.micOn) i.toggleMic();
    if (i.cameraOn) void i.toggleCamera();
    setQuiet(true);
  }, [i, meeting, present]);

  // Once the person moves a switch themselves, nothing here moves it again.
  return { quiet, touched: () => { done.current = true; } };
}
