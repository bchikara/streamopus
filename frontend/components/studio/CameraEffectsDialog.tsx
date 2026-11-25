'use client';

import dynamic from 'next/dynamic';
import { useResilientStudio } from '@/contexts/ResilientStudioContext';
import { useMediaSettings } from '@/contexts/MediaSettingsContext';
import type { VideoEffect } from '@/types/media';

const VisualEffectsModal = dynamic(() => import('@/components/studio/VisualEffectsModal'), { ssr: false });

/**
 * "Backgrounds and effects" from the camera button's menu, as Google Meet and
 * Zoom put it next to the camera. The change is applied to the live camera on
 * the same track (ResilientStudioContext follows MediaSettings.videoEffect), so
 * it works mid-call and mid-take; the preview is your own processed picture.
 * Rendered outside the menu so closing the menu does not close it.
 */
export function CameraEffectsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { localStream, isRecording } = useResilientStudio();
  const { settings, updateSettings } = useMediaSettings();
  if (!open) return null;
  const camera = localStream && localStream.getVideoTracks().length > 0 ? localStream : null;
  return (
    <VisualEffectsModal
      isOpen={open}
      onClose={onClose}
      onApplyEffect={(e: VideoEffect) => updateSettings({ videoEffect: e })}
      currentEffect={settings.videoEffect ?? { type: 'blur', value: '0' }}
      stream={camera}
      recordingLocked={isRecording}
    />
  );
}
