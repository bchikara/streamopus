import { Request, Response } from 'express';
import { processUploadedFile, deleteUploadedFile, getUploadedFileInfo } from '../services/uploadService';
import { Recording, Project } from '../models/Project';
import { AudioExtractionService } from '../services/audioExtractionService';
import { v4 as uuidv4 } from 'uuid';
import path from 'path';
import { audioExtractionQueue } from '../queues/audioExtractionQueue';
import { waveformQueue } from '../queues/waveformQueue';

/**
 * Upload Controller - Handles file upload requests
 */
export class UploadController {
  /**
   * Upload a file (image, audio, or video)
   * POST /api/upload
   *
   * Requires authentication middleware
   */
  async uploadFile(req: Request, res: Response): Promise<void> {
    try {
      console.log('📤 Upload request received');
      const userId = (req as any).user?.userId;
      const { projectId } = req.body;

      console.log('   User ID:', userId);
      console.log('   Project ID:', projectId);
      console.log('   File:', req.file?.originalname);

      if (!userId) {
        console.error('❌ No user ID - unauthorized');
        res.status(401).json({ error: 'Unauthorized' });
        return;
      }

      if (!projectId) {
        console.error('❌ No project ID provided');
        res.status(400).json({ error: 'Project ID is required' });
        return;
      }

      if (!req.file) {
        console.error('❌ No file in request');
        res.status(400).json({ error: 'No file uploaded' });
        return;
      }

      console.log('✅ Processing uploaded file...');
      // Process the uploaded file
      const result = processUploadedFile(req.file);
      console.log('   File processed:', result.success ? 'SUCCESS' : 'FAILED');

      if (!result.success || !result.file) {
        res.status(400).json({ error: result.message });
        return;
      }

      // Create a recording entry for the uploaded file
      const recordingName = req.body.name || result.file.originalName;
      const videoTrackId = uuidv4();

      console.log('📤 Creating recording with track:', {
        trackId: videoTrackId,
        name: recordingName,
        filePath: result.file.path,
        fileType: result.file.type
      });

      console.log('📝 File type detected:', result.file.type);

      const tracks: any[] = [];

      // For video files: create video track (for player) + audio track (for editing, processing)
      // For audio files: create audio track with status="ready"
      if (result.file.type === 'video') {
        const videoTrackId = uuidv4();
        const audioTrackId = uuidv4();
        const audioFileName = `${recordingName.replace(/\.[^/.]+$/, '')}.mp3`;

        // Create video track (ready immediately, for playback)
        // ✅ FIXED: No longer hidden - users can see and select video track
        tracks.push({
          id: videoTrackId,
          name: result.file.originalName,
          type: 'video',
          url: result.file.path,
          duration: 0,
          status: 'ready',
        });

        // Create audio track (processing, for editing)
        tracks.push({
          id: audioTrackId,
          name: audioFileName,
          type: 'audio',
          url: '', // Will be set by background job
          duration: 0, // Will be set by background job
          status: 'processing',
        });

        console.log('📋 Tracks created:', {
          video: { id: videoTrackId, name: result.file.originalName, hidden: true },
          audio: { id: audioTrackId, name: audioFileName, status: 'processing' }
        });

        // Queue background job for audio extraction (save recording first to get ID)
        // Will be queued after recording is saved
      } else if (result.file.type === 'audio') {
        // For audio files, create track with "ready" status immediately
        tracks.push({
          id: videoTrackId,
          name: result.file.originalName,
          type: 'audio',
          url: result.file.path,
          duration: 0,
          status: 'ready',
        });
      } else {
        // For other files (images), create video track
        tracks.push({
          id: videoTrackId,
          name: result.file.originalName,
          type: 'video',
          url: result.file.path,
          duration: 0,
          status: 'ready',
        });
      }

      console.log('💾 Creating recording in database...');
      const recording = new Recording({
        projectId,
        name: recordingName,
        duration: 0, // Will be updated after processing
        tracks,
        status: 'ready',
      });

      console.log('   Recording object created, saving to DB...');
      await recording.save();

      console.log('✅ Recording saved to database:', {
        recordingId: recording._id,
        tracksCount: recording.tracks.length,
        tracks: recording.tracks.map((t: any) => ({
          id: t.id,
          type: t.type,
          name: t.name
        }))
      });

      // Add recording to project's recordings array
      const project = await Project.findById(projectId);
      if (project) {
        project.recordings.push(recording._id as any);
        await project.save();
        console.log('✅ Recording added to project:', {
          projectId,
          recordingId: recording._id
        });
      } else {
        console.warn('⚠️ Project not found:', projectId);
      }

      // If it's a video file, queue background job for audio extraction
      if (result.file.type === 'video') {
        const videoTrack = tracks[0]; // Video track (for player)
        const audioTrack = tracks[1]; // Audio track (for editing)
        const videoFilePath = path.join(process.cwd(), 'uploads', videoTrack.url);

        await audioExtractionQueue.add({
          recordingId: String(recording._id),
          videoFilePath,
          recordingName,
          trackId: audioTrack.id,
        });

        console.log('🎬 Audio extraction job queued:', {
          recordingId: String(recording._id),
          videoTrackId: videoTrack.id,
          audioTrackId: audioTrack.id,
        });
      }

      // If it's an audio file, queue waveform generation
      if (result.file.type === 'audio') {
        const audioFilePath = path.join(process.cwd(), 'uploads', result.file.path);

        const job = await waveformQueue.add({
          recordingId: String(recording._id),
          trackId: videoTrackId,
          audioFilePath,
        });

        // Get queue position
        const waitingJobs = await waveformQueue.getWaiting();
        const queuePosition = waitingJobs.findIndex((j: any) => j.id === job.id) + 1;

        console.log('🎵 Waveform generation job queued:', {
          recordingId: String(recording._id),
          trackId: videoTrackId,
          jobId: job.id,
          queuePosition: queuePosition > 0 ? queuePosition : 'processing',
        });

        // Emit initial queue position to frontend
        const { getIO } = await import('../services/socketService');
        const io = getIO();
        if (queuePosition > 0) {
          io.emit('queue-position-update', {
            recordingId: String(recording._id),
            trackId: videoTrackId,
            position: queuePosition,
            queueType: 'waveform',
            status: `Waveform generation queued - Position #${queuePosition}`,
          });
        }
      }

      console.log('📤 Sending success response to client...');
      res.json({
        success: true,
        message: 'File uploaded successfully',
        recording: {
          id: recording._id,
          name: recording.name,
          file: result.file,
        },
      });
      console.log('✅ Upload complete!');
    } catch (error: any) {
      console.error('❌ UPLOAD ERROR:', error);
      console.error('   Error stack:', error.stack);
      res.status(500).json({ error: 'Failed to upload file', details: error.message });
    }
  }

