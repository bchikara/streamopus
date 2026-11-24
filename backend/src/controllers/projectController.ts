import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { Project, Recording } from '../models/Project';
import { Track } from '../models/Track';
import Session from '../models/Session';
import { deleteProjectWithContents } from '../services/recordingPurge';
import { logger } from '../utils/logger';

export const deleteProject = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const user = req.user!;

    if (!(await deleteProjectWithContents(id, user.userId))) {
      res.status(404).json({ success: false, message: 'Project not found' });
      return;
    }

    res.status(200).json({ success: true, message: 'Project deleted successfully' });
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
    const project = await Project.create({ userId: req.user?.userId, name, description, ...(sessionId ? { sessionId } : {}), recordings: [], edits: [], exports: [] });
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
    const project = await Project.findOneAndUpdate({ _id: req.params.id, userId: req.user?.userId }, { name }, { new: true });
    if (!project) { res.status(404).json({ success: false, message: 'Show not found' }); return; }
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
export const listProjects = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = new mongoose.Types.ObjectId(String(req.user?.userId));
    const projects = await Project.find({ userId }).sort({ lastViewedAt: -1, updatedAt: -1 })
      .select('name thumbnail lastViewedAt').lean<Array<{ _id: mongoose.Types.ObjectId; name: string; thumbnail?: string; lastViewedAt?: Date }>>();
    const recs = await Recording.find({ projectId: { $in: projects.map((p) => p._id) }, still: { $exists: false } }).sort({ createdAt: -1 })
      .select('projectId name duration status thumbnail createdAt tracks').lean<Array<{ _id: mongoose.Types.ObjectId; projectId: mongoose.Types.ObjectId; name: string; duration?: number; status?: string; thumbnail?: string; createdAt: Date; tracks?: Array<{ id?: string; type?: string; status?: string }> }>>();
    const tracks = await Track.find({ recordingId: { $in: recs.map((r) => r._id) } }).select('recordingId type status')
      .lean<Array<{ _id: mongoose.Types.ObjectId; recordingId: mongoose.Types.ObjectId; type: string; status: string }>>();
    const tracksOf = new Map<string, Array<{ id: string; type: string; status: string }>>();
    for (const t of tracks) {
      const k = String(t.recordingId);
      if (!tracksOf.has(k)) tracksOf.set(k, []);
      tracksOf.get(k)!.push({ id: String(t._id), type: t.type, status: t.status });
    }
    const shows = projects.map((p) => {
      const mine = recs.filter((r) => String(r.projectId) === String(p._id));
      return {
        id: String(p._id), name: p.name, thumbnail: p.thumbnail ?? null, lastViewedAt: p.lastViewedAt ?? null, recordingCount: mine.length,
        recordings: mine.map((r) => ({
          id: String(r._id), name: r.name, duration: r.duration ?? 0, status: r.status ?? 'ready', thumbnail: r.thumbnail ?? null, createdAt: r.createdAt,
          // Older uploads keep their tracks on the recording itself.
          tracks: tracksOf.get(String(r._id)) ?? (r.tracks ?? []).map((t, i) => ({ id: t.id ?? String(i), type: t.type ?? 'video', status: t.status ?? 'ready' })),
        })),
      };
    });
    res.json({ success: true, shows });
  } catch (error) {
    logger.error('listProjects failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not load your shows' });
  }
};
