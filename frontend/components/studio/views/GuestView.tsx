'use client';

import { GuestStudio } from '@/components/studio/guest/GuestStudio';

interface GuestViewProps {
  sessionId: string;
}

/**
 * A guest's studio. It used to be HostView with role="guest", which mounted
 * the host's panels and dialogs (Go live, Invite, scenes, the show) and hid
 * them one flag at a time; components/studio/guest builds only what a guest
 * can use.
 */
export default function GuestView({ sessionId }: GuestViewProps) {
  return <GuestStudio sessionId={sessionId} />;
}
