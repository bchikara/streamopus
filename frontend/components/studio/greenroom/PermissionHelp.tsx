'use client';

import { Camera, Lock } from 'lucide-react';

/**
 * Shown only when the browser has not allowed the camera and mic yet, or has
 * blocked them. Google Meet found that explaining before the browser asks,
 * instead of firing the prompt on page load, raised first-join "Allow" by 14%
 * (web.dev case study). Once allowed, it never shows again.
 */

const PRIMARY = 'rounded-full border-2 border-black bg-[#C7F000] px-6 py-3 text-[15px] font-semibold text-black shadow-[0_4px_0_0_#000] transition-[transform,box-shadow] active:translate-y-[3px] active:shadow-[0_1px_0_0_#000] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';

export function PermissionHelp({ blocked, onAllow }: { blocked: boolean; onAllow: () => void }) {
  if (blocked) {
    return (
      <div className="grid h-full min-h-[320px] place-items-center rounded-[28px] bg-[#F6F7F8] p-8 text-center">
        <div className="max-w-sm">
          <span className="mx-auto grid h-12 w-12 place-items-center rounded-full border-[1.5px] border-black bg-white"><Lock size={20} /></span>
          <h2 className="mt-4 font-tape-display text-[24px] font-medium leading-tight">Your browser blocked the camera and mic</h2>
          <p className="mt-2 text-[14px] text-[#4A4E55]">Click the camera or lock icon at the left of the address bar, set Camera and Microphone to Allow, then reload this page.</p>
          <button type="button" className={`mt-5 ${PRIMARY}`} onClick={() => window.location.reload()}>Reload</button>
        </div>
      </div>
    );
  }
  return (
    <div className="grid h-full min-h-[320px] place-items-center rounded-[28px] bg-[#F6F7F8] p-8 text-center">
      <div className="max-w-sm">
        <span className="mx-auto grid h-12 w-12 place-items-center rounded-full border-[1.5px] border-black bg-white"><Camera size={20} /></span>
        <h2 className="mt-4 font-tape-display text-[24px] font-medium leading-tight">Let others see and hear you</h2>
        <p className="mt-2 text-[14px] text-[#4A4E55]">Your browser will ask to use your camera and mic. Click Allow. You can turn either off before you go in.</p>
        <button type="button" className={`mt-5 ${PRIMARY}`} onClick={onAllow}>Allow camera and mic</button>
      </div>
    </div>
  );
}
