'use client';

import { useState } from 'react';
import { Video } from 'lucide-react';
import { useCameraResume, useHiddenClock } from '@/hooks/useCameraResume';
import { useScreenWakeLock } from '@/hooks/useScreenWakeLock';
import { useResilientStudio } from '@/contexts/ResilientStudioContext';
import { useMediaSettings } from '@/contexts/MediaSettingsContext';
import { FOCUS } from '@/components/tape/ui';
import { logger } from '@/lib/logger';

/**
 * "Tap to resume camera": iOS stops the camera when the tab goes to the
 * background and does not always restart it. Meet's mobile web and FaceTime
 * show one calm prompt over the call rather than an error; a fresh camera
 * request from a tap is the reliable way back. Not red: nothing failed that
 * the person did wrong, and the recording carries on with sound.
 */
export function ResumeCameraPrompt({ stalled, onResume, className = '' }: { stalled: boolean; onResume: () => Promise<void> | void; className?: string }) {
  const [busy, setBusy] = useState(false);
  if (!stalled) return null;
  const resume = async () => {
    setBusy(true);
    try { await onResume(); } catch (e) { logger.warn('Camera resume failed', e); } finally { setBusy(false); }
  };
  return (
    <div role="status" aria-live="polite" className={`pointer-events-none flex justify-center px-4 ${className}`}>
      <button type="button" onClick={() => void resume()} disabled={busy}
        className={`pointer-events-auto inline-flex min-h-11 items-center gap-2 rounded-full border-2 border-black bg-white px-5 text-[15px] font-semibold text-black shadow-[0_4px_0_0_#000] disabled:opacity-60 ${FOCUS}`}>
        <Video size={17} aria-hidden="true" /> {busy ? 'Starting your camera…' : 'Tap to resume camera'}
      </button>
    </div>
  );
}

/**
 * Mounted once in the studio (guest and host views): holds a screen wake lock
 * while in the room and offers the camera resume after the tab comes back.
 */
export function StudioPhoneCare({ stream, cameraOn }: { stream: MediaStream | null; cameraOn: boolean }) {
  useScreenWakeLock(true);
  useHiddenClock();
  const { stalled, clear } = useCameraResume(stream, cameraOn);
  const { switchDevice, retryDevice } = useResilientStudio();
  const { settings } = useMediaSettings();
  const resume = async () => {
    const id = stream?.getVideoTracks()[0]?.getSettings().deviceId || settings.selectedCamera;
    try {
      if (!id) throw new Error('no camera id');
      await switchDevice('camera', id);
    } catch {
      // Restarting by id failed (the old track is gone for good): open the camera afresh.
      retryDevice('camera');
    }
    clear();
  };
  return <ResumeCameraPrompt stalled={stalled} onResume={resume} className="fixed inset-x-0 bottom-[calc(max(env(safe-area-inset-bottom),12px)+88px)] z-40" />;
}
