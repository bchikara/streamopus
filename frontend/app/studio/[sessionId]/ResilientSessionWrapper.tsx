'use client';

/**
 * Resilient Session Wrapper
 *
 * Wraps session pages with resilience features:
 * - Connection status banner
 * - Automatic reconnection (no modal - like Google Meet)
 */

import { ReconnectionBanner } from '@/components/studio/ReconnectionBanner';

interface ResilientSessionWrapperProps {
  sessionId: string;
  children: React.ReactNode;
}

export function ResilientSessionWrapper({ sessionId: _sessionId, children }: ResilientSessionWrapperProps) {
  // Automatic rejoin is handled by ResilientStudioContext
  // No modal needed - just like Google Meet, it automatically rejoins

  return (
    <>
      {/* Connection status banner - only shows when there are issues */}
      <ReconnectionBanner />

      {/* Session content */}
      {children}
    </>
  );
}
