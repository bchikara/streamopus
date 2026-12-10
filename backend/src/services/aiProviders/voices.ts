import { chunkText, ensureOk, isRecord, num, readJson, serviceHeaders, str } from './shared';
import { ProviderError, type Fetcher, type TtsProvider, type TtsRequest } from './types';

/**
 * Text to speech, one adapter per provider. Cue's voice list (jenny, james...)
 * maps to one female and one male voice per hosted provider, overridable with
 * TTS_VOICE_FEMALE / TTS_VOICE_MALE. Long text is cut at sentence ends; the
 * MP3 pieces are joined (MP3 frames play back to back).
 *
 *   elevenlabs  POST https://api.elevenlabs.io/v1/text-to-speech/:voice (xi-api-key, MP3)
 *   azure       POST https://<region>.tts.speech.microsoft.com/cognitiveservices/v1 (SSML, MP3)
 *   google      POST https://texttospeech.googleapis.com/v1/text:synthesize?key=... (base64 MP3)
 *   local-dev   tts-service (Coqui XTTS, non-commercial; refused in production)
 */

const TIMEOUT_MS = 5 * 60 * 1000;

export interface VoicePick { female: string; male: string }

export const DEFAULT_VOICES: Record<'elevenlabs' | 'azure' | 'google', VoicePick> = {
  elevenlabs: { female: '21m00Tcm4TlvDq8ikWAM', male: 'pNInz6obpgDQGcFmaJgB' },
  azure: { female: 'en-US-AvaMultilingualNeural', male: 'en-US-AndrewMultilingualNeural' },
  // Empty: Google picks a voice for the language and gender.
  google: { female: '', male: '' },
};

const voiceFor = (pick: VoicePick, req: TtsRequest) => (req.gender === 'male' ? pick.male : pick.female);

const LOCALES: Record<string, string> = {
  en: 'en-US', es: 'es-ES', fr: 'fr-FR', de: 'de-DE', it: 'it-IT', pt: 'pt-BR', nl: 'nl-NL', ja: 'ja-JP', ko: 'ko-KR',
  zh: 'cmn-CN', hi: 'hi-IN', ar: 'ar-XA', ru: 'ru-RU', pl: 'pl-PL', tr: 'tr-TR', sv: 'sv-SE',
};
export const localeOf = (lang?: string): string => {
  const l = (lang ?? 'en').toLowerCase();
  return l.includes('-') ? l : LOCALES[l] ?? `${l}-${l.toUpperCase()}`;
};

async function eachPiece(text: string, max: number, run: (piece: string) => Promise<Buffer>): Promise<Buffer> {
  const pieces = chunkText(text, max);
  if (pieces.length === 0) throw new ProviderError('tts', undefined, 'nothing to say');
  const parts: Buffer[] = [];
  for (const piece of pieces) parts.push(await run(piece));
  return Buffer.concat(parts);
}

const bytesOf = async (provider: string, res: Response): Promise<Buffer> => Buffer.from(await (await ensureOk(provider, res)).arrayBuffer());

