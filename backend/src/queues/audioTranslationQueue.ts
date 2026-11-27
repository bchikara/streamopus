import Queue, { Job } from 'bull';
import path from 'path';
import { Recording } from '../models/Project';
import { Transcript } from '../models/Transcript';
import { TranslationService } from '../services/translationService';
import { generateAIVoice } from '../services/aiVoiceService';
import { addTranscriptionJob, transcriptionQueue } from './transcriptionQueue';
import { WaveformService } from '../services/waveformService';
import { logger } from '../utils/logger';

import type { AudioTranslationJob } from '../types/jobs';
import { emitToRecordingOwner } from '../services/ownerEmit';
import { monitorQueue } from '../services/monitoring/jobs';

export type { AudioTranslationJob } from '../types/jobs';

const REDIS_HOST = process.env.REDIS_HOST || 'localhost';
const REDIS_PORT = parseInt(process.env.REDIS_PORT || '6379');
const TRANSCRIPTION_TIMEOUT_MS = 15 * 60 * 1000;

const LANGUAGE_NAMES: Record<string, string> = {
  en: 'English', es: 'Spanish', fr: 'French', de: 'German',
  it: 'Italian', pt: 'Portuguese', ru: 'Russian', ja: 'Japanese',
  ko: 'Korean', zh: 'Chinese', ar: 'Arabic', hi: 'Hindi',
};

export const audioTranslationQueue = new Queue<AudioTranslationJob>('audio-translation', {
  redis: { host: REDIS_HOST, port: REDIS_PORT },
});
const watch = monitorQueue(audioTranslationQueue);

