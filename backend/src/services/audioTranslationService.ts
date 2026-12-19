import { v4 as uuidv4 } from 'uuid';
import { Recording, IRecording } from '../models/Project';
import { Transcript } from '../models/Transcript';
import { TranslationService } from './translationService';
import { generateAIVoice } from './aiVoiceService';
import { addTranscriptionJob } from '../queues/transcriptionQueue';
import { sourceOfUrl } from './transcriptionAudio';
import { logger } from '../utils/logger';

const LANGUAGE_NAMES: Record<string, string> = {
  en: 'English', es: 'Spanish', fr: 'French', de: 'German',
  it: 'Italian', pt: 'Portuguese', ru: 'Russian', ja: 'Japanese',
  ko: 'Korean', zh: 'Chinese', ar: 'Arabic', hi: 'Hindi',
};

const TRANSCRIPT_POLL_INTERVAL_MS = 5000;
const TRANSCRIPT_MAX_WAIT_MS = 15 * 60 * 1000;

export class AudioTranslationService {
  static async translateAudioTrack(
    recordingId: string,
    targetLanguage: string,
    voiceId: string
  ): Promise<{ recording: IRecording; audioTrackId: string }> {
    let recording = await Recording.findById(recordingId);
    if (!recording) throw new Error('Recording not found');

    if (!recording.transcript?.fullText) {
      const audioTrack = recording.tracks.find((t) => t.type === 'audio' && !t.hidden);
      if (!audioTrack?.url) throw new Error('No audio track found for transcription');

      recording.transcriptStatus = 'processing';
      await recording.save();
      await addTranscriptionJob(recordingId, sourceOfUrl(audioTrack.url));

      const deadline = Date.now() + TRANSCRIPT_MAX_WAIT_MS;
      while (Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, TRANSCRIPT_POLL_INTERVAL_MS));
        recording = await Recording.findById(recordingId);

        if (recording?.transcript?.fullText) break;
        if (recording?.transcriptStatus === 'error') throw new Error('Transcript generation failed');
      }

      if (!recording?.transcript?.fullText) {
        throw new Error('Transcript generation timed out after 15 minutes.');
      }
    }

    if (!recording.transcriptId) throw new Error('Transcript ID not found in recording');

    const transcriptDoc = await Transcript.findById(recording.transcriptId);
    if (!transcriptDoc) throw new Error('Transcript document not found');

    const sourceLanguage = recording.transcript.language;
    let translatedText: string;
    let audioTrackId: string;

    const existingTranslation = transcriptDoc.translations?.find(
      (t) => t.language === targetLanguage
    );

    if (existingTranslation) {
      translatedText = existingTranslation.fullText;
      audioTrackId = existingTranslation.audioTrackId || uuidv4();
    } else {
      translatedText = await TranslationService.translateText(
        recording.transcript.fullText,
        targetLanguage,
        sourceLanguage
      );

      audioTrackId = uuidv4();
      transcriptDoc.translations.push({
        language: targetLanguage,
        fullText: translatedText,
        translatedAt: new Date(),
        audioTrackId,
      });
      await transcriptDoc.save();
    }

    const audioResult = await generateAIVoice({
      text: translatedText,
      voiceId,
      projectId: String(recording.projectId),
      speed: 1.0,
      language: targetLanguage,
    });

    if (!audioResult.success || !audioResult.audioUrl) {
      throw new Error('Failed to generate audio');
    }

    const languageName = LANGUAGE_NAMES[targetLanguage] || targetLanguage.toUpperCase();
    const trackName = `${recording.name} (${languageName})`;

    recording.tracks.push({
      id: audioTrackId,
      name: trackName,
      type: 'audio',
      url: audioResult.audioUrl,
      duration: audioResult.duration || 0,
      status: 'ready',
      hidden: false,
    });

    await recording.save();
    logger.info('Audio translation completed', { recordingId, targetLanguage, audioTrackId });

    return { recording, audioTrackId };
  }
}
