import { loadWorkspace } from '../workspaceAccess';
import { notify } from '../notify';
import { ENGAGE_PLATFORM_NAME, type EngagePlatform } from './types';

/**
 * Escalation: an abusive comment (found by the rules, or flagged by a person)
 * goes to the workspace's owner and admins as an inbox notification
 * (kind engage_flagged, inbox only unless they turned its email on). The
 * notification names the platform and links to Publish > Comments; it does
 * not quote the comment or name the commenter.
 */

export async function notifyFlagged(c: { _id: unknown; workspaceId: unknown; platform: string }, byUserId?: string): Promise<number> {
  const ws = await loadWorkspace(c.workspaceId);
  if (!ws) return 0;
  const people = new Set<string>([String(ws.ownerId)]);
  for (const m of ws.members ?? []) if (m.role === 'admin' || m.role === 'owner') people.add(String(m.userId));
  if (byUserId) people.delete(byUserId);
  const where = ENGAGE_PLATFORM_NAME[c.platform as EngagePlatform] ?? 'a platform';
  for (const userId of people) {
    await notify(userId, 'engage_flagged', {
      title: `A comment on ${where} needs a look`,
      body: byUserId ? 'A teammate flagged it as abusive.' : 'Cue flagged it as abusive and kept it out of the reply queue.',
      link: `/dashboard/publish?tab=comments&c=${String(c._id)}`,
      dedupeKey: `engage_flagged:${String(c._id)}`,
    });
  }
  return people.size;
}