export function elevenLabsVoice(apiKey: string, model: string, pick: VoicePick, fetcher: Fetcher): TtsProvider {
  return {
    id: 'elevenlabs', label: 'ElevenLabs',
    async synthesize(req) {
      const voice = encodeURIComponent(voiceFor(pick, req));
      const audio = await eachPiece(req.text, 4500, async (piece) => bytesOf('elevenlabs', await fetcher(
        `https://api.elevenlabs.io/v1/text-to-speech/${voice}?output_format=mp3_44100_128`, {
          method: 'POST',
          headers: { 'xi-api-key': apiKey, 'content-type': 'application/json', accept: 'audio/mpeg' },
          body: JSON.stringify({ text: piece, model_id: model || 'eleven_multilingual_v2', voice_settings: { speed: Math.min(1.2, Math.max(0.7, req.speed)) } }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        })));
      return { kind: 'bytes', audio, ext: '.mp3' };
    },
  };
}

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

export function azureSsml(text: string, voice: string, speed: number, lang?: string): string {
  const rate = `${Math.round((speed - 1) * 100) >= 0 ? '+' : ''}${Math.round((speed - 1) * 100)}%`;
  return `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="${xml(localeOf(lang))}">`
    + `<voice name="${xml(voice)}"><prosody rate="${rate}">${xml(text)}</prosody></voice></speak>`;
}

export function azureVoice(apiKey: string, region: string, pick: VoicePick, fetcher: Fetcher): TtsProvider {
  const url = `https://${encodeURIComponent(region.trim())}.tts.speech.microsoft.com/cognitiveservices/v1`;
  return {
    id: 'azure', label: 'Azure AI Speech',
    async synthesize(req) {
      const audio = await eachPiece(req.text, 3000, async (piece) => bytesOf('azure', await fetcher(url, {
        method: 'POST',
        headers: {
          'ocp-apim-subscription-key': apiKey,
          'content-type': 'application/ssml+xml',
          'x-microsoft-outputformat': 'audio-24khz-48kbitrate-mono-mp3',
          'user-agent': 'cue-backend',
        },
        body: azureSsml(piece, voiceFor(pick, req), req.speed, req.language),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })));
      return { kind: 'bytes', audio, ext: '.mp3' };
    },
  };
}

export function googleVoice(apiKey: string, pick: VoicePick, fetcher: Fetcher): TtsProvider {
  return {
    id: 'google', label: 'Google Cloud Text-to-Speech',
    async synthesize(req) {
      const name = voiceFor(pick, req);
      // A named voice carries its own locale ("en-US-Neural2-F").
      const languageCode = name ? name.split('-').slice(0, 2).join('-') : localeOf(req.language);
      // The limit is 5,000 bytes per request; 1,500 characters stays under it in any script.
      const audio = await eachPiece(req.text, 1500, async (piece) => {
        const res = await fetcher(`https://texttospeech.googleapis.com/v1/text:synthesize?key=${encodeURIComponent(apiKey)}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            input: { text: piece },
            voice: { languageCode, ...(name ? { name } : { ssmlGender: req.gender === 'male' ? 'MALE' : 'FEMALE' }) },
            audioConfig: { audioEncoding: 'MP3', speakingRate: Math.min(4, Math.max(0.25, req.speed)) },
          }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        const body = await readJson('google', res);
        const b64 = isRecord(body) ? str(body.audioContent) : undefined;
        if (!b64) throw new ProviderError('google', res.status, 'answer had no audio');
        return Buffer.from(b64, 'base64');
      });
      return { kind: 'bytes', audio, ext: '.mp3' };
    },
  };
}

export function localDevVoice(baseUrl: string, fetcher: Fetcher, secret?: string): TtsProvider {
  const root = baseUrl.replace(/\/$/, '');
  return {
    id: 'local-dev', label: 'Local XTTS voice service (dev only)',
    async synthesize(req) {
      let res: Response;
      try {
        res = await fetcher(`${root}/generate`, {
          method: 'POST',
          headers: serviceHeaders(secret),
          body: JSON.stringify({ text: req.text, voiceId: req.voiceId, speed: req.speed, language: req.language ?? 'en' }),
          signal: AbortSignal.timeout(30 * 60 * 1000),
        });
      } catch (error) {
        throw new ProviderError('local-dev', undefined, `cannot reach the voice service (${(error as Error).message})`);
      }
      const body = await readJson('local-dev', res);
      if (!isRecord(body) || body.success === false) throw new ProviderError('local-dev', res.status, (isRecord(body) && str(body.message)) || 'voice generation failed');
      const url = str(body.audioUrl);
      if (!url) throw new ProviderError('local-dev', res.status, 'answer had no audioUrl');
      const ext = (/\.[a-z0-9]{2,4}$/i.exec(url.split('?')[0])?.[0] ?? '.wav').toLowerCase();
      return { kind: 'url', url, ext, duration: num(body.duration), fileSize: num(body.fileSize) };
    },
  };
}
