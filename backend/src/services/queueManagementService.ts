import type { Job } from 'bull';
import { transcriptionQueue } from '../queues/transcriptionQueue';
import { audioTranslationQueue } from '../queues/audioTranslationQueue';
import { audioExtractionQueue } from '../queues/audioExtractionQueue';
import { waveformQueue } from '../queues/waveformQueue';
import { logger } from '../utils/logger';
import type { TranscriptionJob, AudioTranslationJob, WaveformJob } from '../types/jobs';
import { emitToRecordingOwner } from './ownerEmit';

export class QueueManagementService {
  static async getTranscriptionQueuePosition(recordingId: string): Promise<number | null> {
    try {
      const waitingJobs = await transcriptionQueue.getWaiting();
      const jobIndex = waitingJobs.findIndex((job: Job<TranscriptionJob>) => job.data.recordingId === recordingId);
      return jobIndex >= 0 ? jobIndex + 1 : null;
    } catch (error) {
      logger.error('Error getting transcription queue position:', error as Error);
      return null;
    }
  }

  static async getTranslationQueuePosition(trackId: string): Promise<number | null> {
    try {
      const waitingJobs = await audioTranslationQueue.getWaiting();
      const jobIndex = waitingJobs.findIndex((job: Job<AudioTranslationJob>) => job.data.trackId === trackId);
      return jobIndex >= 0 ? jobIndex + 1 : null;
    } catch (error) {
      logger.error('Error getting translation queue position:', error as Error);
      return null;
    }
  }

  static async getWaveformQueuePosition(trackId: string): Promise<number | null> {
    try {
      const waitingJobs = await waveformQueue.getWaiting();
      const jobIndex = waitingJobs.findIndex((job: Job<WaveformJob>) => job.data.trackId === trackId);
      return jobIndex >= 0 ? jobIndex + 1 : null;
    } catch (error) {
      logger.error('Error getting waveform queue position:', error as Error);
      return null;
    }
  }

  static async cancelTranscriptionJobs(recordingId: string): Promise<void> {
    try {
      const [waiting, active, delayed] = await Promise.all([
        transcriptionQueue.getWaiting(),
        transcriptionQueue.getActive(),
        transcriptionQueue.getDelayed(),
      ]);

      let cancelledCount = 0;
      let hadActiveJob = false;

      for (const job of [...waiting, ...active, ...delayed]) {
        if (job.data.recordingId !== recordingId) continue;

        const jobState = await job.getState();
        if (jobState === 'active') {
          await job.moveToFailed({ message: 'Recording deleted while processing' }, true);
          hadActiveJob = true;
        } else {
          await job.remove();
        }
        cancelledCount++;
      }

      if (cancelledCount > 0) {
        emitToRecordingOwner('transcription-cancelled', {
          recordingId,
          message: hadActiveJob
            ? 'Transcription stopped - Recording was deleted'
            : 'Transcription cancelled due to recording deletion',
          wasProcessing: hadActiveJob,
        });
      }
    } catch (error) {
      logger.error(`Error cancelling transcription jobs for ${recordingId}`, error as Error);
    }
  }

  static async cancelExtractionJobs(recordingId: string): Promise<void> {
    try {
      const [waiting, active, delayed] = await Promise.all([
        audioExtractionQueue.getWaiting(),
        audioExtractionQueue.getActive(),
        audioExtractionQueue.getDelayed(),
      ]);

      for (const job of [...waiting, ...active, ...delayed]) {
        if (job.data.recordingId !== recordingId) continue;

        const jobState = await job.getState();
        if (jobState === 'active') {
          await job.moveToFailed({ message: 'Recording deleted while processing' }, true);
        } else {
          await job.remove();
        }
      }
    } catch (error) {
      logger.error(`Error cancelling extraction jobs for ${recordingId}`, error as Error);
    }
  }

  static async cancelWaveformJobs(recordingId: string): Promise<void> {
    try {
      const [waiting, active, delayed] = await Promise.all([
        waveformQueue.getWaiting(),
        waveformQueue.getActive(),
        waveformQueue.getDelayed(),
      ]);

      let cancelledCount = 0;
      let hadActiveJob = false;

      for (const job of [...waiting, ...active, ...delayed]) {
        if (job.data.recordingId !== recordingId) continue;

        const jobState = await job.getState();
        let queuePosition: number | null = null;
        if (jobState === 'waiting') {
          const waitingIndex = waiting.findIndex((j: Job<WaveformJob>) => j.id === job.id);
          queuePosition = waitingIndex >= 0 ? waitingIndex + 1 : null;
        }

        if (jobState === 'active') {
          await job.moveToFailed({ message: 'Recording deleted while processing' }, true);
          hadActiveJob = true;
        } else {
          await job.remove();
        }
        cancelledCount++;

        emitToRecordingOwner('waveform-cancelled', {
          recordingId,
          trackId: job.data.trackId,
          message: hadActiveJob
            ? 'Waveform generation stopped - Recording was deleted'
            : 'Waveform generation cancelled due to recording deletion',
          wasProcessing: jobState === 'active',
          queuePosition,
        });
      }

      if (cancelledCount > 0) {
        await this.broadcastQueuePositions();
      }
    } catch (error) {
      logger.error(`Error cancelling waveform jobs for ${recordingId}`, error as Error);
    }
  }

