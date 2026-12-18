'use client';

import { useUserProfile } from '@/contexts/UserProfileContext';
import { GuestHome } from '@/components/tape/GuestHome';
import { UploadTray } from '@/components/tape/uploadTray/UploadTray';
import { trackAppOpened } from '@/lib/analytics/track';
import { useEffect } from 'react';

/**
 * Hosts get their workspace. Someone who joined by link gets the guest page instead.
 * The upload tray lives here so files keep going (and stay in view) while moving between pages. Take uploads
 * a closed tab left finish from every route (components/RootProvider.tsx TakeFinishing).
 */
export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const { user } = useUserProfile();
  const host = Boolean(user) && user?.provider !== 'guest';
  // The retention signal: a signed-in creator opened the app (the server counts one a day).
  useEffect(() => { if (host) trackAppOpened(); }, [host]);
  if (user?.provider === 'guest') return <GuestHome name={user.name} />;
  return <>{children}{user && <UploadTray />}</>;
}
