import {
  AVATAR_IDS, ENHANCE_IDS, TRANSCRIBE_IDS, TRANSLATE_IDS, TTS_IDS,
  type AvatarId, type EnhanceId, type NotReadyReason, type ProviderKind, type TranscribeId, type TranslateId, type TtsId,
} from './types';

/**
 * Which provider each AI feature uses, from env, and whether it may run.
 * Pure: the env values come in as an object so the checks can try any mix.
 *
 *   TRANSCRIBE_PROVIDER = local (default) | deepgram | assemblyai | openai
 *   TRANSLATE_PROVIDER  = local-dev (default) | deepl | google-cloud
 *   TTS_PROVIDER        = local-dev (default) | elevenlabs | azure | google
 *   ENHANCE_PROVIDER    = local (default, ffmpeg on this server) | auphonic
 *   AVATAR_PROVIDER     = none (default, feature off) | tavus
 *
 * Licence guard: with NODE_ENV=production, `local-dev` translation (an
 * unofficial Google endpoint) and `local-dev` TTS (Coqui XTTS, non-commercial
 * licence) are refused, so they cannot ship by accident; the feature then
 * shows its "not set up" state and the server logs a warning at start.
 */

export interface AiProviderSettings {
  NODE_ENV: string;
  TRANSCRIBE_PROVIDER: string;
  TRANSLATE_PROVIDER: string;
  TTS_PROVIDER: string;
  TRANSCRIPTION_API_URL: string;
  TRANSLATION_SERVICE_URL: string;
  TTS_SERVICE_URL: string;
  /** Sent to the local Python services as X-Cue-Service-Secret (they refuse calls without it in production). */
  AI_SERVICE_SECRET?: string;
  DEEPGRAM_API_KEY: string;
  DEEPGRAM_MODEL: string;
  ASSEMBLYAI_API_KEY: string;
  ASSEMBLYAI_SPEECH_MODEL: string;
  OPENAI_API_KEY: string;
  OPENAI_TRANSCRIBE_MODEL: string;
  DEEPL_API_KEY: string;
  GOOGLE_CLOUD_API_KEY: string;
  ELEVENLABS_API_KEY: string;
  ELEVENLABS_MODEL: string;
  AZURE_SPEECH_KEY: string;
  AZURE_SPEECH_REGION: string;
  TTS_VOICE_FEMALE: string;
  TTS_VOICE_MALE: string;
  ENHANCE_PROVIDER: string;
  AUPHONIC_API_KEY: string;
  AVATAR_PROVIDER: string;
  TAVUS_API_KEY: string;
}

export interface Choice<Id extends string> {
  kind: ProviderKind;
  /** The id asked for (lower-cased); may be unknown. */
  asked: string;
  id: Id | null;
  ready: boolean;
  reason?: NotReadyReason;
}

export interface AiChoices {
  transcribe: Choice<TranscribeId>;
  translate: Choice<TranslateId>;
  tts: Choice<TtsId>;
  enhance: Choice<EnhanceId>;
  avatar: Choice<AvatarId>;
  /** One line per problem, logged at start (no keys in them). */
  warnings: string[];
}

export const DEFAULTS = { transcribe: 'local', translate: 'local-dev', tts: 'local-dev', enhance: 'local', avatar: 'none' } as const;

/** Providers that may never run in production, with why. */
export const LICENCE_BLOCKED: Partial<Record<ProviderKind, Record<string, string>>> = {
  translate: { 'local-dev': 'the local translation service calls an unofficial Google Translate endpoint (no licence for commercial use)' },
  tts: { 'local-dev': 'the local voice service runs Coqui XTTS, whose model licence (CPML) forbids commercial use' },
};

const has = (v: string) => v.trim().length > 0;

/**
 * The no-training promise (docs/legal/AI_NO_TRAINING.md): a provider set up
 * on terms that let it train on what Cue sends is refused in production.
 * DeepL API Free keys (":fx") fall under DeepL's free terms, which allow using
 * the texts to improve DeepL; only DeepL API Pro keys may be used.
 */
export function trainingRefusal(kind: ProviderKind, id: string, s: AiProviderSettings): string | undefined {
  if (kind === 'translate' && id === 'deepl' && s.DEEPL_API_KEY.trim().endsWith(':fx')) return 'a DeepL API Free key (":fx") lets DeepL use the texts to improve its models; use a DeepL API Pro key';
  return undefined;
}

