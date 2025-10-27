import { transcriptionQueue } from '../queues/transcriptionQueue';
import { audioTranslationQueue } from '../queues/audioTranslationQueue';
import { audioExtractionQueue } from '../queues/audioExtractionQueue';
import { waveformQueue } from '../queues/waveformQueue';
import { getIO } from './socketService';

/**
 * Queue Management Service
 * Handles queue position tracking, job cancellation, and status updates
 */
export class QueueManagementService {
  /**
   * Get position of a transcription job in the queue
   * @param recordingId - The recording ID
   * @returns Queue position (1-indexed) or null if not found/processing
   */
  static async getTranscriptionQueuePosition(recordingId: string): Promise<number | null> {
    try {
      // Get waiting jobs (not yet processing)
      const waitingJobs = await transcriptionQueue.getWaiting();

      // Find the job with matching recordingId
      const jobIndex = waitingJobs.findIndex(
        (job: any) => job.data.recordingId === recordingId
      );

      // Return 1-indexed position, or null if not found
      return jobIndex >= 0 ? jobIndex + 1 : null;
    } catch (error) {
      console.error('Error getting transcription queue position:', error);
      return null;
    }
  }

  /**
   * Get position of a translation job in the queue
   * @param trackId - The track ID
   * @returns Queue position (1-indexed) or null if not found/processing
   */
  static async getTranslationQueuePosition(trackId: string): Promise<number | null> {
    try {
      const waitingJobs = await audioTranslationQueue.getWaiting();

      const jobIndex = waitingJobs.findIndex(
        (job: any) => job.data.trackId === trackId
      );

      return jobIndex >= 0 ? jobIndex + 1 : null;
    } catch (error) {
      console.error('Error getting translation queue position:', error);
      return null;
    }
  }

  /**
   * Get position of a waveform generation job in the queue
   * @param trackId - The track ID
   * @returns Queue position (1-indexed) or null if not found/processing
   */
  static async getWaveformQueuePosition(trackId: string): Promise<number | null> {
    try {
      const waitingJobs = await waveformQueue.getWaiting();

      const jobIndex = waitingJobs.findIndex(
        (job: any) => job.data.trackId === trackId
      );

      return jobIndex >= 0 ? jobIndex + 1 : null;
    } catch (error) {
      console.error('Error getting waveform queue position:', error);
      return null;
    }
  }

  /**
   * Cancel all transcription jobs for a recording
   * @param recordingId - The recording ID
   */
  static async cancelTranscriptionJobs(recordingId: string): Promise<void> {
    try {
      console.log(`🗑️  Cancelling transcription jobs for recording ${recordingId}...`);

      // Get all jobs (waiting, active, delayed)
      const [waiting, active, delayed] = await Promise.all([
        transcriptionQueue.getWaiting(),
        transcriptionQueue.getActive(),
        transcriptionQueue.getDelayed(),
      ]);

      const allJobs = [...waiting, ...active, ...delayed];

      // Find and cancel jobs matching this recordingId
      let cancelledCount = 0;
      let hadActiveJob = false;

      for (const job of allJobs) {
        if (job.data.recordingId === recordingId) {
          const jobState = await job.getState();

          if (jobState === 'active') {
            // For active jobs, we need to fail them to stop processing
            console.log(`   ⚠️  Stopping active transcription job ${job.id}...`);
            await job.moveToFailed(
              { message: 'Recording deleted while processing' },
              true // ignoreLock - allows us to fail even if processing
            );
            hadActiveJob = true;
          } else {
            // For waiting/delayed jobs, just remove them
            await job.remove();
          }

          cancelledCount++;
          console.log(`   ✅ Cancelled ${jobState} job ${job.id}`);
        }
      }

      if (cancelledCount > 0) {
        console.log(`✅ Cancelled ${cancelledCount} transcription job(s) for recording ${recordingId}`);

        // Emit WebSocket event to notify frontend
        const io = getIO();
        io.emit('transcription-cancelled', {
          recordingId,
          message: hadActiveJob
            ? 'Transcription stopped - Recording was deleted'
            : 'Transcription cancelled due to recording deletion',
          wasProcessing: hadActiveJob,
        });
      } else {
        console.log(`ℹ️  No active transcription jobs found for recording ${recordingId}`);
      }
    } catch (error) {
      console.error(`❌ Error cancelling transcription jobs for ${recordingId}:`, error);
    }
  }

