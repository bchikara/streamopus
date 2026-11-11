'use client';

import { useUserProfile } from '@/contexts/UserProfileContext';
import { GuestHome } from '@/components/tape/GuestHome';

/** Hosts get their workspace. Someone who joined by link gets the guest page instead. */
export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const { user } = useUserProfile();
  if (user?.provider === 'guest') return <GuestHome name={user.name} />;
  return <>{children}</>;
}
