import { Project } from '../../models/Project';
import { badgeFor, type Badge } from '../growth/profile';
import type { RefVia } from '../../utils/growthRules';
import { whiteLabelOfHome } from './whiteLabel';

/**
 * "Made with Cue" for a document's public surface, white label first: a
 * workspace with white label on never shows it (pages, embed, podcast
 * notes, the export end card), whatever the badge setting of its maker.
 */
export async function badgeForHome(home: { userId?: unknown; workspaceId?: unknown }, via?: RefVia): Promise<Badge> {
  if (await whiteLabelOfHome(home)) return { show: false, href: '' };
  return badgeFor(home.userId, via);
}

/** Where a show lives (its workspace), from its id; the maker's personal workspace when it has none. */
export async function showHome(projectId: unknown, fallbackUserId: unknown): Promise<{ userId?: unknown; workspaceId?: unknown }> {
  const show = projectId ? await Project.findById(projectId).select('userId workspaceId').lean<{ userId: unknown; workspaceId?: unknown } | null>() : null;
  return show ?? { userId: fallbackUserId };
}
