import type { WorkspaceRole } from './workspaceRoles';

/**
 * The Trash, the rules only (no database). Deleting a take, an edit or a
 * podcast episode moves it to the Trash for TRASH_DAYS (Google Drive, Descript
 * and Riverside all keep deleted work for 30 days); it is hidden everywhere
 * but the Trash and keeps its files, then the trash queue purges it with the
 * same purge as before. Account deletion and GDPR erasure skip the Trash and
 * purge at once (services/accountDeletion.ts). Pinned by
 * utils/__checks__/trash-rules.check.ts.
 *
 * Who may do what (workspace roles, utils/workspaceRoles.ts):
 * - move to the Trash and restore: editors and up (the same right as delete had);
 * - delete forever: owners and admins, or the editor who put it there
 *   (Google shared drives: managers delete forever; your own mistakes are yours);
 * - viewers never see the Trash.
 */

export const TRASH_DAYS = 30;
const DAY_MS = 86_400_000;

/** Filter for rows that are not in the Trash (null matches a missing field too, so old rows count as kept). */
export const NOT_TRASHED = { deletedAt: null } as const;
/** Filter for rows in the Trash. */
export const IN_TRASH = { deletedAt: { $type: 'date' } } as const;

/**
 * What can be in the Trash. Takes, edits and episodes first; then
 * (agent-soft-delete) shows, sessions, posts that never went out, meetings
 * and single meeting memory items. Who may restore follows who could delete:
 * shows and posts by workspace role (canTrash/canPurge), sessions and
 * meetings by their host, a memory item only by the person it belongs to.
 */
export type TrashKind = 'take' | 'edit' | 'episode' | 'show' | 'session' | 'post' | 'meeting' | 'memory';
export const TRASH_KINDS: readonly TrashKind[] = ['take', 'edit', 'episode', 'show', 'session', 'post', 'meeting', 'memory'];
export const isTrashKind = (v: unknown): v is TrashKind => typeof v === 'string' && (TRASH_KINDS as readonly string[]).includes(v);

/** When an item put in the Trash at `deletedAt` is purged. */
export function purgeAt(deletedAt: Date): Date {
  return new Date(deletedAt.getTime() + TRASH_DAYS * DAY_MS);
}

/** Rows put in the Trash before this time are due for purging. */
export function purgeCutoff(now: number): Date {
  return new Date(now - TRASH_DAYS * DAY_MS);
}

/** Whole days left before the purge, at least 0 (the list says "Deletes in 12 days"). */
export function daysLeft(deletedAt: Date, now: number): number {
  return Math.max(0, Math.ceil((purgeAt(deletedAt).getTime() - now) / DAY_MS));
}

const RANK: Record<WorkspaceRole, number> = { viewer: 0, editor: 1, admin: 2, owner: 3 };

/** May someone with `role` move to the Trash, restore, or see the Trash? Editors and up. */
export function canTrash(role: WorkspaceRole | null | undefined): boolean {
  return Boolean(role) && RANK[role as WorkspaceRole] >= RANK.editor;
}

/** May someone with `role` delete this item forever? Owners and admins, or the editor who trashed it. */
export function canPurge(role: WorkspaceRole | null | undefined, userId: string, deletedBy: string | null | undefined): boolean {
  if (!role) return false;
  if (RANK[role] >= RANK.admin) return true;
  return role === 'editor' && Boolean(deletedBy) && String(deletedBy) === String(userId);
}

/** The words on a restore that cannot happen, for the screen. */
export const RESTORE_REFUSED = {
  gone: 'This item is no longer in the Trash.',
  showGone: 'Its show was deleted, so it cannot come back.',
  podcastGone: 'Its podcast was deleted, so it cannot come back.',
  showTrashed: 'Its show is in the Trash. Restore the show first.',
  meetingTrashed: 'Its meeting is in the Trash. Restore the meeting first.',
  live: 'This meeting is still going. End it before deleting it.',
} as const;

/** Post statuses that may go to the Trash: never sent. A post that went out keeps the platform delete. */
export const TRASHABLE_POST_STATUSES = ['scheduled', 'waiting', 'failed', 'cancelled'] as const;
export const isTrashablePost = (status: string): boolean => (TRASHABLE_POST_STATUSES as readonly string[]).includes(status);