/** Whether the keys an id needs are present. Local services need none. */
export function keysPresent(kind: ProviderKind, id: string, s: AiProviderSettings): boolean {
  switch (`${kind}:${id}`) {
    case 'transcribe:deepgram': return has(s.DEEPGRAM_API_KEY);
    case 'transcribe:assemblyai': return has(s.ASSEMBLYAI_API_KEY);
    case 'transcribe:openai': return has(s.OPENAI_API_KEY);
    case 'translate:deepl': return has(s.DEEPL_API_KEY);
    case 'translate:google-cloud': return has(s.GOOGLE_CLOUD_API_KEY);
    case 'tts:elevenlabs': return has(s.ELEVENLABS_API_KEY);
    case 'tts:azure': return has(s.AZURE_SPEECH_KEY) && has(s.AZURE_SPEECH_REGION);
    case 'tts:google': return has(s.GOOGLE_CLOUD_API_KEY);
    case 'enhance:auphonic': return has(s.AUPHONIC_API_KEY);
    case 'avatar:tavus': return has(s.TAVUS_API_KEY);
    default: return true;
  }
}

/** The env var(s) to set for an id, for the warning line and the docs. */
export const KEY_NAMES: Record<string, string> = {
  'transcribe:deepgram': 'DEEPGRAM_API_KEY',
  'transcribe:assemblyai': 'ASSEMBLYAI_API_KEY',
  'transcribe:openai': 'OPENAI_API_KEY',
  'translate:deepl': 'DEEPL_API_KEY',
  'translate:google-cloud': 'GOOGLE_CLOUD_API_KEY',
  'tts:elevenlabs': 'ELEVENLABS_API_KEY',
  'tts:azure': 'AZURE_SPEECH_KEY and AZURE_SPEECH_REGION',
  'tts:google': 'GOOGLE_CLOUD_API_KEY',
  'enhance:auphonic': 'AUPHONIC_API_KEY',
  'avatar:tavus': 'TAVUS_API_KEY',
};

function choose<Id extends string>(kind: ProviderKind, raw: string, ids: readonly Id[], s: AiProviderSettings, warnings: string[]): Choice<Id> {
  const asked = (raw.trim() || DEFAULTS[kind]).toLowerCase();
  const id = (ids as readonly string[]).includes(asked) ? (asked as Id) : null;
  if (!id) {
    warnings.push(`${kind}: unknown provider "${asked}" (use one of ${ids.join(', ')}); the feature shows "not set up"`);
    return { kind, asked, id: null, ready: false, reason: 'unknown-provider' };
  }
  const blocked = s.NODE_ENV === 'production' ? LICENCE_BLOCKED[kind]?.[id] : undefined;
  if (blocked) {
    warnings.push(`${kind}: "${id}" is refused in production because ${blocked}; pick a licensed provider (docs/AI_PROVIDERS.md)`);
    return { kind, asked, id, ready: false, reason: 'licence' };
  }
  const trains = s.NODE_ENV === 'production' ? trainingRefusal(kind, id, s) : undefined;
  if (trains) {
    warnings.push(`${kind}: "${id}" is refused in production because ${trains} (docs/legal/AI_NO_TRAINING.md)`);
    return { kind, asked, id, ready: false, reason: 'licence' };
  }
  if (!keysPresent(kind, id, s)) {
    warnings.push(`${kind}: "${id}" needs ${KEY_NAMES[`${kind}:${id}`]}; the feature shows "not set up" until it is set`);
    return { kind, asked, id, ready: false, reason: 'no-key' };
  }
  return { kind, asked, id, ready: true };
}

/** AI avatars are off unless a hosted provider is named: `none` is a choice, not a problem, so it logs nothing. */
function chooseAvatar(s: AiProviderSettings, warnings: string[]): Choice<AvatarId> {
  const asked = (s.AVATAR_PROVIDER.trim() || DEFAULTS.avatar).toLowerCase();
  if (asked === 'none') return { kind: 'avatar', asked, id: null, ready: false, reason: 'no-key' };
  const ids = AVATAR_IDS.filter((i): i is AvatarId => i !== 'none');
  return choose('avatar', asked, ids, s, warnings);
}

export function resolveAiChoices(s: AiProviderSettings): AiChoices {
  const warnings: string[] = [];
  return {
    transcribe: choose('transcribe', s.TRANSCRIBE_PROVIDER, TRANSCRIBE_IDS, s, warnings),
    translate: choose('translate', s.TRANSLATE_PROVIDER, TRANSLATE_IDS, s, warnings),
    tts: choose('tts', s.TTS_PROVIDER, TTS_IDS, s, warnings),
    enhance: choose('enhance', s.ENHANCE_PROVIDER, ENHANCE_IDS, s, warnings),
    avatar: chooseAvatar(s, warnings),
    warnings,
  };
}
