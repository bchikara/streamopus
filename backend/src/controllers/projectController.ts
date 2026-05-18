import { Request, Response } from 'express';
import { Project, Recording, Edit, Export } from '../models/Project';
import Session from '../models/Session';
import { logger } from '../utils/logger';

export const deleteProject = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const user = req.user!;

    const project = await Project.findOne({ _id: id, userId: user.userId });
    if (!project) {
      res.status(404).json({ success: false, message: 'Project not found' });
      return;
    }

    await Session.updateMany({ projectId: id }, { $unset: { projectId: 1 } });
    await Recording.deleteMany({ projectId: id });
    await Edit.deleteMany({ projectId: id });
    await Export.deleteMany({ projectId: id });
    await Project.deleteOne({ _id: id });

    res.status(200).json({ success: true, message: 'Project deleted successfully' });
  } catch (error) {
    logger.error('Delete project error', error as Error);
    res.status(500).json({ success: false, message: 'Failed to delete project' });
  }
};