  /**
   * Cancel all audio extraction jobs for a recording
   * @param recordingId - The recording ID
   */
  static async cancelExtractionJobs(recordingId: string): Promise<void> {
    try {
      console.log(`🗑️  Cancelling extraction jobs for recording ${recordingId}...`);

      const [waiting, active, delayed] = await Promise.all([
        audioExtractionQueue.getWaiting(),
        audioExtractionQueue.getActive(),
        audioExtractionQueue.getDelayed(),
      ]);

      const allJobs = [...waiting, ...active, ...delayed];
      let cancelledCount = 0;

      for (const job of allJobs) {
        if (job.data.recordingId === recordingId) {
          const jobState = await job.getState();

          if (jobState === 'active') {
            await job.moveToFailed(
              { message: 'Recording deleted while processing' },
              true
            );
          } else {
            await job.remove();
          }

          cancelledCount++;
          console.log(`   ✅ Cancelled ${jobState} extraction job ${job.id}`);
        }
      }

      if (cancelledCount > 0) {
        console.log(`✅ Cancelled ${cancelledCount} extraction job(s) for recording ${recordingId}`);
      } else {
        console.log(`ℹ️  No active extraction jobs found for recording ${recordingId}`);
      }
    } catch (error) {
      console.error(`❌ Error cancelling extraction jobs for ${recordingId}:`, error);
    }
  }

  /**
   * Cancel all waveform generation jobs for a recording
   * @param recordingId - The recording ID
   */
  static async cancelWaveformJobs(recordingId: string): Promise<void> {
    try {
      console.log(`🗑️  Cancelling waveform jobs for recording ${recordingId}...`);

      const [waiting, active, delayed] = await Promise.all([
        waveformQueue.getWaiting(),
        waveformQueue.getActive(),
        waveformQueue.getDelayed(),
      ]);

      const allJobs = [...waiting, ...active, ...delayed];
      let cancelledCount = 0;
      let hadActiveJob = false;

      for (const job of allJobs) {
        if (job.data.recordingId === recordingId) {
          const jobState = await job.getState();

          // Get queue position before removal (if in waiting state)
          let queuePosition: number | null = null;
          if (jobState === 'waiting') {
            const waitingIndex = waiting.findIndex(j => j.id === job.id);
            queuePosition = waitingIndex >= 0 ? waitingIndex + 1 : null;
          }

          if (jobState === 'active') {
            // For active jobs, we need to fail them to stop processing
            console.log(`   ⚠️  Stopping active waveform job ${job.id}...`);
            await job.moveToFailed(
              { message: 'Recording deleted while processing' },
              true // ignoreLock - allows us to fail even if processing
            );
            hadActiveJob = true;
          } else {
            // For waiting/delayed jobs, just remove them
            await job.remove();
          }

          cancelledCount++;
          const positionInfo = queuePosition ? ` (was at position #${queuePosition})` : '';
          console.log(`   ✅ Cancelled ${jobState} waveform job ${job.id}${positionInfo}`);

          // Emit WebSocket event to notify frontend
          const io = getIO();
          io.emit('waveform-cancelled', {
            recordingId,
            trackId: job.data.trackId,
            message: hadActiveJob
              ? 'Waveform generation stopped - Recording was deleted'
              : 'Waveform generation cancelled due to recording deletion',
            wasProcessing: jobState === 'active',
            queuePosition,
          });
        }
      }

      if (cancelledCount > 0) {
        console.log(`✅ Cancelled ${cancelledCount} waveform job(s) for recording ${recordingId}`);

        // Broadcast updated queue positions to remaining jobs
        await this.broadcastQueuePositions();
      } else {
        console.log(`ℹ️  No active waveform jobs found for recording ${recordingId}`);
      }
    } catch (error) {
      console.error(`❌ Error cancelling waveform jobs for ${recordingId}:`, error);
    }
  }

  /**
   * Cancel all translation jobs for a recording
   * @param recordingId - The recording ID
   */
  static async cancelTranslationJobs(recordingId: string): Promise<void> {
    try {
      console.log(`🗑️  Cancelling translation jobs for recording ${recordingId}...`);

      const [waiting, active, delayed] = await Promise.all([
        audioTranslationQueue.getWaiting(),
        audioTranslationQueue.getActive(),
        audioTranslationQueue.getDelayed(),
      ]);

      const allJobs = [...waiting, ...active, ...delayed];

      let cancelledCount = 0;
      let hadActiveJob = false;

      for (const job of allJobs) {
        if (job.data.recordingId === recordingId) {
          const jobState = await job.getState();

          if (jobState === 'active') {
            // For active jobs, we need to fail them to stop processing
            console.log(`   ⚠️  Stopping active translation job ${job.id}...`);
            await job.moveToFailed(
              { message: 'Recording deleted while processing' },
              true // ignoreLock
            );
            hadActiveJob = true;
          } else {
            // For waiting/delayed jobs, just remove them
            await job.remove();
          }

          cancelledCount++;
          console.log(`   ✅ Cancelled ${jobState} job ${job.id} (track: ${job.data.trackId})`);
        }
      }

      if (cancelledCount > 0) {
        console.log(`✅ Cancelled ${cancelledCount} translation job(s) for recording ${recordingId}`);

        const io = getIO();
        io.emit('translation-cancelled', {
          recordingId,
          message: hadActiveJob
            ? 'Translation stopped - Recording was deleted'
            : 'Translation cancelled due to recording deletion',
          wasProcessing: hadActiveJob,
        });
      } else {
        console.log(`ℹ️  No active translation jobs found for recording ${recordingId}`);
      }
    } catch (error) {
      console.error(`❌ Error cancelling translation jobs for ${recordingId}:`, error);
    }
  }

