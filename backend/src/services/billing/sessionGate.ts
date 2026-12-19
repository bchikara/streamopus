import type { GatedAction, Refusal } from '../../utils/billing/entitlement';
import { showPayerId } from '../export/proCodecLimits';
import { refuseReadOnly } from './entitlements';

/**
 * The read-only gate for work in a session (recording, going live, inviting):
 * checked against the account that pays for the session's show (its workspace
 * owner, or the host), never against whoever pressed the button, so a guest
 * or producer is never asked for a plan and a guest's own trial never matters.
 */

export async function sessionPayer(session: { userId?: unknown; projectId?: unknown }): Promise<string> {
  return (session.projectId ? await showPayerId(session.projectId) : null) ?? String(session.userId ?? '');
}

export async function refuseForSession(session: { userId?: unknown; projectId?: unknown }, action: GatedAction): Promise<Refusal | null> {
  return refuseReadOnly(await sessionPayer(session), action);
}

/** The socket line a refused take or countdown shows: calm, with the code the studio turns into "Choose a plan". */
export const blockedPayload = (sessionId: string, r: Refusal) => ({ sessionId, waitingFor: [] as string[], message: r.message, code: r.code });
