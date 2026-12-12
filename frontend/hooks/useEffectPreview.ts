'use client';

import { useEffect, useRef, useState } from 'react';
import { LocalVideoTrack } from 'livekit-client';
import { CameraEffectController } from '@/lib/video/CameraEffectController';
import { toBackgroundEffect } from '@/lib/video/cameraEffects';
import { lookNeutral, NEUTRAL_LOOK, type CameraLook } from '@/lib/video/cameraLook';
import { logger } from '@/lib/logger';
import type { VideoEffect } from '@/types/media';

/**
 * A camera preview with the chosen effect applied (blur, a background image,
 * or green screen), as the green room and Settings show it (Google Meet's
 * pre-join preview: what you see is what the call gets). Same pipeline as the
 * studio (lib/video/CameraEffectController). Returns the processed picture, or
 * the plain stream while nothing is applied.
 *
 * Runs on a clone of the camera, so the green room's own stream is never
 * touched; the clone and its processor are stopped when the camera changes or
 * the preview goes away. While the tab is hidden nobody sees the preview, so the
 * clone is disabled and the effect has no frames to work on.
 */
export function useEffectPreview(stream: MediaStream | null, effect: VideoEffect | null | undefined, look: CameraLook = NEUTRAL_LOOK): MediaStream | null {
  const [processed, setProcessed] = useState<MediaStream | null>(null);
  const controllerRef = useRef<CameraEffectController | null>(null);
  const effectRef = useRef(effect);
  effectRef.current = effect;
  const lookRef = useRef(look);
  lookRef.current = look;
  const source = stream?.getVideoTracks()[0] ?? null;
  // No effect: no clone, no processor, the camera as it is (a processor on Safari's canvas path is heavy; it crashed WebKit with nothing to apply).
  const active = toBackgroundEffect(effect).type !== 'none' || !lookNeutral(look);

  useEffect(() => {
    if (!active || !source || source.readyState !== 'live') { setProcessed(null); return; }
    const clone = source.clone();
    const track = new LocalVideoTrack(clone, undefined, true);
    let alive = true;
    const controller = new CameraEffectController({
      keepTrackStable: false,
      onOutputChanged: () => {
        if (!alive) return;
        setProcessed(track.getProcessor() ? new MediaStream([track.mediaStreamTrack]) : null);
      },
    });
    controllerRef.current = controller;
    void controller.setEffect(toBackgroundEffect(effectRef.current));
    void controller.setLook(lookRef.current);
    void controller.attach(track);
    const onVisibility = () => { clone.enabled = !document.hidden; };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      alive = false;
      document.removeEventListener('visibilitychange', onVisibility);
      if (controllerRef.current === controller) controllerRef.current = null;
      setProcessed(null);
      // Release first (it waits for a build in progress), then stop the clone; stop also destroys any processor left on it.
      controller.release()
        .catch((err) => logger.warn('[EffectPreview] release failed', { err: String(err) }))
        .finally(() => track.stop());
    };
  }, [source, active]);

  useEffect(() => {
    void controllerRef.current?.setEffect(toBackgroundEffect(effect));
  }, [effect, source]);

  useEffect(() => {
    void controllerRef.current?.setLook(look);
  }, [look, source]);

  return processed ?? stream;
}
