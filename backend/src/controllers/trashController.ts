import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { Edit, Recording } from '../models/Project';
import { PodcastEpisode } from '../models/Podcast';
import { projectAccess } from '../services/workspaceAccess';
import { ownedPodcast } from '../services/podcast/access';
import { listTrash } from '../services/trash/list';
import { restoreEdit, restoreEpisode, restoreTake, type RestoreResult } from '../services/trash/moves';
import { purgeEdit, purgeEpisode, purgeTake } from '../services/trash/purge';
import { recordActivity } from '../services/activity';
import { IN_TRASH, canPurge, canTrash, isTrashKind, type TrashKind } from '../utils/trashRules';
import type { WorkspaceRole } from '../utils/workspaceRoles';
import { logger } from '../utils/logger';
import { isSoftKind, softLookup, type SoftFound } from '../services/trash/softAccess';
import { restoreMeeting, restoreMemory, restorePost, restoreSession, restoreShow } from '../services/trash/softMoves';
import { purgeMeeting, purgeMemory, purgePost, purgeSession, purgeShow } from '../services/trash/softPurge';
import type { ActivityAction } from '../utils/activityRules';
import type { ActivityTargetKind } from '../models/Activity';

/**
 * The Trash over REST (/api/trash): list, restore, delete forever, empty.
 * Kinds: take, edit, episode, show, session, post, meeting, memory.
 * Every item is checked on its own against the caller's role where it lives
 * (utils/trashRules.ts): anything the caller cannot see is 404, so ids of
 * other workspaces' trash cannot be probed; seen but not allowed is 403.
 */

type Id = mongoose.Types.ObjectId;
const userIdOf = (req: Request) => String(req.user?.userId);
const fail = (res: Response, what: string, error: unknown) => {
  logger.error(`Trash ${what} failed`, error as Error);
  res.status(500).json({ success: false, message: `Could not ${what}. Try again.` });
};

interface Found { kind: TrashKind; role: WorkspaceRole; deletedBy: string | null; name: string; projectId?: Id; where?: SoftFound['where'] }
type Lookup = { ok: true; item: Found } | { ok: false; status: 403 | 404; message: string };

const missing: Lookup = { ok: false, status: 404, message: 'Not in your Trash.' };

async function inShow(userId: string, kind: 'take' | 'edit', row: { projectId: Id; deletedBy?: Id; name?: string } | null): Promise<Lookup> {
  if (!row) return missing;
  const access = await projectAccess(userId, row.projectId, 'view');
  if (!access.ok) return missing;
  return { ok: true, item: { kind, role: access.role, deletedBy: row.deletedBy ? String(row.deletedBy) : null, name: row.name ?? '', projectId: row.projectId } };
}

/** The item in the Trash and the caller's role over it. */
async function lookup(userId: string, kind: TrashKind, id: string): Promise<Lookup> {
  if (!mongoose.Types.ObjectId.isValid(id)) return missing;
  if (isSoftKind(kind)) return softLookup(userId, kind, id);
  const filter = { _id: new mongoose.Types.ObjectId(id), ...IN_TRASH };
  type ShowRow = { projectId: Id; deletedBy?: Id; name?: string };
  if (kind === 'take') return inShow(userId, kind, await Recording.findOne(filter).select('projectId deletedBy name').lean<ShowRow | null>());
  if (kind === 'edit') return inShow(userId, kind, await Edit.findOne(filter).select('projectId deletedBy name').lean<ShowRow | null>());
  const ep = await PodcastEpisode.findOne(filter).select('podcastId deletedBy title').lean<{ podcastId: Id; deletedBy?: Id; title: string } | null>();
  if (!ep || !(await ownedPodcast(String(ep.podcastId), userId))) return missing;
  return { ok: true, item: { kind, role: 'owner', deletedBy: ep.deletedBy ? String(ep.deletedBy) : null, name: ep.title } };
}

