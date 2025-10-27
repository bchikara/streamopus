import Queue from 'bull';
import { v4 as uuidv4 } from 'uuid';
import path from 'path';
import { Recording } from '../models/Project';
import { Transcript } from '../models/Transcript';
import { TranslationService } from '../services/translationService';
import { generateAIVoice } from '../services/aiVoiceService';
import { addTranscriptionJob, transcriptionQueue } from './transcriptionQueue';
import { getIO } from '../services/socketService';
import { WaveformService } from '../services/waveformService';

export interface AudioTranslationJob {
  recordingId: string;
  targetLanguage: string;
  voiceId: string;
  trackId: string;
}

// Create Bull queue for audio translation
export const audioTranslationQueue = new Queue<AudioTranslationJob>('audio-translation', {
  redis: {
    host: process.env.REDIS_HOST || 'localhost',
    port: parseInt(process.env.REDIS_PORT || '6379'),
  },
});

// Language names for track naming
const languageNames: { [key: string]: string } = {
  'en': 'English',
  'es': 'Spanish',
  'fr': 'French',
  'de': 'German',
  'it': 'Italian',
  'pt': 'Portuguese',
  'ru': 'Russian',
  'ja': 'Japanese',
  'ko': 'Korean',
  'zh': 'Chinese',
  'ar': 'Arabic',
  'hi': 'Hindi',
};

