'use client';

import { useEffect, useState } from 'react';
import { Camera, Loader2, Lock } from 'lucide-react';

/**
 * Shown only when the browser has not allowed the camera and mic yet, or has
 * blocked them. Google Meet found that explaining before the browser asks,
 * instead of firing the prompt on page load, raised first-join "Allow" by 14%
 * (web.dev case study). Once allowed, it never shows again.
 *
 * While the browser's own question is open the button says so, and if no
 * answer comes within a few seconds (the question is easy to miss on a phone,
 * or Safari is set to ask and never shows it) it says where to look, in the
 * words of the browser the guest is on.
 */

const PRIMARY = 'rounded-full border-2 border-black bg-[#C7F000] px-6 py-3 text-[15px] font-semibold text-black shadow-[0_4px_0_0_#000] transition-[transform,box-shadow] active:translate-y-[3px] active:shadow-[0_1px_0_0_#000] disabled:opacity-70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';
const SLOW_MS = 6000;

type Where = 'ios' | 'android' | 'desktop';
function where(): Where {
  if (typeof navigator === 'undefined') return 'desktop';
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'ios';
  return /Android/.test(ua) ? 'android' : 'desktop';
}

const HOW: Record<Where, string> = {
  ios: 'Tap aA at the left of the address bar, then Website Settings, and set Camera and Microphone to Allow. Then reload this page.',
  android: 'Tap the icon at the left of the address bar, then Permissions, and allow Camera and Microphone. Then reload this page.',
  desktop: 'Click the camera or lock icon at the left of the address bar, set Camera and Microphone to Allow, then reload this page.',
};

/** The browsers the green room's help sheet (ConnectHelp) explains, in the order it lists them. */
export type BrowserName = 'chrome' | 'safari' | 'firefox' | 'edge' | 'iphone' | 'android';

export const BROWSER_LABEL: Record<BrowserName, string> = {
  chrome: 'Chrome', safari: 'Safari', firefox: 'Firefox', edge: 'Edge', iphone: 'iPhone', android: 'Android',
};

const MAC_SYSTEM = 'On a Mac, also check System Settings, Privacy & Security, Camera and Microphone, and turn your browser on.';

/** Where to allow the camera and mic, in each browser's own words. Phones reuse the permission card's steps. */
export const BROWSER_STEPS: Record<BrowserName, string[]> = {
  chrome: ['Click the icon at the left of the address bar.', 'Turn on Camera and Microphone, then reload this page.', MAC_SYSTEM],
  safari: ['In the Safari menu, choose Settings for this website.', 'Set Camera and Microphone to Allow, then reload this page.', MAC_SYSTEM],
  firefox: ['Click the camera or mic icon at the left of the address bar.', 'Clear the Blocked setting, reload this page, then click Allow.', MAC_SYSTEM],
  edge: ['Click the lock icon at the left of the address bar, then Permissions for this site.', 'Set Camera and Microphone to Allow, then reload this page.'],
  iphone: [HOW.ios, 'Still blocked? Open Settings, Safari, and set Camera and Microphone to Ask or Allow.'],
  android: [HOW.android, 'Still blocked? Open Chrome, Settings, Site settings, and allow Camera and Microphone.'],
};

export function detectBrowser(): BrowserName {
  if (typeof navigator === 'undefined') return 'chrome';
  const ua = navigator.userAgent;
  const device = where();
  if (device === 'ios') return 'iphone';
  if (device === 'android') return 'android';
  if (/Edg\//.test(ua)) return 'edge';
  if (/Firefox\//.test(ua)) return 'firefox';
  if (/Safari\//.test(ua) && !/Chrome\/|Chromium\//.test(ua)) return 'safari';
  return 'chrome';
}

export function PermissionHelp({ blocked, asking = false, onAllow }: { blocked: boolean; asking?: boolean; onAllow: () => void }) {
  const [device, setDevice] = useState<Where>('desktop');
  const [slow, setSlow] = useState(false);
  useEffect(() => { setDevice(where()); }, []);
  useEffect(() => {
    if (!asking) { setSlow(false); return; }
    const t = window.setTimeout(() => setSlow(true), SLOW_MS);
    return () => window.clearTimeout(t);
  }, [asking]);

  if (blocked) {
    return (
      <div className="grid h-full min-h-[320px] place-items-center rounded-[28px] bg-[#F6F7F8] p-8 text-center">
        <div className="max-w-sm">
          <span className="mx-auto grid h-12 w-12 place-items-center rounded-full border-[1.5px] border-black bg-white"><Lock size={20} /></span>
          <h2 className="mt-4 font-tape-display text-[24px] font-medium leading-tight">Your browser blocked the camera and mic</h2>
          <p className="mt-2 text-[14px] text-[#4A4E55]">{HOW[device]}</p>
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
        <p className="mt-2 text-[14px] text-[#4A4E55]">Your browser will ask to use your camera and mic. {device === 'desktop' ? 'Click' : 'Tap'} Allow. You can turn either off before you go in.</p>
        <button type="button" className={`mt-5 inline-flex items-center gap-2 ${PRIMARY}`} onClick={onAllow} disabled={asking} aria-live="polite">
          {asking ? <><Loader2 size={16} className="animate-spin" /> Waiting for your browser…</> : 'Allow camera and mic'}
        </button>
        {slow && (
          <p role="status" className="mt-4 rounded-[14px] bg-white p-3 text-left text-[14px] text-black">
            <span className="font-semibold">No question showing?</span> {HOW[device]}
          </p>
        )}
      </div>
    </div>
  );
}
