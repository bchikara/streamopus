import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { Project } from '../models/Project';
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
    const name = cleanName((req.body as { name?: unknown })?.name);
    if (!name) { res.status(400).json({ success: false, message: 'Give the show a name' }); return; }
    const project = await Project.create({ userId: req.user?.userId, name, description: '', recordings: [], edits: [], exports: [] });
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
