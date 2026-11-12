'use client';

import { Mic, Video, X } from 'lucide-react';
import { useResilientStudio } from '@/contexts/ResilientStudioContext';

/**
 * Your camera or mic stopped mid-call, or could not start (hooks/useLocalDevices.ts).
 * Pattern from Google Meet's "camera not available" notice: it names what
 * happened, offers the one-click fix, and sits at the top so it never covers
 * the toolbar (the old toast covered the camera button it pointed at).
 */

const COPY = {
  camera: {
    lost: 'Your camera stopped.',
    blocked: 'Cue can’t use your camera. Allow it in your browser’s site settings (the icon left of the address), then try again.',
    action: 'Turn camera back on',
  },
  microphone: {
    lost: 'Your mic stopped. Nobody can hear you.',
    blocked: 'Cue can’t use your microphone. Allow it in your browser’s site settings (the icon left of the address), then try again.',
    action: 'Turn mic back on',
  },
} as const;

export function DeviceNotice() {
  const { deviceNotice, retryDevice, dismissDeviceNotice } = useResilientStudio();
  if (!deviceNotice) return null;
  const copy = COPY[deviceNotice.device];
  const Icon = deviceNotice.device === 'camera' ? Video : Mic;
  return (
    <div role="alert" className="fixed left-1/2 top-[7.5rem] z-50 flex w-[min(560px,calc(100vw-32px))] -translate-x-1/2 items-center gap-3 rounded-cue-lg border border-cue-danger/40 bg-cue-surface/95 px-4 py-3 text-sm text-cue-text shadow-cue-panel backdrop-blur">
      <Icon className="h-4 w-4 shrink-0 text-cue-danger" aria-hidden="true" />
      <p className="flex-1">{deviceNotice.reason === 'lost' ? copy.lost : copy.blocked}</p>
      <button
        type="button"
        onClick={() => retryDevice(deviceNotice.device)}
        className="shrink-0 rounded-full bg-cue-lime px-3.5 py-1.5 text-xs font-semibold text-black hover:bg-cue-lime/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cue-text/40"
      >
        {deviceNotice.reason === 'lost' ? copy.action : 'Try again'}
      </button>
      <button type="button" onClick={dismissDeviceNotice} aria-label="Dismiss" className="shrink-0 rounded-full p-1 text-cue-muted hover:bg-cue-hover hover:text-cue-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cue-text/40">
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
