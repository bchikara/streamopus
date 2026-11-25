'use client';

import { Mic, Video, X } from 'lucide-react';
import { useResilientStudio } from '@/contexts/ResilientStudioContext';
import { BTN_PRIMARY_SM, FOCUS } from '@/components/tape/ui';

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
    <div role="alert" className="fixed left-1/2 top-[7.5rem] z-50 flex w-[min(560px,calc(100vw-32px))] -translate-x-1/2 items-center gap-3 rounded-[16px] border-2 border-black bg-white px-4 py-3 text-[14px] text-black shadow-[0_4px_0_0_#000]">
      <Icon className="h-4 w-4 shrink-0 text-[#C42A14]" aria-hidden="true" />
      <p className="flex-1">{deviceNotice.reason === 'lost' ? copy.lost : copy.blocked}</p>
      <button
        type="button"
        onClick={() => retryDevice(deviceNotice.device)}
        className={`${BTN_PRIMARY_SM} shrink-0 !px-3.5 !py-1 !text-[13px]`}
      >
        {deviceNotice.reason === 'lost' ? copy.action : 'Try again'}
      </button>
      <button type="button" onClick={dismissDeviceNotice} aria-label="Dismiss" className={`shrink-0 rounded-full p-1 text-[#4A4E55] hover:bg-[#F6F7F8] hover:text-black ${FOCUS}`}>
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
