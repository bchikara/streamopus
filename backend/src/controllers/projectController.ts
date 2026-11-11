import { Request, Response } from 'express';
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
