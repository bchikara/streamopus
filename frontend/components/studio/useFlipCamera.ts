'use client';

import { useCallback, useEffect, useState } from 'react';
import { useResilientStudio } from '@/contexts/ResilientStudioContext';
import { flipTarget, facingOf, type CameraInfo } from '@/lib/mobile/camera';
import { logger } from '@/lib/logger';

/**
 * Front/back camera switch for phones (FaceTime, Meet and Zoom mobile all
 * have one Flip button rather than a device list). Null when there is no
 * camera facing the other way, so laptops never see it. The current camera
 * is read from the live track, which is the truth after any switch.
 */
export function useFlipCamera(stream: MediaStream | null): { label: string; flip: () => void } | null {
  const { switchDevice } = useResilientStudio();
  const [cameras, setCameras] = useState<CameraInfo[]>([]);
  useEffect(() => {
    const md = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
    if (!md?.enumerateDevices) return;
    const load = () => md.enumerateDevices()
      .then((all) => setCameras(all.filter((d) => d.kind === 'videoinput' && d.deviceId).map((d) => ({ deviceId: d.deviceId, label: d.label }))))
      .catch(() => setCameras([]));
    void load();
    md.addEventListener?.('devicechange', load);
    return () => md.removeEventListener?.('devicechange', load);
  }, [stream]);
  const currentId = stream?.getVideoTracks()[0]?.getSettings().deviceId ?? null;
  const target = flipTarget(cameras, currentId);
  const flip = useCallback(() => {
    if (!target) return;
    switchDevice('camera', target.deviceId).catch((e: unknown) => logger.error('Camera flip failed', e));
  }, [switchDevice, target]);
  if (!target) return null;
  return { label: facingOf(target.label) === 'back' ? 'Use back camera' : 'Use front camera', flip };
}