  /**
   * Upload multiple files
   * POST /api/upload/multiple
   *
   * Requires authentication middleware
   */
  async uploadMultipleFiles(req: Request, res: Response): Promise<void> {
    try {
      const userId = (req as any).user?.userId;
      const { projectId } = req.body;

      if (!userId) {
        res.status(401).json({ error: 'Unauthorized' });
        return;
      }

      if (!projectId) {
        res.status(400).json({ error: 'Project ID is required' });
        return;
      }

      if (!req.files || !Array.isArray(req.files) || req.files.length === 0) {
        res.status(400).json({ error: 'No files uploaded' });
        return;
      }

      const uploadedRecordings: any[] = [];

      // Get project once before processing files
      const project = await Project.findById(projectId);
      if (!project) {
        res.status(404).json({ error: 'Project not found' });
        return;
      }

      // Process each file
      for (const file of req.files) {
        const result = processUploadedFile(file);

        if (result.success && result.file) {
          const tracks: any[] = [];

          // Handle different file types consistently with single upload
          if (result.file.type === 'video') {
            const videoTrackId = uuidv4();
            const audioTrackId = uuidv4();
            const audioFileName = `${result.file.originalName.replace(/\.[^/.]+$/, '')}.mp3`;

            // Create video track (ready immediately, for playback)
            // ✅ FIXED: No longer hidden - users can see and select video track
            tracks.push({
              id: videoTrackId,
              name: result.file.originalName,
              type: 'video',
              url: result.file.path,
              duration: 0,
              status: 'ready',
            });

            // Create audio track (processing, for editing)
            tracks.push({
              id: audioTrackId,
              name: audioFileName,
              type: 'audio',
              url: '', // Will be set by background job
              duration: 0, // Will be set by background job
              status: 'processing',
            });
          } else if (result.file.type === 'audio') {
            // For audio files, create track with "ready" status immediately
            const audioTrackId = uuidv4();
            tracks.push({
              id: audioTrackId,
              name: result.file.originalName,
              type: 'audio',
              url: result.file.path,
              duration: 0,
              status: 'ready',
            });
          } else {
            // For other files (images), create video track
            tracks.push({
              id: uuidv4(),
              name: result.file.originalName,
              type: 'video',
              url: result.file.path,
              duration: 0,
              status: 'ready',
            });
          }

          // Create recording for each file
          const recording = new Recording({
            projectId,
            name: result.file.originalName,
            duration: 0,
            tracks,
            status: 'ready',
          });

          await recording.save();

          // Add recording to project
          project.recordings.push(recording._id as any);

          // If it's a video file, queue background job for audio extraction
          if (result.file.type === 'video') {
            const videoTrack = tracks[0]; // Video track (for player)
            const audioTrack = tracks[1]; // Audio track (for editing)
            const videoFilePath = path.join(process.cwd(), 'uploads', videoTrack.url);

            await audioExtractionQueue.add({
              recordingId: String(recording._id),
              videoFilePath,
              recordingName: result.file.originalName,
              trackId: audioTrack.id,
            });

            console.log('🎬 Audio extraction job queued (multiple upload):', {
              recordingId: String(recording._id),
              videoTrackId: videoTrack.id,
              audioTrackId: audioTrack.id,
            });
          }

          // If it's an audio file, queue waveform generation
          if (result.file.type === 'audio') {
            const audioFilePath = path.join(process.cwd(), 'uploads', result.file.path);
            const audioTrack = tracks.find((t: any) => t.type === 'audio');

            if (audioTrack) {
              const job = await waveformQueue.add({
                recordingId: String(recording._id),
                trackId: audioTrack.id,
                audioFilePath,
              });

              // Get queue position
              const waitingJobs = await waveformQueue.getWaiting();
              const queuePosition = waitingJobs.findIndex((j: any) => j.id === job.id) + 1;

              console.log('🎵 Waveform generation job queued (multiple upload):', {
                recordingId: String(recording._id),
                trackId: audioTrack.id,
                jobId: job.id,
                queuePosition: queuePosition > 0 ? queuePosition : 'processing',
              });

              // Emit initial queue position to frontend
              const { getIO } = await import('../services/socketService');
              const io = getIO();
              if (queuePosition > 0) {
                io.emit('queue-position-update', {
                  recordingId: String(recording._id),
                  trackId: audioTrack.id,
                  position: queuePosition,
                  queueType: 'waveform',
                  status: `Waveform generation queued - Position #${queuePosition}`,
                });
              }
            }
          }

          uploadedRecordings.push({
            id: recording._id,
            name: recording.name,
            file: result.file,
          });
        }
      }

      // Save project with all new recordings
      await project.save();

      res.json({
        success: true,
        message: `${uploadedRecordings.length} file(s) uploaded successfully`,
        recordings: uploadedRecordings,
      });
    } catch (error: any) {
      console.error('Error uploading files:', error);
      res.status(500).json({ error: 'Failed to upload files' });
    }
  }

