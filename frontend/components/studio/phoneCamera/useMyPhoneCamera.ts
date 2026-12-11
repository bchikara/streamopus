'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { logger } from '@/lib/logger';
import { makeCameraLink, readMyCamera, sessionPhones, turnOffCamera, type CameraLink, type MyCamera, type SessionPhone } from '@/lib/phoneCamera/studioApi';

/**
 * The studio dialog's state for "Add phone camera": your own link and phone
 * (made when the dialog opens with none running, polled while it is open),
 * and, for the crew, every connected phone with its on-stage switch.
 */

const POLL_MS = 2000;

export function useMyPhoneCamera(sessionId: string, open: boolean, crew: boolean) {
  const [link, setLink] = useState<CameraLink | null>(null);
  const [mine, setMine] = useState<MyCamera | null>(null);
  const [phones, setPhones] = useState<SessionPhone[]>([]);
  const [error, setError] = useState('');
  const [making, setMaking] = useState(false);
  const madeFor = useRef<string | null>(null);

  const make = useCallback(async () => {
    setMaking(true);
    setError('');
    try {
      const r = await makeCameraLink(sessionId);
      if (typeof r === 'string') { setError(r); return; }
      setLink(r);
      setMine({ id: r.id, state: 'waiting', expiresAt: r.expiresAt, onStage: false, seenAt: null });
    } catch (e) {
      logger.warn('Phone camera link failed', e);
      setError('Could not make a code. Check your connection and try again.');
    } finally { setMaking(false); }
  }, [sessionId]);

  // Opening the dialog with no phone connected makes a fresh code at once (one step: scan).
  useEffect(() => {
    if (!open || madeFor.current === sessionId) return;
    madeFor.current = sessionId;
    void readMyCamera(sessionId).then((cur) => { if (cur?.state === 'connected') setMine(cur); else void make(); }).catch(() => void make());
  }, [open, sessionId, make]);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    const tick = async () => {
      try {
        const [cur, list] = await Promise.all([readMyCamera(sessionId), crew ? sessionPhones(sessionId) : Promise.resolve([])]);
        if (!alive) return;
        if (cur) setMine(cur);
        setPhones(list);
      } catch (e) { logger.debug('Phone camera poll failed', { error: String(e) }); }
    };
    const id = window.setInterval(() => void tick(), POLL_MS);
    void tick();
    return () => { alive = false; window.clearInterval(id); };
  }, [open, sessionId, crew]);

  const turnOff = useCallback(async () => {
    if (!mine) return;
    await turnOffCamera(mine.id).catch((e: unknown) => logger.warn('Phone camera turn off failed', e));
    setMine({ ...mine, state: 'revoked', onStage: false });
    setLink(null);
  }, [mine]);

  // A new code when the dialog opens next time after this one was spent or closed.
  const reset = useCallback(() => { if (mine?.state !== 'connected' && mine?.state !== 'waiting') madeFor.current = null; }, [mine]);

  return { link, mine, phones, error, making, make, turnOff, reset };
}
