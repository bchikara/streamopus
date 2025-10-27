import { v4 as uuidv4 } from 'uuid';
import path from 'path';
import { Recording } from '../models/Project';
import { Transcript } from '../models/Transcript';
import { TranslationService } from './translationService';
import { generateAIVoice } from './aiVoiceService';
import { addTranscriptionJob } from '../queues/transcriptionQueue';

/**
 * Audio Translation Service
 * Orchestrates the workflow for translating audio tracks
 */
export class AudioTranslationService {
  /**
   * Translate audio track to target language
   *
   * Workflow:
   * 1. Check if transcript exists
   *    - If no: generate transcript → save to DB
   * 2. Check if translation already exists for target language (cache)
   * 3. If not cached: translate transcript using translation service
   * 4. Save translation to database
   * 5. Generate audio using TTS service
   * 6. Create new audio track with translated audio
   * 7. Return updated recording with new track
   */
  static async translateAudioTrack(
    recordingId: string,
    targetLanguage: string,
    voiceId: string
  ): Promise<{ recording: any; audioTrackId: string }> {
    console.log('\n╔═══════════════════════════════════════════════════════════╗');
    console.log('║   🌐 AUDIO TRANSLATION SERVICE                           ║');
    console.log('╚═══════════════════════════════════════════════════════════╝');
    console.log(`📝 Recording ID: ${recordingId}`);
    console.log(`🎯 Target Language: ${targetLanguage}`);
    console.log(`🎤 Voice ID: ${voiceId}\n`);

    // 1. Get recording and check transcript
    let recording = await Recording.findById(recordingId);

    if (!recording) {
      throw new Error('Recording not found');
    }

    // 2. If no transcript exists, generate it first
    if (!recording.transcript || !recording.transcript.fullText) {
      console.log('⚠️  No transcript found. Generating transcript first...');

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
      await addTranscriptionJob(recordingId, audioFilePath);

      console.log('🔄 Transcription job queued. Waiting for completion...');

      // Wait for transcript to be generated (polling)
      let retries = 0;
      const maxRetries = 180; // 15 minutes max wait (5 second intervals) - longer for big files

      while (retries < maxRetries) {
        await new Promise(resolve => setTimeout(resolve, 5000)); // Wait 5 seconds

        recording = await Recording.findById(recordingId);

        if (recording?.transcript && recording.transcript.fullText) {
          console.log('✅ Transcript generated successfully!');
          break;
        }

        if (recording?.transcriptStatus === 'error') {
          throw new Error('Transcript generation failed');
        }

        retries++;

        // Log progress every 30 seconds
        if (retries % 6 === 0) {
          console.log(`⏳ Still waiting for transcript... (${Math.floor(retries / 12)} minutes elapsed)`);
        }
      }

      if (!recording?.transcript || !recording.transcript.fullText) {
        throw new Error('Transcript generation timed out after 15 minutes. Please try again later.');
      }
    }

    const sourceLanguage = recording.transcript.language;
    console.log(`📖 Source language: ${sourceLanguage}`);

    // 2. Get Transcript document
    if (!recording.transcriptId) {
      throw new Error('Transcript ID not found in recording');
    }

    const transcriptDoc = await Transcript.findById(recording.transcriptId);
    if (!transcriptDoc) {
      throw new Error('Transcript document not found');
    }

    // 3. Check if translation already exists in Transcript document (cache hit)
    let translatedText: string;
    let audioTrackId: string;
    const existingTranslation = transcriptDoc.translations?.find(
      (t: any) => t.language === targetLanguage
    );

    if (existingTranslation) {
      console.log('✅ Translation found in cache!');
      translatedText = existingTranslation.fullText;
      audioTrackId = existingTranslation.audioTrackId || uuidv4();
    } else {
      // 4. Translate transcript
      console.log('🔄 Translating transcript...');
      translatedText = await TranslationService.translateText(
        recording.transcript.fullText,
        targetLanguage,
        sourceLanguage
      );
      console.log('✅ Translation complete!');

      // 5. Save translation to Transcript document
      audioTrackId = uuidv4();
      transcriptDoc.translations.push({
        language: targetLanguage,
        fullText: translatedText,
        translatedAt: new Date(),
        audioTrackId: audioTrackId,
      });

      await transcriptDoc.save();
      console.log('💾 Translation saved to Transcript document');
    }

    // 5. Generate audio using TTS
    console.log('🎙️ Generating audio with TTS...');
    const audioResult = await generateAIVoice({
      text: translatedText,
      voiceId,
      projectId: String(recording.projectId),
      speed: 1.0
    });

    if (!audioResult.success || !audioResult.audioUrl) {
      throw new Error('Failed to generate audio');
    }

    console.log(`✅ Audio generated: ${audioResult.audioUrl}`);

    // 6. Create new audio track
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

    const languageName = languageNames[targetLanguage] || targetLanguage.toUpperCase();
    const trackName = `${recording.name} (${languageName})`;

    recording.tracks.push({
      id: audioTrackId,
      name: trackName,
      type: 'audio',
      url: audioResult.audioUrl,
      duration: audioResult.duration || 0,
      status: 'ready',
      hidden: false, // VISIBLE in recording tracks list
    });

    await recording.save();
    console.log(`🎵 Audio track created: ${trackName}`);
    console.log('╔═══════════════════════════════════════════════════════════╗');
    console.log('║   ✅ AUDIO TRANSLATION COMPLETED SUCCESSFULLY            ║');
    console.log('╚═══════════════════════════════════════════════════════════╝\n');

    return {
      recording,
      audioTrackId,
    };
  }
}
