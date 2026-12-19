import { Request, Response } from 'express';
import { deleteUploadedFile, getUploadedFileInfo } from '../services/uploadService';
import { Recording } from '../models/Project';
import { canInProject } from '../services/workspaceAccess';
import type { WorkspaceAction } from '../utils/workspaceRoles';
import path from 'path';
import fs from 'fs';
import { R2FileManager } from '../services/r2Service';
import { logger } from '../utils/logger';
import { canUploadTo } from '../services/sessionAccess';
import { refuseStorage } from '../services/usage';
import { admitFile, tooLarge } from '../services/media/admit';
import { createRecordingFromFile } from '../services/uploadRecordingService';
import { attachFile, parseSlot, slotOpen } from '../services/multitrack/multitrackImport';

/** Track files are reachable only by the project's workspace (services/workspaceAccess.ts). */
const ownsRecordingProject = (projectId: unknown, userId: string, action: WorkspaceAction = 'edit'): Promise<boolean> => canInProject(userId, projectId, action);

export class UploadController {
  /**
   * POST /api/upload (multipart form: file, projectId, name?): a small file
   * added to the Library in one request. Read by content, then the same
   * service as the resumable route (services/uploadRecordingService.ts).
   */
  async uploadFile(req: Request, res: Response): Promise<void> {
    try {
      const userId = req.user?.userId;
      const { projectId } = req.body as { projectId?: string };
      if (!userId) { res.status(401).json({ error: 'Unauthorized' }); return; }
      if (!projectId) { res.status(400).json({ error: 'Project ID is required', message: 'Choose a show for this file.' }); return; }
      // Direct uploads are the owner adding to their Library; guests' takes go through multipart.
      if (!(await canUploadTo(userId, projectId, undefined)) || !(await ownsRecordingProject(projectId, userId))) {
        res.status(403).json({ error: 'You cannot upload into this project', message: 'You cannot add files to this show.' }); return;
      }
      if (!req.file) { res.status(400).json({ error: 'No file uploaded', message: 'Choose a file to add.' }); return; }
      // One file of several imported together (services/multitrack/): it lands in its slot of that take.
      const slot = req.body.multitrack === undefined ? null : parseSlot(req.body.multitrack);
      if (req.body.multitrack !== undefined && (!slot || !(await slotOpen(userId, slot.recordingId, slot.slot)))) {
        res.status(409).json({ error: 'Unexpected file', message: 'This file is not expected for that recording.' }); return;
      }
      const large = tooLarge(req.file.size);
      if (large) { res.status(413).json({ error: large, message: large }); return; }
      const refusedStorage = await refuseStorage(userId, req.file.size);
      if (refusedStorage) { res.status(402).json({ error: refusedStorage, message: refusedStorage, limit: 'storage' }); return; }

      const admitted = await admitFile(req.file.path);
      if (!admitted.ok) { res.status(admitted.status).json({ error: admitted.message, message: admitted.message }); return; }

      const name = (typeof req.body.name === 'string' && req.body.name.trim()) || req.file.originalname || 'Added file';
      const { key: r2Key } = await R2FileManager.uploadToR2(req.file.path, admitted.probe.kind);
      await deleteUploadedFile(req.file.path);
      const recording = slot
        ? await attachFile({ userId, recordingId: slot.recordingId, slot: slot.slot, r2Key, size: req.file.size, probe: admitted.probe })
        : await createRecordingFromFile({ userId, projectId, name, size: req.file.size, r2Key, probe: admitted.probe });
      res.json({ success: true, message: 'File uploaded successfully', recording: { id: recording._id, name: recording.name }, recordingId: String(recording._id) });
    } catch (error) {
      logger.error('Upload error', error as Error);
      res.status(500).json({ error: 'Failed to upload file', message: 'The file did not upload. Try again.' });
    }
  }

  async deleteFile(req: Request, res: Response): Promise<void> {
    try {
      const userId = req.user?.userId;
      const { trackId } = req.params;

      if (!userId) { res.status(401).json({ error: 'Unauthorized' }); return; }

      const recording = await Recording.findOne({ 'tracks.id': trackId });
      if (!recording) { res.status(404).json({ error: 'File not found' }); return; }
      if (!(await ownsRecordingProject(recording.projectId, userId))) { res.status(403).json({ error: 'Not your file' }); return; }

      const track = recording.tracks.find((t) => t.id === trackId);
      if (!track) { res.status(404).json({ error: 'Track not found' }); return; }

      const deleted = await deleteUploadedFile(track.url);

      if (deleted) {
        recording.tracks = recording.tracks.filter((t) => t.id !== trackId);
        if (recording.tracks.length === 0) {
          await Recording.findByIdAndDelete(recording._id);
        } else {
          await recording.save();
        }
        res.json({ success: true, message: 'File deleted successfully' });
      } else {
        res.status(500).json({ error: 'Failed to delete file' });
      }
    } catch (error) {
      logger.error('Delete file error', error as Error);
      res.status(500).json({ error: 'Failed to delete file' });
    }
  }

  async getFileInfo(req: Request, res: Response): Promise<void> {
    try {
      const userId = req.user?.userId;
      const { trackId } = req.params;

      if (!userId) { res.status(401).json({ error: 'Unauthorized' }); return; }

      const recording = await Recording.findOne({ 'tracks.id': trackId });
      if (!recording) { res.status(404).json({ error: 'File not found' }); return; }
      if (!(await ownsRecordingProject(recording.projectId, userId, 'view'))) { res.status(403).json({ error: 'Not your file' }); return; }

      const track = recording.tracks.find((t) => t.id === trackId);
      if (!track) { res.status(404).json({ error: 'Track not found' }); return; }

      const fileInfo = await getUploadedFileInfo(track.url);

      res.json({ success: true, file: { id: track.id, name: track.name, type: track.type, url: track.url, exists: fileInfo.exists, size: fileInfo.size } });
    } catch (error) {
      logger.error('Get file info error', error as Error);
      res.status(500).json({ error: 'Failed to get file info' });
    }
  }

  async downloadTrack(req: Request, res: Response): Promise<void> {
    try {
      const userId = req.user?.userId;
      const { trackId } = req.params;

      if (!userId) { res.status(401).json({ error: 'Unauthorized' }); return; }

      const recording = await Recording.findOne({ 'tracks.id': trackId });
      if (!recording) { res.status(404).json({ error: 'Track not found' }); return; }
      if (!(await ownsRecordingProject(recording.projectId, userId, 'view'))) { res.status(403).json({ error: 'Not your file' }); return; }

      const track = recording.tracks.find((t) => t.id === trackId);
      if (!track) { res.status(404).json({ error: 'Track not found' }); return; }

      const filePath = path.join(process.cwd(), track.url);
      if (!fs.existsSync(filePath)) { res.status(404).json({ error: 'File not found on disk' }); return; }

      const fileName = track.name || path.basename(filePath);
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
      res.setHeader('Content-Type', 'application/octet-stream');

      const fileStream = fs.createReadStream(filePath);
      res.on('close', () => { if (!fileStream.destroyed) fileStream.destroy(); });
      fileStream.pipe(res);
    } catch (error) {
      logger.error('Download track error', error as Error);
      res.status(500).json({ error: 'Failed to download track' });
    }
  }

  health(_req: Request, res: Response): void {
    res.json({ status: 'ok', service: 'upload', timestamp: new Date().toISOString() });
  }
}

export const uploadController = new UploadController();