  /**
   * Delete uploaded file
   * DELETE /api/upload/:trackId
   *
   * Requires authentication middleware
   */
  async deleteFile(req: Request, res: Response): Promise<void> {
    try {
      const userId = (req as any).user?.userId;
      const { trackId } = req.params;

      if (!userId) {
        res.status(401).json({ error: 'Unauthorized' });
        return;
      }

      // Find the recording with this track
      const recording = await Recording.findOne({ 'tracks.id': trackId });

      if (!recording) {
        res.status(404).json({ error: 'File not found' });
        return;
      }

      // Find the track
      const track = recording.tracks.find((t: any) => t.id === trackId);

      if (!track) {
        res.status(404).json({ error: 'Track not found' });
        return;
      }

      // Delete the file from disk
      const deleted = await deleteUploadedFile(track.url);

      if (deleted) {
        // Remove track from recording
        recording.tracks = recording.tracks.filter((t: any) => t.id !== trackId);

        // If no tracks left, delete the recording
        if (recording.tracks.length === 0) {
          await Recording.findByIdAndDelete(recording._id);
        } else {
          await recording.save();
        }

        res.json({
          success: true,
          message: 'File deleted successfully',
        });
      } else {
        res.status(500).json({ error: 'Failed to delete file' });
      }
    } catch (error: any) {
      console.error('Error deleting file:', error);
      res.status(500).json({ error: 'Failed to delete file' });
    }
  }