// Process audio translation jobs
audioTranslationQueue.process(async (job) => {
  const { recordingId, targetLanguage, voiceId, trackId } = job.data;

  console.log('\n╔═══════════════════════════════════════════════════════════╗');
  console.log('║   🌐 AUDIO TRANSLATION QUEUE                             ║');
  console.log('╚═══════════════════════════════════════════════════════════╝');
  console.log(`📝 Recording ID: ${recordingId}`);
  console.log(`🎯 Target Language: ${targetLanguage}`);
  console.log(`🎤 Voice ID: ${voiceId}`);
  console.log(`🆔 Track ID: ${trackId}\n`);

  // Get IO instance for progress updates
  const io = getIO();

  try {
    // 1. Get recording and check transcript
    io.emit('translation-progress', {
      recordingId,
      trackId,
      progress: 5,
      status: 'Checking for existing transcript...',
    });

    let recording = await Recording.findById(recordingId);

    if (!recording) {
      throw new Error('Recording not found');
    }

    // 2. If no transcript exists, generate it first
    if (!recording.transcript || !recording.transcript.fullText) {
      console.log('\n⚠️  No transcript found. Generating transcript first...');

      io.emit('translation-progress', {
        recordingId,
        trackId,
        progress: 10,
        status: 'Generating transcript (this may take several minutes)...',
      });

      // Find audio track
      const audioTrack = recording.tracks.find((t: any) => t.type === 'audio' && !t.hidden);

      if (!audioTrack || !audioTrack.url) {
        throw new Error('No audio track found for transcription');
      }

      // Get absolute path to audio file
      const audioFilePath = path.join(process.cwd(), audioTrack.url);

      // Update status to processing
      recording.transcriptStatus = 'processing';
      await recording.save();

      // Queue transcription job
      const transcriptionJob = await addTranscriptionJob(recordingId, audioFilePath);

      console.log(`🔄 Transcription job ${transcriptionJob.id} queued. Waiting for completion...`);

      // Wait for transcript using Bull queue events (event-driven, no polling!)
      try {
        await new Promise<void>((resolve, reject) => {
          const timeout = setTimeout(() => {
            cleanup();
            reject(new Error('Transcript generation timed out after 15 minutes. Please try again later.'));
          }, 15 * 60 * 1000); // 15 minutes timeout

          const onComplete = async (completedJob: any) => {
            if (completedJob.id === transcriptionJob.id) {
              console.log('✅ Transcript generation completed via queue event!');
              cleanup();
              resolve();
            }
          };

          const onFailed = (failedJob: any, error: Error) => {
            if (failedJob.id === transcriptionJob.id) {
              console.error('❌ Transcript generation failed:', error.message);
              cleanup();
              reject(new Error(`Transcript generation failed: ${error.message}`));
            }
          };

          const onProgress = (progressJob: any, progress: number) => {
            if (progressJob.id === transcriptionJob.id) {
              // Forward transcription progress to translation progress
              const translationProgress = Math.min(10 + Math.floor(progress * 0.3), 40);
              console.log(`📊 Transcription progress: ${progress}% (Translation progress: ${translationProgress}%)`);
              io.emit('translation-progress', {
                recordingId,
                trackId,
                progress: translationProgress,
                status: `Generating transcript... ${progress}%`,
              });
            }
          };

          const cleanup = () => {
            clearTimeout(timeout);
            transcriptionQueue.off('completed', onComplete);
            transcriptionQueue.off('failed', onFailed);
            transcriptionQueue.off('progress', onProgress);
          };

          // Listen to transcription queue events
          transcriptionQueue.on('completed', onComplete);
          transcriptionQueue.on('failed', onFailed);
          transcriptionQueue.on('progress', onProgress);
        });

        // Fetch updated recording with transcript
        recording = await Recording.findById(recordingId);

        if (!recording?.transcript || !recording.transcript.fullText) {
          throw new Error('Transcript not found after completion event');
        }

        console.log('✅ Transcript available! Proceeding with translation...');
        io.emit('translation-progress', {
          recordingId,
          trackId,
          progress: 40,
          status: 'Transcript generated! Preparing translation...',
        });
      } catch (error: any) {
        throw error;
      }
    } else {
      io.emit('translation-progress', {
        recordingId,
        trackId,
        progress: 40,
        status: 'Transcript found! Preparing translation...',
      });
    }

    const sourceLanguage = recording.transcript.language;
    console.log(`📖 Source language: ${sourceLanguage}`);

    // 3. Get Transcript document
    if (!recording.transcriptId) {
      throw new Error('Transcript ID not found in recording');
    }

    const transcriptDoc = await Transcript.findById(recording.transcriptId);
    if (!transcriptDoc) {
      throw new Error('Transcript document not found');
    }

    // 4. Check if translation already exists (cache hit)
    io.emit('translation-progress', {
      recordingId,
      trackId,
      progress: 45,
      status: 'Checking for cached translation...',
    });

    let translatedText: string;
    const existingTranslation = transcriptDoc.translations?.find(
      (t: any) => t.language === targetLanguage
    );

    if (existingTranslation) {
      console.log('✅ Translation found in cache!');
      translatedText = existingTranslation.fullText;

      io.emit('translation-progress', {
        recordingId,
        trackId,
        progress: 60,
        status: 'Translation found in cache! Generating audio...',
      });
    } else {
      // 5. Translate transcript
      console.log('\n' + '='.repeat(80));
      console.log('🌐 TRANSLATING TRANSCRIPT');
      console.log('='.repeat(80));
      console.log(`📝 Source language: ${sourceLanguage}`);
      console.log(`🎯 Target language: ${targetLanguage} (${languageNames[targetLanguage] || targetLanguage})`);
      console.log(`📏 Text length: ${recording.transcript.fullText.length} characters`);
      console.log('='.repeat(80));

      io.emit('translation-progress', {
        recordingId,
        trackId,
        progress: 50,
        status: `Translating to ${languageNames[targetLanguage] || targetLanguage}...`,
      });

      translatedText = await TranslationService.translateText(
        recording.transcript.fullText,
        targetLanguage,
        sourceLanguage
      );

      console.log('✅ Translation complete!');
      console.log(`📊 Translated text length: ${translatedText.length} characters`);
      console.log('='.repeat(80) + '\n');

      io.emit('translation-progress', {
        recordingId,
        trackId,
        progress: 60,
        status: 'Translation complete! Generating audio...',
      });

      // 6. Save translation to Transcript document
      transcriptDoc.translations.push({
        language: targetLanguage,
        fullText: translatedText,
        translatedAt: new Date(),
        audioTrackId: trackId,
      });

      await transcriptDoc.save();
      console.log('💾 Translation saved to Transcript document');
    }

    // 7. Generate audio using TTS (TTS service handles chunking internally)
    console.log('\n' + '='.repeat(80));
    console.log('🎙️  GENERATING AUDIO WITH TTS');
    console.log('='.repeat(80));
    console.log(`🎤 Voice: ${voiceId}`);
    console.log(`📏 Text to synthesize: ${translatedText.length} characters (~${translatedText.split(/\s+/).length} words)`);
    console.log(`🎯 Language: ${languageNames[targetLanguage] || targetLanguage}`);
    console.log('='.repeat(80));

    io.emit('translation-progress', {
      recordingId,
      trackId,
      progress: 70,
      status: `Generating audio with ${voiceId} voice...`,
    });

    const audioResult = await generateAIVoice({
      text: translatedText,
      voiceId,
      projectId: String(recording.projectId),
      speed: 1.0
    });

    if (!audioResult.success || !audioResult.audioUrl) {
      const errorMessage = audioResult.message || 'Failed to generate audio';
      console.error('❌ TTS Service Error:', errorMessage);
      console.error('❌ Full audio result:', JSON.stringify(audioResult, null, 2));
      throw new Error(`TTS generation failed: ${errorMessage}`);
    }

    console.log(`✅ Audio generated successfully!`);
    console.log(`📁 Audio file: ${audioResult.audioUrl}`);
    console.log(`⏱️  Duration: ${audioResult.duration}s`);
    console.log('='.repeat(80) + '\n');

    io.emit('translation-progress', {
      recordingId,
      trackId,
      progress: 90,
      status: 'Audio generated! Generating waveform...',
    });

    // 7.5. Generate waveform data for translated audio
    let waveformData: number[] | undefined;
    try {
      const audioFilePath = path.join(process.cwd(), audioResult.audioUrl);
      waveformData = await WaveformService.generateWaveform(audioFilePath);
      console.log(`✅ Waveform generated for translated audio`);
    } catch (error) {
      console.error(`⚠️  Failed to generate waveform for translated audio:`, error);
      // Continue without waveform if generation fails
    }

    io.emit('translation-progress', {
      recordingId,
      trackId,
      progress: 95,
      status: 'Finalizing...',
    });

    // 8. Update the track in database
    const languageName = languageNames[targetLanguage] || targetLanguage.toUpperCase();

    // Create proper filename: "Recording Name_Language.mp3"
    const recordingBaseName = recording.name.replace(/\.[^/.]+$/, ''); // Remove extension
    const trackName = `${recordingBaseName}_${languageName}.mp3`;

    const updatedRecording = await Recording.findById(recordingId);
    if (updatedRecording) {
      const track = updatedRecording.tracks.find((t: any) => t.id === trackId);
      if (track) {
        console.log(`📝 Updating track ${trackId} - OLD status: ${track.status}`);
        track.url = audioResult.audioUrl;
        track.duration = audioResult.duration || 0;
        track.name = trackName;
        track.status = 'ready';
        track.waveformData = waveformData;

        await updatedRecording.save();
        console.log(`✅ Track ${trackId} saved to database - NEW status: ready`);

        // Verify the save by re-fetching
        const verifyRecording = await Recording.findById(recordingId);
        const verifyTrack = verifyRecording?.tracks.find((t: any) => t.id === trackId);
        console.log(`🔍 Verification: Track ${trackId} status in DB is now: ${verifyTrack?.status}`);

        console.log(`✅ Track updated with:`, {
          trackId,
          url: audioResult.audioUrl,
          duration: audioResult.duration,
          status: verifyTrack?.status,
        });

        // Send WebSocket event to notify client
        io.emit('translation-complete', {
          recordingId,
          trackId,
          track: {
            id: trackId,
            name: trackName,
            type: 'audio',
            url: audioResult.audioUrl,
            duration: audioResult.duration || 0,
            status: 'ready',
            hidden: false,
            waveformData,
          },
        });

        io.emit('translation-progress', {
          recordingId,
          trackId,
          progress: 100,
          status: 'Translation complete!',
        });

        console.log('╔═══════════════════════════════════════════════════════════╗');
        console.log('║   ✅ AUDIO TRANSLATION COMPLETED SUCCESSFULLY            ║');
        console.log('╚═══════════════════════════════════════════════════════════╝\n');

        console.log(`📡 WebSocket event sent for recording ${recordingId}`);
      }
    }

    return { success: true, audioUrl: audioResult.audioUrl };
  } catch (error: any) {
    console.error(`❌ Audio translation failed for recording ${recordingId}:`, error);

    // Determine error category for better user feedback
    let errorType = 'unknown';
    let userMessage = error.message;

    if (error.message.includes('Transcript generation') || error.message.includes('transcript')) {
      errorType = 'transcript_generation';
      userMessage = 'Failed to generate transcript. Please try again or check audio quality.';
    } else if (error.message.includes('translation') || error.message.includes('translate')) {
      errorType = 'translation_service';
      userMessage = 'Translation service failed. Please try again later.';
    } else if (error.message.includes('audio') || error.message.includes('TTS') || error.message.includes('generate audio')) {
      errorType = 'audio_generation';
      userMessage = 'Failed to generate translated audio. Please try again.';
    } else if (error.message.includes('timeout') || error.message.includes('timed out')) {
      errorType = 'timeout';
      userMessage = 'Translation timed out. This recording may be too long. Please try a shorter clip.';
    }

    // Update track status to error
    const recording = await Recording.findById(recordingId);
    if (recording) {
      const track = recording.tracks.find((t: any) => t.id === trackId);
      if (track) {
        track.status = 'error';
        await recording.save();

        // Send WebSocket event for error with categorization
        const io = getIO();
        io.emit('translation-error', {
          recordingId,
          trackId,
          error: userMessage,
          errorType,
          originalError: error.message, // For debugging
        });

        console.log(`📡 Error event sent: type=${errorType}, message="${userMessage}"`);
      }
    }

    throw error;
  }
});

// Log queue events
audioTranslationQueue.on('completed', async (job) => {
  console.log(`✅ Translation job ${job.id} completed`);

  // Broadcast updated queue positions to all waiting jobs
  const { QueueManagementService } = await import('../services/queueManagementService');
  await QueueManagementService.broadcastQueuePositions();
});

audioTranslationQueue.on('failed', async (job, err) => {
  console.error(`❌ Translation job ${job?.id} failed:`, err.message);

  // Broadcast updated queue positions to all waiting jobs
  const { QueueManagementService } = await import('../services/queueManagementService');
  await QueueManagementService.broadcastQueuePositions();
});

audioTranslationQueue.on('stalled', (job) => {
  console.warn(`⚠️  Translation job ${job.id} stalled`);
});

audioTranslationQueue.on('active', async (job) => {
  console.log(`🔄 Translation job ${job.id} started processing`);

  // Broadcast updated queue positions (this job is no longer in waiting)
  const { QueueManagementService } = await import('../services/queueManagementService');
  await QueueManagementService.broadcastQueuePositions();
});

audioTranslationQueue.on('error', (error) => {
  console.error('❌ Translation queue error:', error);
});

console.log('✅ Audio translation queue initialized');
