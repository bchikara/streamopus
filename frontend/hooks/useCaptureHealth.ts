'use client';

import { useEffect, useState } from 'react';
import { recordingOrchestrator, type PerStreamProgress } from '@/lib/recording/RecordingOrchestrator';

/**
 * Is this device really recording? Real reviews' top complaint about studio
 * apps is a "recording" indicator that kept saying recording while nothing was
 * captured (Riverside, Streamlabs, ~18 Trustpilot reviews). This reads the
 * recorder's actual output: each chunk it captures (every 2 s) updates
 * lastCaptureAt, so a recorder that stops producing media shows as such
 * within seconds instead of being trusted.
 */

const STALE_MS = 8000;
const GRACE_MS = 6000;

export type CaptureHealth =
  | { state: 'idle' }
  | { state: 'starting' }
  /** The room paused the take: no media is expected. */
  | { state: 'paused' }
  | { state: 'capturing'; bytes: number }
  | { state: 'stalled'; since: number };

function judge(entries: PerStreamProgress[], startedAt: number | null, now: number): CaptureHealth {
  const recording = entries.filter((e) => e.status === 'recording');
  if (!recording.length) return { state: 'idle' };
  if (recording.every((e) => e.paused)) return { state: 'paused' };
  const last = Math.max(...recording.map((e) => e.lastCaptureAt ?? 0));
  const bytes = recording.reduce((n, e) => n + (e.capturedBytes ?? 0), 0);
  if (last && now - last < STALE_MS) return { state: 'capturing', bytes };
  // No chunk yet since the take started or resumed: give it the grace period.
  if ((!last || (startedAt && last < startedAt)) && startedAt && now - startedAt < GRACE_MS) return { state: 'starting' };
  return { state: 'stalled', since: last || startedAt || now };
}

export function useCaptureHealth(): CaptureHealth {
  const [health, setHealth] = useState<CaptureHealth>({ state: 'idle' });
  useEffect(() => {
    let startedAt: number | null = null;
    const check = () => {
      const entries = recordingOrchestrator.getActiveStreams();
      // A resumed take gets the same grace as a new one before its first chunk arrives.
      if (entries.some((e) => e.status === 'recording' && !e.paused)) startedAt = startedAt ?? Date.now();
      else startedAt = null;
      setHealth(judge(entries, startedAt, Date.now()));
    };
    check();
    const off = recordingOrchestrator.onProgress(check);
    const timer = setInterval(check, 2000);
    return () => { off(); clearInterval(timer); };
  }, []);
  return health;
}
