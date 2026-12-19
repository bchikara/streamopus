'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { logger } from '@/lib/logger';

/**
 * The phone's camera (and mic, kept only in the recording for Sync by sound):
 * front or back, flip, torch where the browser offers it. Camo's and Ecamm's
 * phone apps keep the camera running through a screen lock or an app switch;
 * a browser cannot, so this reopens the camera the moment the page is
 * visible again (or the track ends), and everything downstream (the room,
 * the recorder) takes the new stream.
 */

export type Facing = 'user' | 'environment';
interface TorchSet { torch: boolean }

const VIDEO = (facing: Facing): MediaTrackConstraints => ({ facingMode: { ideal: facing }, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } });
const AUDIO: MediaTrackConstraints = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };

async function openCamera(facing: Facing): Promise<MediaStream> {
  try {
    return await navigator.mediaDevices.getUserMedia({ video: VIDEO(facing), audio: AUDIO });
  } catch (e) {
    // No mic (or refused): the picture is what matters.
    logger.info('Phone camera opened without sound', e);
    return navigator.mediaDevices.getUserMedia({ video: VIDEO(facing), audio: false });
  }
}

const torchOf = (track: MediaStreamTrack | undefined): boolean => {
  const caps = track?.getCapabilities?.() as (MediaTrackCapabilities & { torch?: boolean }) | undefined;
  return Boolean(caps?.torch);
};

export function usePhoneCapture(enabled: boolean) {
  const [facing, setFacing] = useState<Facing>('user');
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [error, setError] = useState('');
  const [torch, setTorch] = useState({ supported: false, on: false });
  const current = useRef<MediaStream | null>(null);
  const busy = useRef(false);

  const open = useCallback(async (want: Facing) => {
    if (busy.current) return;
    busy.current = true;
    try {
      current.current?.getTracks().forEach((t) => t.stop());
      const s = await openCamera(want);
      current.current = s;
      setStream(s);
      setError('');
      setTorch({ supported: torchOf(s.getVideoTracks()[0]), on: false });
    } catch (e) {
      logger.warn('Phone camera could not open', e);
      setError('Cue could not open this phone’s camera. Allow the camera for this site in the browser settings, then try again.');
    } finally { busy.current = false; }
  }, []);

  useEffect(() => { if (enabled) void open(facing); }, [enabled, facing, open]);

  // Screen off, app switch or a call: the browser may end the camera. Reopen it as soon as the page is back.
  useEffect(() => {
    if (!enabled) return;
    const revive = () => {
      if (document.visibilityState !== 'visible') return;
      const video = current.current?.getVideoTracks()[0];
      if (!video || video.readyState === 'ended' || video.muted) void open(facing);
    };
    const video = stream?.getVideoTracks()[0];
    video?.addEventListener('ended', revive);
    document.addEventListener('visibilitychange', revive);
    window.addEventListener('pageshow', revive);
    return () => {
      video?.removeEventListener('ended', revive);
      document.removeEventListener('visibilitychange', revive);
      window.removeEventListener('pageshow', revive);
    };
  }, [enabled, stream, facing, open]);

  useEffect(() => () => { current.current?.getTracks().forEach((t) => t.stop()); }, []);

  const setTorchOn = useCallback(async (on: boolean) => {
    const video = current.current?.getVideoTracks()[0];
    if (!video) return;
    try {
      await video.applyConstraints({ advanced: [{ torch: on } as TorchSet as MediaTrackConstraintSet] });
      setTorch({ supported: true, on });
    } catch (e) { logger.info('Torch not available', e); setTorch({ supported: false, on: false }); }
  }, []);

  return { facing, setFacing, flip: () => setFacing((f) => (f === 'user' ? 'environment' : 'user')), stream, error, retry: () => void open(facing), torch, setTorchOn };
}