function log(userId: string, item: Found, id: string, verb: 'restored' | 'purged'): void {
  if (item.kind === 'episode' || item.kind === 'memory') return;
  const action = `${item.kind}.${verb}` as ActivityAction;
  if (item.where) { void recordActivity({ actorId: userId, action, target: { kind: item.kind as ActivityTargetKind, id, name: item.name }, where: item.where }); return; }
  if (!item.projectId) return;
  void recordActivity({ actorId: userId, action, target: { kind: item.kind as ActivityTargetKind, id, name: item.name }, where: { projectId: item.projectId } });
}

/** GET /api/trash: the current workspace's trash and the caller's own podcast episodes. */
export const getTrash = async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, ...(await listTrash(userIdOf(req))) });
  } catch (error) { fail(res, 'load the Trash', error); }
};

const RESTORE: Record<TrashKind, (id: string) => Promise<RestoreResult>> = {
  take: restoreTake, edit: restoreEdit, episode: restoreEpisode,
  show: restoreShow, session: restoreSession, post: restorePost, meeting: (id) => restoreMeeting(id), memory: restoreMemory,
};
const PURGE: Record<TrashKind, (id: string) => Promise<boolean>> = {
  take: purgeTake, edit: purgeEdit, episode: purgeEpisode,
  show: purgeShow, session: purgeSession, post: purgePost, meeting: purgeMeeting, memory: purgeMemory,
};

/** POST /api/trash/:kind/:id/restore (editors and up). */
export const restoreItem = async (req: Request, res: Response): Promise<void> => {
  try {
    const { kind, id } = req.params;
    if (!isTrashKind(kind)) { res.status(404).json({ success: false, message: 'Not in your Trash.' }); return; }
    const found = await lookup(userIdOf(req), kind, id);
    if (!found.ok) { res.status(found.status).json({ success: false, message: found.message }); return; }
    if (!canTrash(found.item.role)) { res.status(403).json({ success: false, message: 'Only editors, admins and the owner can restore.' }); return; }
    const done = await RESTORE[kind](id);
    if (!done.ok) { res.status(done.status).json({ success: false, message: done.message }); return; }
    log(userIdOf(req), found.item, id, 'restored');
    res.json({ success: true });
  } catch (error) { fail(res, 'restore it', error); }
};

/** DELETE /api/trash/:kind/:id: delete forever (owners and admins, or the editor who put it there). */
export const purgeItem = async (req: Request, res: Response): Promise<void> => {
  try {
    const { kind, id } = req.params;
    if (!isTrashKind(kind)) { res.status(404).json({ success: false, message: 'Not in your Trash.' }); return; }
    const userId = userIdOf(req);
    const found = await lookup(userId, kind, id);
    if (!found.ok) { res.status(found.status).json({ success: false, message: found.message }); return; }
    if (!canPurge(found.item.role, userId, found.item.deletedBy)) { res.status(403).json({ success: false, message: 'Only an owner or admin, or the person who deleted it, can delete it forever.' }); return; }
    if (!(await PURGE[kind](id))) { res.status(404).json({ success: false, message: 'Not in your Trash.' }); return; }
    log(userId, found.item, id, 'purged');
    res.json({ success: true });
  } catch (error) { fail(res, 'delete it forever', error); }
};

/** DELETE /api/trash: empty the Trash of everything the caller may delete forever; the rest stays. */
export const emptyTrash = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = userIdOf(req);
    const list = await listTrash(userId);
    if (!list.allowed) { res.status(403).json({ success: false, message: 'Only editors, admins and the owner have a Trash.' }); return; }
    let deleted = 0;
    for (const item of list.items.filter((i) => i.canPurge)) {
      const found = await lookup(userId, item.kind, item.id);
      if (!found.ok || !canPurge(found.item.role, userId, found.item.deletedBy)) continue;
      if (await PURGE[item.kind](item.id)) { deleted++; log(userId, found.item, item.id, 'purged'); }
    }
    res.json({ success: true, deleted, kept: list.items.length - deleted });
  } catch (error) { fail(res, 'empty the Trash', error); }
};
