import axios from 'axios';
import { env } from '../config/env';
import { logger } from '../utils/logger';
import { hasBlockedWord } from '../utils/liveAudio';
import { NotSetUpError, ttsProvider } from './aiProviders';
import type { TtsResult } from './aiProviders/types';
import { VOICE_OPTIONS, XTTS_VOICE_OPTIONS } from './aiVoiceService';
import { maskerOfSession } from './streamChat/connections';
import { recordActivity } from './activity';
import { getIOSafe } from './socketService';
import { crewRoomOf } from './crewRoom';
import type { VoiceOption } from '../types/services';

/**
 * Live TTS in the studio (tracker live-tts-voice-fx): a host or producer types one line, Cue reads it
 * with one of its stock voices (services/aiVoiceService.ts VOICE_OPTIONS: the provider's or XTTS's own
 * speakers, never a cloned voice: voice clones live in services/voiceClone/ behind recorded consent and
 * are never accepted here), and the browser that asked plays it into the show (frontend
 * components/studio/voice/useLiveTts.ts, room track `media:tts`).
 *
 * Moderation: the session's workspace blocked words (the stream chat's list, services/streamChat/
 * blockedWords.ts) checked against the line and its common disguises (utils/liveAudio.ts). Limits:
 * middleware/liveTtsLimits.ts. Every line spoken is in the show's activity log (who, voice, the line) and
 * shown to the crew as it plays (`tts:spoken` in the crew room). The audio is answered in the response,
 * never stored.
 */

export const MAX_TTS_BYTES = 4 * 1024 * 1024;

export const stockVoice = (voiceId: string): VoiceOption | undefined => [...VOICE_OPTIONS, ...XTTS_VOICE_OPTIONS].find((v) => v.id === voiceId);

export type SpeakResult =
  | { ok: true; audio: Buffer; contentType: string; voiceName: string }
  | { ok: false; status: number; code: string; message: string };

/** The provider's audio as bytes; a link is only fetched from the local voice service itself. */
async function bytesOf(result: TtsResult): Promise<Buffer> {
  if (result.kind === 'bytes') return result.audio;
  const allowed = new URL(env.TTS_SERVICE_URL).origin;
  const url = new URL(result.url, env.TTS_SERVICE_URL);
  if (url.origin !== allowed) throw new Error('voice service answered a link elsewhere');
  const res = await axios.get<ArrayBuffer>(url.toString(), { responseType: 'arraybuffer', timeout: 60_000, maxContentLength: MAX_TTS_BYTES, maxRedirects: 0 });
  return Buffer.from(res.data);
}

const typeOf = (ext: string): string => (ext === '.mp3' ? 'audio/mpeg' : 'audio/wav');

/** Refused when a blocked word (or a disguise of one) is in the line. */
export async function lineIsBlocked(sessionId: string, text: string): Promise<boolean> {
  return hasBlockedWord(text, await maskerOfSession(sessionId));
}

export async function speakLine(input: { sessionId: string; sessionName: string; where: { projectId: unknown } | { doc: { userId: unknown } }; userId: string; text: string; voiceId: string }): Promise<SpeakResult> {
  const voice = stockVoice(input.voiceId);
  if (!voice) return { ok: false, status: 400, code: 'voice', message: 'Pick one of the listed voices.' };
  if (await lineIsBlocked(input.sessionId, input.text)) return { ok: false, status: 422, code: 'blocked', message: 'That line has a blocked word, so it was not read out.' };
  let audio: Buffer;
  let ext: string;
  try {
    const result = await ttsProvider().synthesize({ text: input.text, voiceId: voice.voiceId, gender: voice.gender === 'male' ? 'male' : 'female', speed: 1 });
    audio = await bytesOf(result);
    ext = result.ext;
  } catch (error) {
    if (error instanceof NotSetUpError) return { ok: false, status: 503, code: 'ai-unavailable', message: 'AI voices are not set up on this server yet.' };
    logger.warn('Live TTS failed', { sessionId: input.sessionId, error: (error as Error).message });
    return { ok: false, status: 502, code: 'tts-failed', message: 'The voice could not read that line. Try again.' };
  }
  if (audio.length === 0 || audio.length > MAX_TTS_BYTES) return { ok: false, status: 502, code: 'tts-failed', message: 'The voice could not read that line. Try again.' };
  void recordActivity({
    actorId: input.userId, action: 'live.tts_spoken', where: input.where,
    target: { kind: 'session', id: input.sessionId, name: input.sessionName },
    detail: `${voice.name}: "${input.text}"`,
  });
  getIOSafe()?.to(crewRoomOf(input.sessionId)).emit('tts:spoken', { sessionId: input.sessionId, by: input.userId, voice: voice.name, text: input.text, at: Date.now() });
  return { ok: true, audio, contentType: typeOf(ext), voiceName: voice.name };
}
