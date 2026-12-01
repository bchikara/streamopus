import { PublisherSettings } from '../../models/PublisherSettings';
import { SocialAccount } from '../../models/SocialAccount';
import type { ISocialPost } from '../../models/SocialPost';
import { accountSettings, mayEdit, type SettingsLean } from './settings';

/**
 * Checked again when a Publisher post is about to be sent (runPost), not
 * only when it was approved: Pause all holds it; the person it goes out for
 * must still be an editor of the workspace and the account still connected
 * to it; an autopilot post also needs autopilot still on for that account,
 * set by that same person.
 */

export type Gate = { kind: 'go' } | { kind: 'hold'; message: string } | { kind: 'fail'; message: string };

export const PAUSED_MESSAGE = 'Publisher is paused. It goes out after you resume.';

export async function publisherGate(post: ISocialPost): Promise<Gate> {
  if (!post.publisher) return { kind: 'go' };
  const s = await PublisherSettings.findOne({ workspaceId: post.workspaceId }).lean<SettingsLean>();
  if (s?.paused) return { kind: 'hold', message: PAUSED_MESSAGE };
  if (!(await mayEdit(post.workspaceId, post.userId))) return { kind: 'fail', message: 'The person this post goes out for can no longer publish in this workspace.' };
  const acc = await SocialAccount.findById(post.accountId).select('workspaceId').lean<{ workspaceId: unknown }>();
  if (!acc || String(acc.workspaceId) !== String(post.workspaceId)) return { kind: 'fail', message: 'The account is no longer connected to this workspace.' };
  if (post.publisher.auto) {
    const cfg = s ? accountSettings(s, post.accountId) : null;
    if (!s?.enabled || cfg?.mode !== 'auto' || String(cfg.setBy) !== String(post.userId)) {
      return { kind: 'fail', message: 'Autopilot was turned off for this account before it went out. Press Try again to send it anyway.' };
    }
  }
  return { kind: 'go' };
}
