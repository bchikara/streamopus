import { Workspace } from '../../models/Workspace';
import { findByPublicId } from '../money/creatorMoney';
import { publicWhiteLabel, whiteLabelOf, whiteLabelOfHome } from '../whiteLabel/whiteLabel';
import type { HostMatch } from './resolve';

/**
 * A creator's tips and members page (/tip/<id>) belongs to an account, not a
 * workspace. On a custom domain it opens only for an account that is a
 * member of that domain's workspace, and wears that workspace's white label;
 * on Cue's own hosts it wears the creator's personal workspace's.
 */
export async function creatorPageLook(publicId: unknown, match: HostMatch | null): Promise<{ ok: boolean; whiteLabel: ReturnType<typeof publicWhiteLabel> }> {
  const m = await findByPublicId(publicId);
  if (!m) return { ok: false, whiteLabel: null };
  if (!match) return { ok: true, whiteLabel: publicWhiteLabel(await whiteLabelOfHome({ userId: m.userId })) };
  const member = await Workspace.exists({ _id: match.workspaceId, 'members.userId': m.userId });
  return member ? { ok: true, whiteLabel: publicWhiteLabel(await whiteLabelOf(match.workspaceId)) } : { ok: false, whiteLabel: null };
}
