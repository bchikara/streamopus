'use client';

import { ScanFace } from 'lucide-react';
import { useCameraLook } from '@/hooks/useCameraLook';
import { browserEffectSupport } from '@/lib/video/cameraEffects';
import { FOCUS } from '@/components/tape/ui';

/**
 * Auto-framing on or off for your own camera (vfx-auto-framing). Patterns: Apple's Center Stage (one switch
 * next to the camera, nothing else to set, the picture just keeps you framed) and Google Meet's "Framing"
 * in the camera settings. Each person decides for their own camera; it is remembered for that camera on
 * this device and applies before the picture is published, so the stream and the recording match.
 * Hidden where the browser cannot grade the camera (no WebGL2).
 */

const HINT = 'Keeps you centred as you move. Everyone sees it.';

function Switch({ on }: { on: boolean }) {
  return (
    <span className={`relative h-5 w-8 shrink-0 rounded-full border-[1.5px] border-black ${on ? 'bg-[#C7F000]' : 'bg-white'}`}>
      <span className={`absolute top-[2px] h-3 w-3 rounded-full bg-black transition-[left] ${on ? 'left-[14px]' : 'left-[2px]'}`} />
    </span>
  );
}

/** The camera menu's row (a menuitemcheckbox, like "Mirror my view" above it). */
export function AutoFrameMenuItem({ className }: { className: string }) {
  const { look, setLook } = useCameraLook();
  if (!browserEffectSupport().grade) return null;
  return (
    <button type="button" role="menuitemcheckbox" aria-checked={look.frame} onClick={() => setLook({ ...look, frame: !look.frame })} className={className}>
      <ScanFace size={16} aria-hidden="true" />
      <span className="flex-1">Auto-framing <span className="block text-[12px] text-[#4A4E55]">{HINT}</span></span>
      <Switch on={look.frame} />
    </button>
  );
}

/** The Visual effects dialog's row. */
export function AutoFrameRow() {
  const { look, setLook } = useCameraLook();
  return (
    <button
      type="button" role="switch" aria-checked={look.frame} onClick={() => setLook({ ...look, frame: !look.frame })}
      className={`flex w-full items-center gap-3 rounded-[18px] border-[1.5px] border-black bg-white px-4 py-3 text-left hover:bg-[#F6F7F8] ${FOCUS}`}
    >
      <span className="grid h-9 w-9 place-items-center rounded-full border-[1.5px] border-black bg-[#C7F000]"><ScanFace className="h-4 w-4" aria-hidden="true" /></span>
      <span className="flex-1">
        <span className="block text-[15px] font-semibold">Auto-framing</span>
        <span className="block text-[13px] text-[#4A4E55]">{HINT}</span>
      </span>
      <Switch on={look.frame} />
    </button>
  );
}
