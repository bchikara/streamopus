'use client';

import { useAuth } from '@/contexts/auth/AuthContext';
import { RequestAccess } from './RequestAccess';

/**
 * On a review link that was turned off or ran out: a signed-in person may ask
 * the team for access to the show (Figma's request on a dead share link).
 * Signed out, nothing more is offered (a reviewer without an account has no
 * account to let in).
 */
export function ClosedLinkAccess({ token }: { token: string }) {
  const { isAuthenticated } = useAuth();
  if (!isAuthenticated) return null;
  return <RequestAccess token={token} what="the show behind this link" />;
}
