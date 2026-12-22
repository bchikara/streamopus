import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { Project, Recording } from '../models/Project';
import { Track } from '../models/Track';
import Session from '../models/Session';
import { trashShow } from '../services/trash/softMoves';
import { logger } from '../utils/logger';
import { track } from '../services/analytics/track';
import { recordActivity, workspaceIdOfDoc } from '../services/activity';
import { memberProjectAccess, workspaceScope } from '../services/workspaceAccess';
import { posterPaths } from '../services/posterUrl';
import { NOT_TRASHED } from '../utils/trashRules';
import { takeSafety, takeUploadStates, type TakeRow } from '../services/takeUploadState';

export const deleteProject = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const access = await memberProjectAccess(req.user!.userId, id, 'edit');
    if (!access.ok) { res.status(access.status).json({ success: false, message: access.message }); return; }

    const where = await workspaceIdOfDoc(access.project);
    // To the Trash for 30 days with everything in it (agent-soft-delete); purged from there (services/trash/softPurge.ts).
    if (!(await trashShow(id, req.user!.userId))) {
      res.status(404).json({ success: false, message: 'Project not found' });
      return;
    }

    if (where) void recordActivity({ actorId: req.user!.userId, action: 'show.deleted', target: { kind: 'show', id, name: access.project.name }, where: { workspaceId: where } });
    res.status(200).json({ success: true, trashed: { kind: 'show', id }, message: 'Moved to the Trash' });
  } catch (error) {
    logger.error('Delete project error', error as Error);
    res.status(500).json({ success: false, message: 'Failed to delete project' });
  }
};

const cleanName = (v: unknown): string | null => {
  if (typeof v !== 'string') return null;
  const name = v.replace(/\s+/g, ' ').trim().slice(0, 120);
  return name || null;
};

/** POST /api/projects {name}: a new show, for adding files to from the Library. */
export const createProject = async (req: Request, res: Response): Promise<void> => {
  try {
    const body = req.body as { name?: unknown; description?: unknown; sessionId?: unknown };
    const name = cleanName(body?.name);
    if (!name) { res.status(400).json({ success: false, message: 'Give the show a name' }); return; }
    const description = typeof body.description === 'string' ? body.description.slice(0, 2000) : '';
    // A show may only be tied to a session the caller hosts.
    let sessionId: string | undefined;
    if (typeof body.sessionId === 'string' && body.sessionId) {
      if (!mongoose.Types.ObjectId.isValid(body.sessionId) || !(await Session.exists({ _id: body.sessionId, userId: req.user?.userId }))) {
        res.status(404).json({ success: false, message: 'Session not found' });
        return;
      }
      sessionId = body.sessionId;
    }
    // A new show lands in the workspace the app shows, made by the caller; viewers cannot add one.
    const scope = await workspaceScope(String(req.user?.userId));
    if (scope.role === 'viewer') { res.status(403).json({ success: false, message: 'Viewers cannot add shows. Ask an admin for Editor access.' }); return; }
    const project = await Project.create({ ...scope.fields, name, description, ...(sessionId ? { sessionId } : {}), recordings: [], edits: [], exports: [] });
    track(req.user?.userId, 'studio_created', {});
    void recordActivity({ actorId: String(req.user?.userId), action: 'show.created', target: { kind: 'show', id: project._id, name: project.name }, where: { projectId: project._id } });
    res.status(201).json({ success: true, show: { id: String(project._id), name: project.name } });
  } catch (error) {
    logger.error('Create project failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not create the show' });
  }
};

/** PATCH /api/projects/:id {name}: rename one of your shows. */
export const renameProject = async (req: Request, res: Response): Promise<void> => {
  try {
    const name = cleanName((req.body as { name?: unknown })?.name);
    if (!name || !mongoose.Types.ObjectId.isValid(req.params.id)) { res.status(400).json({ success: false, message: 'Give the show a name' }); return; }
    const access = await memberProjectAccess(String(req.user?.userId), req.params.id, 'edit');
    if (!access.ok) { res.status(access.status).json({ success: false, message: access.message }); return; }
    const project = await Project.findOneAndUpdate({ _id: access.project._id }, { name }, { new: true });
    if (!project) { res.status(404).json({ success: false, message: 'Show not found' }); return; }
    if (access.project.name !== project.name) void recordActivity({ actorId: String(req.user?.userId), action: 'show.renamed', target: { kind: 'show', id: project._id, name: project.name }, where: { projectId: project._id }, detail: `from ${access.project.name}` });
    res.json({ success: true, show: { id: String(project._id), name: project.name } });
  } catch (error) {
    logger.error('Rename project failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not rename the show' });
  }
};