  static async cancelTranslationJobs(recordingId: string): Promise<void> {
    try {
      const [waiting, active, delayed] = await Promise.all([
        audioTranslationQueue.getWaiting(),
        audioTranslationQueue.getActive(),
        audioTranslationQueue.getDelayed(),
      ]);

      let cancelledCount = 0;
      let hadActiveJob = false;

      for (const job of [...waiting, ...active, ...delayed]) {
        if (job.data.recordingId !== recordingId) continue;

        const jobState = await job.getState();
        if (jobState === 'active') {
          await job.moveToFailed({ message: 'Recording deleted while processing' }, true);
          hadActiveJob = true;
        } else {
          await job.remove();
        }
        cancelledCount++;
      }

      if (cancelledCount > 0) {
        emitToRecordingOwner('translation-cancelled', {
          recordingId,
          message: hadActiveJob
            ? 'Translation stopped - Recording was deleted'
            : 'Translation cancelled due to recording deletion',
          wasProcessing: hadActiveJob,
        });
      }
    } catch (error) {
      logger.error(`Error cancelling translation jobs for ${recordingId}`, error as Error);
    }
  }

  static async cancelTranslationJobByTrack(recordingId: string, trackId: string): Promise<void> {
    try {
      const [waiting, active, delayed] = await Promise.all([
        audioTranslationQueue.getWaiting(),
        audioTranslationQueue.getActive(),
        audioTranslationQueue.getDelayed(),
      ]);

      for (const job of [...waiting, ...active, ...delayed]) {
        if (job.data.trackId !== trackId) continue;

        await job.remove();
        emitToRecordingOwner('translation-cancelled', { recordingId, trackId, message: 'Translation cancelled' });
        return;
      }
    } catch (error) {
      logger.error(`Error cancelling translation job for track ${trackId}`, error as Error);
    }
  }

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

      const [transcriptionJobs, translationJobs, waveformJobs] = await Promise.all([
        transcriptionQueue.getWaiting(),
        audioTranslationQueue.getWaiting(),
        waveformQueue.getWaiting(),
      ]);

      transcriptionJobs.forEach((job: Job<TranscriptionJob>, index: number) => {
        positions.push({ recordingId: job.data.recordingId, position: index + 1, queueType: 'transcription' });
      });

      translationJobs.forEach((job: Job<AudioTranslationJob>, index: number) => {
        positions.push({ recordingId: job.data.recordingId, trackId: job.data.trackId, position: index + 1, queueType: 'translation' });
      });

      waveformJobs.forEach((job: Job<WaveformJob>, index: number) => {
        positions.push({ recordingId: job.data.recordingId, trackId: job.data.trackId, position: index + 1, queueType: 'waveform' });
      });

      return positions;
    } catch (error) {
      logger.error('Error getting all queue positions:', error as Error);
      return [];
    }
  }

  static async broadcastQueuePositions(): Promise<void> {
    try {

      const [transcriptionJobs, translationJobs, waveformJobs] = await Promise.all([
        transcriptionQueue.getWaiting(),
        audioTranslationQueue.getWaiting(),
        waveformQueue.getWaiting(),
      ]);

      transcriptionJobs.forEach((job: Job<TranscriptionJob>, index: number) => {
        const position = index + 1;
        emitToRecordingOwner('queue-position-update', {
          recordingId: job.data.recordingId,
          position,
          queueType: 'transcription',
          status: `Queued - Position #${position}`,
        });
      });

      translationJobs.forEach((job: Job<AudioTranslationJob>, index: number) => {
        const position = index + 1;
        emitToRecordingOwner('queue-position-update', {
          recordingId: job.data.recordingId,
          trackId: job.data.trackId,
          position,
          queueType: 'translation',
          status: `Queued - Position #${position}`,
        });
      });

      waveformJobs.forEach((job: Job<WaveformJob>, index: number) => {
        const position = index + 1;
        emitToRecordingOwner('queue-position-update', {
          recordingId: job.data.recordingId,
          trackId: job.data.trackId,
          position,
          queueType: 'waveform',
          status: `Queued - Position #${position}`,
        });
      });
    } catch (error) {
      logger.error('Error broadcasting queue positions:', error as Error);
    }
  }
}
