'use client';

import { useRef, useState } from 'react';
import { Camera, Loader2 } from 'lucide-react';
import { BTN_SECONDARY } from '@/components/tape/ui';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { TilePhoto } from '@/components/studio/TilePhoto';
import { PHOTO_ACCEPT, removeAvatar, uploadAvatar } from '@/lib/profile/avatarUpload';

/**
 * A name-only guest's optional photo, picked in the green room. Meet and Zoom
 * show the profile picture on a camera-off tile; a guest with no account has
 * none, so they may add one here (initials otherwise). It is kept for this
 * session only: cleared a day after it was added, or with the guest account
 * (docs/legal/DATA_RETENTION.md). Signed-in people use their Settings photo.
 */
export function GuestPhoto({ name }: { name: string }) {
  const { user, refetchUser } = useUserProfile();
  const input = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<'idle' | 'working' | 'error'>('idle');
  if (user?.provider !== 'guest') return null;
  const run = async (job: () => Promise<void>) => {
    setState('working');
    try { await job(); await refetchUser(); setState('idle'); } catch { setState('error'); }
  };
  const initial = (name.trim() || user.name || '?').charAt(0).toUpperCase();
  return (
    <div className="mt-3 flex flex-wrap items-center gap-3" data-testid="green-room-photo">
      <span className="grid h-12 w-12 shrink-0 place-items-center overflow-hidden rounded-full border-2 border-black bg-[#C7F000] text-[18px] font-bold text-black">
        <TilePhoto src={user.picture} fallback={initial} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex flex-wrap gap-2">
          <input ref={input} type="file" accept={PHOTO_ACCEPT} className="sr-only" aria-label="Choose a photo for your tile" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void run(() => uploadAvatar(f)); }} />
          <button type="button" onClick={() => input.current?.click()} disabled={state === 'working'} className={BTN_SECONDARY}>
            {state === 'working' ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : <Camera size={15} aria-hidden="true" />} {user.picture ? 'Change photo' : 'Add a photo'}
          </button>
          {user.picture && <button type="button" onClick={() => void run(removeAvatar)} disabled={state === 'working'} className={BTN_SECONDARY}>Remove</button>}
        </div>
        <p className="text-[13px] text-[#4A4E55]">Optional. Shown on your tile while your camera is off, for this session only.</p>
        {state === 'error' && <p role="alert" className="text-[13px] text-[#C42A14]">Could not save the photo. Use a PNG, JPG, WebP or GIF up to 5 MB.</p>}
      </div>
    </div>
  );
}