audioTranslationQueue.process(watch(async (job) => {
  const { recordingId, targetLanguage, voiceId, trackId } = job.data;

  const emitProgress = (progress: number, status: string) =>
    emitToRecordingOwner('translation-progress', { recordingId, trackId, progress, status });

  logger.info('Audio translation started', { jobId: job.id, recordingId, targetLanguage });

  try {
    emitProgress(5, 'Checking for existing transcript...');

    let recording = await Recording.findById(recordingId);
    if (!recording) throw new Error('Recording not found');

    if (!recording.transcript?.fullText) {
      emitProgress(10, 'Generating transcript (this may take several minutes)...');

      const audioTrack = recording.tracks.find((t) => t.type === 'audio' && !t.hidden);
      if (!audioTrack?.url) throw new Error('No audio track found for transcription');

      const audioFilePath = path.join(process.cwd(), audioTrack.url);
      recording.transcriptStatus = 'processing';
      await recording.save();

      const transcriptionJob = await addTranscriptionJob(recordingId, audioFilePath);

      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => {
          cleanup();
          reject(new Error('Transcript generation timed out after 15 minutes.'));
        }, TRANSCRIPTION_TIMEOUT_MS);

        const onComplete = async (completedJob: Job) => {
          if (completedJob.id === transcriptionJob.id) { cleanup(); resolve(); }
        };

        const onFailed = (failedJob: Job, error: Error) => {
          if (failedJob.id === transcriptionJob.id) {
            cleanup();
            reject(new Error(`Transcript generation failed: ${error.message}`));
          }
        };

        const onProgress = (progressJob: Job, progress: number) => {
          if (progressJob.id === transcriptionJob.id) {
            const translationProgress = Math.min(10 + Math.floor(progress * 0.3), 40);
            emitProgress(translationProgress, `Generating transcript... ${progress}%`);
          }
        };

        const cleanup = () => {
          clearTimeout(timeout);
          transcriptionQueue.off('completed', onComplete);
          transcriptionQueue.off('failed', onFailed);
          transcriptionQueue.off('progress', onProgress);
        };

        transcriptionQueue.on('completed', onComplete);
        transcriptionQueue.on('failed', onFailed);
        transcriptionQueue.on('progress', onProgress);
      });

      recording = await Recording.findById(recordingId);
      if (!recording?.transcript?.fullText) throw new Error('Transcript not available after completion');

      emitProgress(40, 'Transcript generated! Preparing translation...');
    } else {
      emitProgress(40, 'Transcript found! Preparing translation...');
    }

    const sourceLanguage = recording!.transcript.language;

    if (!recording!.transcriptId) throw new Error('Transcript ID not found in recording');

    const transcriptDoc = await Transcript.findById(recording!.transcriptId);
    if (!transcriptDoc) throw new Error('Transcript document not found');

    emitProgress(45, 'Checking for cached translation...');

    let translatedText: string;
    const existingTranslation = transcriptDoc.translations?.find(
      (t) => t.language === targetLanguage
    );

    if (existingTranslation) {
      translatedText = existingTranslation.fullText;
      emitProgress(60, 'Translation found in cache! Generating audio...');
    } else {
      emitProgress(50, `Translating to ${LANGUAGE_NAMES[targetLanguage] || targetLanguage}...`);

      logger.info('Translating transcript', {
        sourceLanguage, targetLanguage,
        textLength: recording!.transcript.fullText.length,
      });

      translatedText = await TranslationService.translateText(
        recording!.transcript.fullText,
        targetLanguage,
        sourceLanguage
      );

      transcriptDoc.translations.push({
        language: targetLanguage,
        fullText: translatedText,
        translatedAt: new Date(),
        audioTrackId: trackId,
      });
      await transcriptDoc.save();

      emitProgress(60, 'Translation complete! Generating audio...');
    }

    emitProgress(70, `Generating audio with ${voiceId} voice...`);

    const audioResult = await generateAIVoice({
      text: translatedText,
      voiceId,
      projectId: String(recording!.projectId),
      speed: 1.0,
      language: targetLanguage,
    });

    if (!audioResult.success || !audioResult.audioUrl) {
      throw new Error(`TTS generation failed: ${audioResult.message || 'Unknown error'}`);
    }

    logger.info('Audio generated for translation', {
      recordingId, audioUrl: audioResult.audioUrl, duration: audioResult.duration,
    });

    emitProgress(90, 'Audio generated! Generating waveform...');

    let waveformData: number[] | undefined;
    try {
      const audioFilePath = path.join(process.cwd(), audioResult.audioUrl);
      waveformData = await WaveformService.generateWaveform(audioFilePath);
    } catch (error) {
      logger.warn('Waveform generation skipped for translated audio', { error: (error as Error).message });
    }

    emitProgress(95, 'Finalizing...');

    const languageName = LANGUAGE_NAMES[targetLanguage] || targetLanguage.toUpperCase();
    const recordingBaseName = recording!.name.replace(/\.[^/.]+$/, '');
    const trackName = `${recordingBaseName}_${languageName}.mp3`;

    const updatedRecording = await Recording.findById(recordingId);
    if (updatedRecording) {
      const track = updatedRecording.tracks.find((t) => t.id === trackId);
      if (track) {
        track.url = audioResult.audioUrl;
        track.duration = audioResult.duration || 0;
        track.name = trackName;
        track.status = 'ready';
        track.waveformData = waveformData;
        await updatedRecording.save();

        emitToRecordingOwner('translation-complete', {
          recordingId,
          trackId,
          track: {
            id: trackId, name: trackName, type: 'audio',
            url: audioResult.audioUrl, duration: audioResult.duration || 0,
            status: 'ready', hidden: false, waveformData,
          },
        });

        emitProgress(100, 'Translation complete!');
        logger.info('Audio translation completed', { jobId: job.id, recordingId, trackId });
      }
    }

    return { success: true, audioUrl: audioResult.audioUrl };
  } catch (error) {
    logger.error('Audio translation failed', { jobId: job.id, recordingId, error: (error as Error).message });

    const errorMsg = (error as Error).message;
    let errorType = 'unknown';
    let userMessage = errorMsg;

    if (errorMsg.includes('Transcript') || errorMsg.includes('transcript')) {
      errorType = 'transcript_generation';
      userMessage = 'Failed to generate transcript. Please try again or check audio quality.';
    } else if (errorMsg.includes('translation') || errorMsg.includes('translate')) {
      errorType = 'translation_service';
      userMessage = 'Translation service failed. Please try again later.';
    } else if (errorMsg.includes('audio') || errorMsg.includes('TTS')) {
      errorType = 'audio_generation';
      userMessage = 'Failed to generate translated audio. Please try again.';
    } else if (errorMsg.includes('timeout') || errorMsg.includes('timed out')) {
      errorType = 'timeout';
      userMessage = 'Translation timed out. This recording may be too long.';
    }

    const rec = await Recording.findById(recordingId);
    if (rec) {
      const track = rec.tracks.find((t) => t.id === trackId);
      if (track) {
        track.status = 'error';
        await rec.save();
        emitToRecordingOwner('translation-error', { recordingId, trackId, error: userMessage, errorType });
      }
    }

    throw error;
  }
}));

audioTranslationQueue.on('completed', async (job) => {
  logger.debug('Translation job completed', { jobId: job.id });
  const { QueueManagementService } = await import('../services/queueManagementService');
  await QueueManagementService.broadcastQueuePositions();
});

audioTranslationQueue.on('failed', async (job, err) => {
  logger.error('Translation job failed', { jobId: job?.id, error: err.message });
  const { QueueManagementService } = await import('../services/queueManagementService');
  await QueueManagementService.broadcastQueuePositions();
});

audioTranslationQueue.on('stalled', (job) => {
  logger.warn('Translation job stalled', { jobId: job.id });
});

audioTranslationQueue.on('active', async (job) => {
  logger.debug('Translation job started', { jobId: job.id });
  const { QueueManagementService } = await import('../services/queueManagementService');
  await QueueManagementService.broadcastQueuePositions();
});

audioTranslationQueue.on('error', (error) => {
  logger.error('Translation queue error', error as Error);
});

logger.info('Audio translation queue initialized');
