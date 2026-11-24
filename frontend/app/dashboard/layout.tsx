'use client';

import { useUserProfile } from '@/contexts/UserProfileContext';
import { GuestHome } from '@/components/tape/GuestHome';
import { UploadTray } from '@/components/tape/uploadTray/UploadTray';

/**
 * Hosts get their workspace. Someone who joined by link gets the guest page instead.
 * The upload tray lives here so files keep going (and stay in view) while moving between pages.
 */
export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const { user } = useUserProfile();
  if (user?.provider === 'guest') return <GuestHome name={user.name} />;
  return <>{children}{user && <UploadTray />}</>;
}