  /**
   * Cancel a specific translation job by trackId
   * @param recordingId - The recording ID
   * @param trackId - The track ID
   */
  static async cancelTranslationJobByTrack(recordingId: string, trackId: string): Promise<void> {
    try {
      console.log(`🗑️  Cancelling translation job for track ${trackId}...`);

      const [waiting, active, delayed] = await Promise.all([
        audioTranslationQueue.getWaiting(),
        audioTranslationQueue.getActive(),
        audioTranslationQueue.getDelayed(),
      ]);

      const allJobs = [...waiting, ...active, ...delayed];

      for (const job of allJobs) {
        if (job.data.trackId === trackId) {
          await job.remove();
          console.log(`   ✅ Cancelled translation job ${job.id}`);

          const io = getIO();
          io.emit('translation-cancelled', {
            recordingId,
            trackId,
            message: 'Translation cancelled',
          });
          return;
        }
      }

      console.log(`ℹ️  No translation job found for track ${trackId}`);
    } catch (error) {
      console.error(`❌ Error cancelling translation job for track ${trackId}:`, error);
    }
  }

  /**
   * Get all current queue positions
   * Returns positions for transcription, translation, and waveform queues
   */
  static async getAllQueuePositions(): Promise<Array<{
    recordingId?: string;
    trackId?: string;
    position: number;
    queueType: 'transcription' | 'translation' | 'waveform';
  }>> {
    try {
      const positions: Array<{
        recordingId?: string;
        trackId?: string;
        position: number;
        queueType: 'transcription' | 'translation' | 'waveform';
      }> = [];

      // Get all waiting transcription jobs
      const transcriptionJobs = await transcriptionQueue.getWaiting();
      transcriptionJobs.forEach((job: any, index: number) => {
        positions.push({
          recordingId: job.data.recordingId,
          position: index + 1,
          queueType: 'transcription',
        });
      });

      // Get all waiting translation jobs
      const translationJobs = await audioTranslationQueue.getWaiting();
      translationJobs.forEach((job: any, index: number) => {
        positions.push({
          recordingId: job.data.recordingId,
          trackId: job.data.trackId,
          position: index + 1,
          queueType: 'translation',
        });
      });

      // Get all waiting waveform jobs
      const waveformJobs = await waveformQueue.getWaiting();
      waveformJobs.forEach((job: any, index: number) => {
        positions.push({
          recordingId: job.data.recordingId,
          trackId: job.data.trackId,
          position: index + 1,
          queueType: 'waveform',
        });
      });

      return positions;
    } catch (error) {
      console.error('❌ Error getting all queue positions:', error);
      return [];
    }
  }

  /**
   * Broadcast queue position updates for all waiting jobs
   * Call this whenever a job completes or is cancelled
   */
  static async broadcastQueuePositions(): Promise<void> {
    try {
      // Get all waiting transcription jobs
      const transcriptionJobs = await transcriptionQueue.getWaiting();

      transcriptionJobs.forEach((job: any, index: number) => {
        const position = index + 1;
        const io = getIO();
        io.emit('queue-position-update', {
          recordingId: job.data.recordingId,
          position,
          queueType: 'transcription',
          status: `Queued - Position #${position}`,
        });
      });

      // Get all waiting translation jobs
      const translationJobs = await audioTranslationQueue.getWaiting();

      translationJobs.forEach((job: any, index: number) => {
        const position = index + 1;
        const io = getIO();
        io.emit('queue-position-update', {
          recordingId: job.data.recordingId,
          trackId: job.data.trackId,
          position,
          queueType: 'translation',
          status: `Queued - Position #${position}`,
        });
      });

      // Get all waiting waveform jobs
      const waveformJobs = await waveformQueue.getWaiting();

      waveformJobs.forEach((job: any, index: number) => {
        const position = index + 1;
        const io = getIO();
        io.emit('queue-position-update', {
          recordingId: job.data.recordingId,
          trackId: job.data.trackId,
          position,
          queueType: 'waveform',
          status: `Queued - Position #${position}`,
        });
      });
    } catch (error) {
      console.error('❌ Error broadcasting queue positions:', error);
    }
  }
}
