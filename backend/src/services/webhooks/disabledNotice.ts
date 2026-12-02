import { Workspace } from '../../models/Workspace';
import { notify } from '../notify';
import { endpointLogName } from '../../utils/activityRules';
import { logger } from '../../utils/logger';

/**
 * Tells the workspace's owners that Cue turned a webhook endpoint off
 * (Stripe emails the account when it disables a failing endpoint): an inbox
 * line and, unless they turned it off in Settings > Notifications, an email
 * (kind webhook_disabled, on by default). Once per turn-off: the dedupe key
 * carries the endpoint and when it started failing, and attempt.ts only calls
 * this from the one attempt that switched it off. Names the host only (the
 * path or query of a receiver's address may hold its own secret). Never throws.
 */
export async function noticeEndpointDisabled(ep: { _id: unknown; workspaceId: unknown; url: string; failingSince?: Date | null }): Promise<void> {
  try {
    const ws = await Workspace.findById(ep.workspaceId).select('name ownerId members').lean<{ name?: string; ownerId?: unknown; members?: Array<{ userId: unknown; role: string }> }>();
    if (!ws) return;
    const owners = new Set([String(ws.ownerId ?? ''), ...(ws.members ?? []).filter((m) => m.role === 'owner').map((m) => String(m.userId))].filter(Boolean));
    const since = ep.failingSince ? new Date(ep.failingSince).getTime() : 0;
    const host = endpointLogName(ep.url);
    for (const userId of owners) {
      await notify(userId, 'webhook_disabled', {
        title: `Cue turned off a webhook endpoint in ${ws.name ?? 'your workspace'}`,
        body: `${host} failed every delivery for 3 days. Fix it, then turn it back on in Settings > Developer; Resend any events it missed.`,
        link: '/dashboard/settings?s=developer',
        dedupeKey: `webhook_disabled:${String(ep._id)}:${since}`,
      });
    }
  } catch (error) {
    logger.warn('Webhook turn-off notice not sent', { endpointId: String(ep._id), error: (error as Error).message });
  }
}