/**
 * GET /api/projects: your shows, most recently viewed first, each with its
 * takes and every take's track status (home's call sheet). One query per
 * collection, not per show.
 */
/** Takes listed with the shows (newest first); the Library pages through the rest. */
const MAX_LISTED_TAKES = 300;

export const listProjects = async (req: Request, res: Response): Promise<void> => {
  try {
    const { filter } = await workspaceScope(String(req.user?.userId));
    const projects = await Project.find(filter).sort({ lastViewedAt: -1, updatedAt: -1 })
      .select('name thumbnail lastViewedAt').lean<Array<{ _id: mongoose.Types.ObjectId; name: string; thumbnail?: string; lastViewedAt?: Date }>>();
    const takeFilter = { projectId: { $in: projects.map((p) => p._id) }, still: { $exists: false }, ...NOT_TRASHED };
    const counts = await Recording.aggregate<{ _id: mongoose.Types.ObjectId; n: number }>([{ $match: takeFilter }, { $group: { _id: '$projectId', n: { $sum: 1 } } }]);
    const countOf = new Map(counts.map((c) => [String(c._id), c.n]));
    // Bounded like the Library (load test 2026-12-10): Today reads the newest takes; older ones are in the Library.
    const recs = await Recording.find(takeFilter).sort({ createdAt: -1 }).limit(MAX_LISTED_TAKES)
      .select('projectId sessionId tempRecordingId takeParts backupCopy.used name duration status thumbnail posterKey createdAt tracks').lean<Array<TakeRow & { projectId: mongoose.Types.ObjectId; name: string; thumbnail?: string; posterKey?: string; tracks?: Array<{ id?: string; type?: string; status?: string }> }>>();
    const tracks = await Track.find({ recordingId: { $in: recs.map((r) => r._id) } }).select('recordingId type status')
      .lean<Array<{ _id: mongoose.Types.ObjectId; recordingId: mongoose.Types.ObjectId; type: string; status: string }>>();
    const tracksOf = new Map<string, Array<{ id: string; type: string; status: string }>>();
    for (const t of tracks) {
      const k = String(t.recordingId);
      if (!tracksOf.has(k)) tracksOf.set(k, []);
      tracksOf.get(k)!.push({ id: String(t._id), type: t.type, status: t.status });
    }
    const posters = await posterPaths(recs);
    const uploads = await takeUploadStates(recs);
    const takesOf = new Map<string, typeof recs>();
    for (const r of recs) { const k = String(r.projectId); const list = takesOf.get(k); if (list) list.push(r); else takesOf.set(k, [r]); }
    const shows = projects.map((p) => {
      const mine = takesOf.get(String(p._id)) ?? [];
      return {
        id: String(p._id), name: p.name, thumbnail: p.thumbnail ?? null, lastViewedAt: p.lastViewedAt ?? null, recordingCount: countOf.get(String(p._id)) ?? 0,
        recordings: mine.map((r) => ({
          id: String(r._id), name: r.name, duration: r.duration ?? 0, status: r.status ?? 'ready', thumbnail: r.thumbnail ? true : null, poster: posters.get(String(r._id)) ?? null, createdAt: r.createdAt,
          // Older uploads keep their tracks on the recording itself.
          tracks: tracksOf.get(String(r._id)) ?? (r.tracks ?? []).map((t, i) => ({ id: t.id ?? String(i), type: t.type ?? 'video', status: t.status ?? 'ready' })),
          // Where a still-processing take really stands (services/takeUploadState.ts).
          ...(uploads.has(String(r._id)) ? { upload: uploads.get(String(r._id)) } : {}),
          ...(takeSafety(r) ? { safety: takeSafety(r) } : {}),
        })),
      };
    });
    res.json({ success: true, shows });
  } catch (error) {
    logger.error('listProjects failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not load your shows' });
  }
};
