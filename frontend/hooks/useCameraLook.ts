'use client';

import { useCallback, useMemo } from 'react';
import { useMediaSettings } from '@/contexts/MediaSettingsContext';
import { lookForCamera, withCameraLook, type CameraLook } from '@/lib/video/cameraLook';

/**
 * The chosen camera's colour, look and touch up, remembered per camera on this device
 * (MediaSettings.cameraLooks, lib/video/cameraLook.ts). The studio, the green room and Settings all
 * read and write it here, so a change in one shows in the others.
 */
export function useCameraLook(): { look: CameraLook; setLook: (look: CameraLook) => void } {
  const { settings, updateSettings } = useMediaSettings();
  const { cameraLooks, selectedCamera } = settings;
  const look = useMemo(() => lookForCamera(cameraLooks, selectedCamera), [cameraLooks, selectedCamera]);
  const setLook = useCallback((next: CameraLook) => {
    updateSettings({ cameraLooks: withCameraLook(cameraLooks, selectedCamera, next) });
  }, [cameraLooks, selectedCamera, updateSettings]);
  return { look, setLook };
}
