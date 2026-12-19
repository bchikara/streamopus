import mongoose from 'mongoose';
import { Project } from '../../models/Project';
import { Workspace } from '../../models/Workspace';
import { badgeFor, type Badge } from '../growth/profile';
import type { RefVia } from '../../utils/growthRules';
import { planFor } from '../usage';
import { whiteLabelOfHome } from './whiteLabel';

/**
 * "Made with Cue" for a document's public surface, white label first: a
 * workspace with white label on never shows it (pages, embed, podcast
 * notes, the export end card), whatever the badge setting. Otherwise it
 * follows the account that pays for the home (the workspace owner, or the
 * maker of a personal show): always on the trial and read-only, on a paid
 * plan unless that account turned it off.
 */
export async function badgeForHome(home: { userId?: unknown; workspaceId?: unknown }, via?: RefVia): Promise<Badge> {
  if (await whiteLabelOfHome(home)) return { show: false, href: '' };
  return badgeFor(await payerOfHome(home), via);
}

/** The workspace owner when the home is a workspace, else its maker. */
async function payerOfHome(home: { userId?: unknown; workspaceId?: unknown }): Promise<unknown> {
  const wsId = home.workspaceId == null ? '' : String(home.workspaceId);
  if (!mongoose.Types.ObjectId.isValid(wsId)) return home.userId;
  const ws = await Workspace.findById(wsId).select('ownerId').lean<{ ownerId?: unknown } | null>();
  return ws?.ownerId ?? home.userId;
}

/** Where a show lives (its workspace), from its id; the maker's personal workspace when it has none. */
export async function showHome(projectId: unknown, fallbackUserId: unknown): Promise<{ userId?: unknown; workspaceId?: unknown }> {
  const show = projectId ? await Project.findById(projectId).select('userId workspaceId').lean<{ userId: unknown; workspaceId?: unknown } | null>() : null;
  return show ?? { userId: fallbackUserId };
}

/**
 * Whether a clip of this show carries the small "Made with Cue" label
 * (utils/clipBadge.ts): only when its payer is on the trial (config/plans.ts
 * watermark), never for white label. A paid plan's badge setting is for
 * public pages and the export end card, not for clips.
 */
export async function clipWatermarked(projectId: unknown, makerId: unknown): Promise<boolean> {
  const home = await showHome(projectId, makerId);
  if (await whiteLabelOfHome(home)) return false;
  const payer = await payerOfHome(home);
  // Fail closed: a show whose payer cannot be told is marked.
  return !mongoose.Types.ObjectId.isValid(String(payer)) || (await planFor(String(payer))).watermark;
}
