'use client';

import { useState } from 'react';
import { assetUrl } from '@/lib/stage/assets';
import { safeTilePhoto } from '@/lib/studio/participantMeta';
import { useUserProfile } from '@/contexts/UserProfileContext';

/**
 * A person's photo on their tile while the camera is off, round and centred
 * on the dark tile (Zoom's and Meet's camera-off tile show the profile picture,
 * initials only when there is none). Used by the studio tiles and the stage
 * renderer (studio preview and the stream). The address is Cue's served
 * photo path, loaded through the API like stage assets (also inside egress);
 * if it fails to load, the initials fallback shows instead.
 */
export function TilePhoto({ src, fallback, className = 'h-full w-full object-cover' }: { src?: string | null; fallback: React.ReactNode; className?: string }) {
  const safe = safeTilePhoto(src);
  const url = safe ? assetUrl(safe) : null;
  const [failed, setFailed] = useState<string | null>(null);
  if (!url || failed === url) return <>{fallback}</>;
  // eslint-disable-next-line @next/next/no-img-element -- the exact served photo, also inside the egress page
  return <img src={url} alt="" draggable={false} referrerPolicy="no-referrer" className={className} onError={() => setFailed(url)} />;
}

/** Your own tile photo: your account photo (Settings, or a guest's green room photo). */
export function useMyTilePhoto(): string | null {
  const { user } = useUserProfile();
  return safeTilePhoto(user?.picture);
}
