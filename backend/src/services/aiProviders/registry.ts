import { resolveAiChoices, type AiChoices, type AiProviderSettings, type Choice } from './config';
import { realFetch, realSleep } from './shared';
import { assemblyTranscriber, deepgramTranscriber, defaultReadFile, localTranscriber, openAiTranscriber, type TranscriberDeps } from './transcribers';
import { deeplTranslator, googleTranslator, localDevTranslator } from './translators';
import { auphonicEnhancer, defaultOpenBlob, defaultSaveBody, localEnhancer, type EnhancerDeps } from './enhancers';
import { tavusAvatars } from './avatars';
import { DEFAULT_VOICES, azureVoice, elevenLabsVoice, googleVoice, localDevVoice, type VoicePick } from './voices';
import { NotSetUpError, type AvatarId, type AvatarProvider, type EnhanceId, type Enhancer, type ProviderInfo, type ProviderKind, type Transcriber, type TranscribeId, type Translator, type TranslateId, type TtsId, type TtsProvider } from './types';

/**
 * Builds the five providers from settings. A feature whose choice is not
 * ready (no key, refused licence, unknown id) gets null, which every caller
 * turns into the "not set up" state. Pure apart from the injected fetch.
 */

export interface AiRegistry {
  choices: AiChoices;
  transcriber: Transcriber | null;
  translator: Translator | null;
  tts: TtsProvider | null;
  enhancer: Enhancer | null;
  avatar: AvatarProvider | null;
  /** Static view for health and Settings (local reachability is added by index.ts). */
  info(): ProviderInfo[];
}

const LABELS: Record<string, string> = {
  'transcribe:local': 'Local Whisper (faster-whisper)',
  'transcribe:deepgram': 'Deepgram',
  'transcribe:assemblyai': 'AssemblyAI',
  'transcribe:openai': 'OpenAI Whisper API',
  'translate:deepl': 'DeepL',
  'translate:google-cloud': 'Google Cloud Translation',
  'translate:local-dev': 'Local translation service (dev only)',
  'tts:elevenlabs': 'ElevenLabs',
  'tts:azure': 'Azure AI Speech',
  'tts:google': 'Google Cloud Text-to-Speech',
  'tts:local-dev': 'Local XTTS voice service (dev only)',
  'enhance:local': 'Cue audio enhance (ffmpeg)',
  'enhance:auphonic': 'Auphonic',
  'avatar:none': 'AI avatars (off)',
  'avatar:tavus': 'Tavus',
};

const LOCAL_IDS = new Set(['local', 'local-dev', 'none']);

function makeTranscriber(id: TranscribeId, s: AiProviderSettings, deps: TranscriberDeps): Transcriber {
  switch (id) {
    case 'deepgram': return deepgramTranscriber(s.DEEPGRAM_API_KEY, s.DEEPGRAM_MODEL, deps);
    case 'assemblyai': return assemblyTranscriber(s.ASSEMBLYAI_API_KEY, s.ASSEMBLYAI_SPEECH_MODEL, deps);
    case 'openai': return openAiTranscriber(s.OPENAI_API_KEY, s.OPENAI_TRANSCRIBE_MODEL, deps);
    case 'local': return localTranscriber(s.TRANSCRIPTION_API_URL, deps, s.AI_SERVICE_SECRET);
  }
}

function makeTranslator(id: TranslateId, s: AiProviderSettings, deps: TranscriberDeps): Translator {
  switch (id) {
    case 'deepl': return deeplTranslator(s.DEEPL_API_KEY, deps.fetch);
    case 'google-cloud': return googleTranslator(s.GOOGLE_CLOUD_API_KEY, deps.fetch);
    case 'local-dev': return localDevTranslator(s.TRANSLATION_SERVICE_URL, deps.fetch, s.AI_SERVICE_SECRET);
  }
}

function makeTts(id: TtsId, s: AiProviderSettings, deps: TranscriberDeps): TtsProvider {
  const pick = (base: VoicePick): VoicePick => ({ female: s.TTS_VOICE_FEMALE.trim() || base.female, male: s.TTS_VOICE_MALE.trim() || base.male });
  switch (id) {
    case 'elevenlabs': return elevenLabsVoice(s.ELEVENLABS_API_KEY, s.ELEVENLABS_MODEL, pick(DEFAULT_VOICES.elevenlabs), deps.fetch);
    case 'azure': return azureVoice(s.AZURE_SPEECH_KEY, s.AZURE_SPEECH_REGION, pick(DEFAULT_VOICES.azure), deps.fetch);
    case 'google': return googleVoice(s.GOOGLE_CLOUD_API_KEY, pick(DEFAULT_VOICES.google), deps.fetch);
    case 'local-dev': return localDevVoice(s.TTS_SERVICE_URL, deps.fetch, s.AI_SERVICE_SECRET);
  }
}

function makeEnhancer(id: EnhanceId, s: AiProviderSettings, deps: EnhancerDeps): Enhancer {
  switch (id) {
    case 'auphonic': return auphonicEnhancer(s.AUPHONIC_API_KEY, deps);
    case 'local': return localEnhancer();
  }
}

function makeAvatar(id: AvatarId, s: AiProviderSettings, deps: EnhancerDeps): AvatarProvider {
  switch (id) {
    case 'tavus': return tavusAvatars(s.TAVUS_API_KEY, { fetch: deps.fetch, saveBody: deps.saveBody });
  }
}

function infoOf<Id extends string>(c: Choice<Id>): ProviderInfo {
  const id = c.id ?? c.asked;
  return {
    kind: c.kind, id, label: LABELS[`${c.kind}:${id}`] ?? id, hosted: !LOCAL_IDS.has(id), ready: c.ready,
    ...(c.reason ? { reason: c.reason } : {}),
  };
}

export function buildRegistry(s: AiProviderSettings, partial: Partial<TranscriberDeps & EnhancerDeps> = {}): AiRegistry {
  const deps: TranscriberDeps = { fetch: partial.fetch ?? realFetch, sleep: partial.sleep ?? realSleep, readFile: partial.readFile ?? defaultReadFile };
  const enhanceDeps: EnhancerDeps = { fetch: deps.fetch, sleep: deps.sleep, openBlob: partial.openBlob ?? defaultOpenBlob, saveBody: partial.saveBody ?? defaultSaveBody };
  const choices = resolveAiChoices(s);
  const { transcribe, translate, tts, enhance, avatar } = choices;
  return {
    choices,
    transcriber: transcribe.ready && transcribe.id ? makeTranscriber(transcribe.id, s, deps) : null,
    translator: translate.ready && translate.id ? makeTranslator(translate.id, s, deps) : null,
    tts: tts.ready && tts.id ? makeTts(tts.id, s, deps) : null,
    enhancer: enhance.ready && enhance.id ? makeEnhancer(enhance.id, s, enhanceDeps) : null,
    avatar: avatar.ready && avatar.id ? makeAvatar(avatar.id, s, enhanceDeps) : null,
    info: () => [infoOf(transcribe), infoOf(translate), infoOf(tts), infoOf(enhance), infoOf(avatar)],
  };
}

/** The provider, or NotSetUpError (routes answer 503 'ai-unavailable'; screens show "not set up"). */
export function requireProvider<T>(r: AiRegistry, kind: ProviderKind, p: T | null): T {
  if (p) return p;
  throw new NotSetUpError(kind, r.choices[kind].reason ?? 'no-key');
}
