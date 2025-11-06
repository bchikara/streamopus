'use client';

import HostView from './HostView';

interface GuestViewProps {
  sessionId: string;
}

/**
 * GuestView now uses the same HostView component with role="guest"
 * This provides the same UI but hides host-only features like:
 * - Record button
 * - Invite button
 * - Social media icons
 * - Brand/Text/Media sidebars
 * - Join request approvals
 */
export default function GuestView({ sessionId }: GuestViewProps) {
  return <HostView sessionId={sessionId} role="guest" />;
}