  /**
   * Get file info
   * GET /api/upload/:trackId/info
   *
   * Requires authentication middleware
   */
  async getFileInfo(req: Request, res: Response): Promise<void> {
    try {
      const userId = (req as any).user?.userId;
      const { trackId } = req.params;

      if (!userId) {
        res.status(401).json({ error: 'Unauthorized' });
        return;
      }

      // Find the recording with this track
      const recording = await Recording.findOne({ 'tracks.id': trackId });

      if (!recording) {
        res.status(404).json({ error: 'File not found' });
        return;
      }

      // Find the track
      const track = recording.tracks.find((t: any) => t.id === trackId);

      if (!track) {
        res.status(404).json({ error: 'Track not found' });
        return;
      }

      // Get file info from disk
      const fileInfo = await getUploadedFileInfo(track.url);

      res.json({
        success: true,
        file: {
          id: track.id,
          name: track.name,
          type: track.type,
          url: track.url,
          exists: fileInfo.exists,
          size: fileInfo.size,
        },
      });
    } catch (error: any) {
      console.error('Error getting file info:', error);
      res.status(500).json({ error: 'Failed to get file info' });
    }
  }

  /**
   * Download track file
   * GET /api/upload/download/:trackId
   *
   * Requires authentication middleware
   */
  async downloadTrack(req: Request, res: Response): Promise<void> {
    try {
      const userId = (req as any).user?.userId;
      const { trackId } = req.params;

      if (!userId) {
        res.status(401).json({ error: 'Unauthorized' });
        return;
      }

      // Find the recording with this track
      const recording = await Recording.findOne({ 'tracks.id': trackId });

      if (!recording) {
        res.status(404).json({ error: 'Track not found' });
        return;
      }

      // Find the track
      const track = recording.tracks.find((t: any) => t.id === trackId);

      if (!track) {
        res.status(404).json({ error: 'Track not found' });
        return;
      }

      // Get the file path
      const filePath = path.join(process.cwd(), track.url);

      // Check if file exists
      const fs = require('fs');
      if (!fs.existsSync(filePath)) {
        res.status(404).json({ error: 'File not found on disk' });
        return;
      }

      // Set headers for download
      const fileName = track.name || path.basename(filePath);
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
      res.setHeader('Content-Type', 'application/octet-stream');

      // Stream the file
      const fileStream = fs.createReadStream(filePath);
      fileStream.pipe(res);
    } catch (error: any) {
      console.error('Error downloading track:', error);
      res.status(500).json({ error: 'Failed to download track' });
    }
  }

  /**
   * Health check
   * GET /api/upload/health
   */
  health(req: Request, res: Response): void {
    res.json({
      status: 'ok',
      service: 'upload',
      timestamp: new Date().toISOString(),
    });
  }
}

// Export singleton instance
export const uploadController = new UploadController();
