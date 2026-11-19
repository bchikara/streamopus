import { Request, Response } from 'express';
import { Export, Project } from '../models/Project';
import { logger } from '../utils/logger';

// Deleting an edit lives with the rest of the editor's endpoints: controllers/editController.ts.

export const deleteExport = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const userId = req.user?.userId;

    const exportDoc = await Export.findById(id);
    if (!exportDoc) {
      res.status(404).json({ success: false, message: 'Export not found' });
      return;
    }

    const project = await Project.findOne({ _id: exportDoc.projectId, userId });
    if (!project) {
      res.status(403).json({ success: false, message: 'Not authorized to delete this export' });
      return;
    }

    await Export.deleteOne({ _id: id });
    await Project.updateOne({ _id: exportDoc.projectId }, { $pull: { exports: id } });

    res.status(200).json({ success: true, message: 'Export deleted successfully' });
  } catch (error) {
    logger.error('deleteExport error', error as Error);
    res.status(500).json({ success: false, message: 'Failed to delete export' });
  }
};
