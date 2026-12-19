import { useEffect, useRef, useState } from 'react';
import { API_BASE_URL } from '@/lib/api-config';
import { logger } from '@/lib/logger';

/**
 * Tells the host what this person's green room actually saw, so the host's
 * home can say "camera and mic checked" before the session starts.
 *
 * Camera passes when a live video track is on. Mic passes once real sound has
 * reached it (not just permission), which is the failure guests actually hit.
 * Results settle for a moment before sending and are only resent when they
 * change. Hosts do not report: they are not waiting on themselves.
 */

const HEARD_LEVEL = 0.08;
const SETTLE_MS = 2500;

interface Input {
  sessionId: string;
  role: 'host' | 'producer' | 'guest' | null;
  stream: MediaStream | null;
  cameraEnabled: boolean;
  microphoneEnabled: boolean;
  micLevel: number;
  /** null = the browser could not tell and they have not said. */
  headphones?: boolean | null;
  /** Measured once in the green room. */
  uplinkMbps?: number;
}

export function useDeviceCheckReport({ sessionId, role, stream, cameraEnabled, microphoneEnabled, micLevel, headphones = null, uplinkMbps }: Input): void {
  const [heard, setHeard] = useState(false);
  const sent = useRef<string | null>(null);

  useEffect(() => {
    if (!heard && microphoneEnabled && micLevel > HEARD_LEVEL) setHeard(true);
  }, [heard, microphoneEnabled, micLevel]);

  const video = stream?.getVideoTracks()[0];
  const camera = Boolean(cameraEnabled && video && video.readyState === 'live');
  const mic = Boolean(microphoneEnabled && heard);

  useEffect(() => {
    if (!role || role === 'host' || !stream) return;
    const uplink = typeof uplinkMbps === 'number' ? Math.round(uplinkMbps) : undefined;
    const key = `${camera}:${mic}:${headphones}:${uplink}`;
    if (sent.current === key) return;
    const timer = setTimeout(() => {
      const token = localStorage.getItem('token');
      fetch(`${API_BASE_URL}/api/sessions/${sessionId}/check`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ camera, mic, headphones, ...(uplink !== undefined ? { uplinkMbps } : {}) }),
      })
        .then(() => { sent.current = key; })
        .catch((e) => logger.error('Device check report failed', e));
    }, SETTLE_MS);
    return () => clearTimeout(timer);
  }, [sessionId, role, stream, camera, mic, headphones, uplinkMbps]);
}
