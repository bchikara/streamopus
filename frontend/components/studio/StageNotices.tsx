'use client';

import { DeviceNotice } from './DeviceNotice';
import { SoundPausedNotice } from './SoundPausedNotice';

/**
 * The studio's device and sound notices, stacked at the top centre of the
 * stage column. Google Meet's pattern: notices sit over the call itself, and
 * the docked chat or people panel beside it is never covered. Mounted inside
 * a `relative` stage container (HostView's stage column, GuestStudio's
 * Stage), so the open panel's width is never guessed. On phones the panel is
 * a bottom sheet over the stage; the notices sit under it (z-30 < the
 * sheet's z-40) and come back when it closes.
 */
export function StageNotices() {
  return (
    <div className="pointer-events-none absolute inset-x-0 top-3 z-40 flex flex-col items-center gap-2 px-3 max-sm:z-30 [&>*]:pointer-events-auto">
      <DeviceNotice stacked />
      <SoundPausedNotice />
    </div>
  );
}
