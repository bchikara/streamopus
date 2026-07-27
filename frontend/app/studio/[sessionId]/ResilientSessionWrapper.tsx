'use client';

/**
 * Resilient Session Wrapper
 *
 * Automatic rejoin is handled by ResilientStudioContext. Connection-state UI is
 * owned solely by ReconnectingOverlay (mounted in the studio views) — this
 * wrapper used to add a second, competing banner that rendered at the same time
 * from a different state source. Kept as the session-scoped boundary for future
 * resilience concerns.
 */

interface ResilientSessionWrapperProps {
  sessionId: string;
  children: React.ReactNode;
}

export function ResilientSessionWrapper({ sessionId: _sessionId, children }: ResilientSessionWrapperProps) {
  return <>{children}</>;
}
