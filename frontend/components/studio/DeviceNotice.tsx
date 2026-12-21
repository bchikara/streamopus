'use client';

import { Mic, Video, X } from 'lucide-react';
import { useStudioActions, useStudioState } from '@/contexts/studioStores';
import { BTN_PRIMARY_SM, FOCUS, TAP } from '@/components/tape/ui';
import { wasHiddenWithin } from '@/hooks/useCameraResume';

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
    busy: 'Your camera didn’t start. Another app or tab may be using it: close it, then try again. You’re still in the call.',
    action: 'Turn camera back on',
  },
  microphone: {
    lost: 'Your mic stopped. Nobody can hear you.',
    blocked: 'Cue can’t use your microphone. Allow it in your browser’s site settings (the icon left of the address), then try again.',
    busy: 'Your mic didn’t start. Another app or tab may be using it: close it, then try again. You’re still in the call.',
    action: 'Turn mic back on',
  },
} as const;

/** `stacked`: inside StageNotices (top of the stage, beside an open panel, never over it); else fixed at the top of the window. */
export function DeviceNotice({ stacked = false }: { stacked?: boolean }) {
  const { retryDevice, dismissDeviceNotice } = useStudioActions();
  const { deviceNotice } = useStudioState();
  if (!deviceNotice) return null;
  const copy = COPY[deviceNotice.device];
  const Icon = deviceNotice.device === 'camera' ? Video : Mic;
  // iOS stops the camera while the tab is in the background (another app, the lock screen): say so, and the fix is one tap.
  const background = deviceNotice.reason === 'lost' && wasHiddenWithin(30_000);
  return (
    <div role="alert" className={`flex items-center gap-3 rounded-[16px] border-2 border-black bg-white px-4 py-3 text-[14px] text-black shadow-[0_4px_0_0_#000] ${stacked ? 'w-full max-w-[560px]' : 'fixed left-1/2 top-[7.5rem] z-50 w-[min(560px,calc(100vw-32px))] -translate-x-1/2'}`}>
      <Icon className="h-4 w-4 shrink-0 text-[#C42A14]" aria-hidden="true" />
      <p className="flex-1">{background ? `Your ${deviceNotice.device === 'camera' ? 'camera' : 'mic'} stopped while Cue was in the background.` : deviceNotice.reason === 'lost' ? copy.lost : deviceNotice.reason === 'busy' ? copy.busy : copy.blocked}</p>
      <button
        type="button"
        onClick={() => retryDevice(deviceNotice.device)}
        className={`${BTN_PRIMARY_SM} shrink-0 !px-3.5 !py-1 !text-[13px] ${TAP}`}
      >
        {background ? `Tap to resume ${deviceNotice.device === 'camera' ? 'camera' : 'mic'}` : deviceNotice.reason === 'lost' ? copy.action : 'Try again'}
      </button>
      <button type="button" onClick={dismissDeviceNotice} aria-label="Dismiss" className={`grid shrink-0 place-items-center rounded-full p-1 text-[#4A4E55] ${TAP} hover:bg-[#F6F7F8] hover:text-black ${FOCUS}`}>
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
