import { isRtlLanguage, languageName, nativeName, type LanguageTier } from './catalog';
import {
  ASSEMBLYAI_LANGUAGES, CLOUD_VOICE_LANGUAGES, DEEPGRAM_LANGUAGES, DEEPL_LANGUAGES, ELEVENLABS_LANGUAGES,
  GOOGLE_TRANSLATE_LANGUAGES, LOCAL_ENGLISH_VOICE, OPENAI_TRANSCRIBE_LANGUAGES, XTTS_LANGUAGES, WHISPER_LANGUAGES,
  whisperTier, type TierMap,
} from './providerLanguages';

/**
 * The language lists every picker shows (GET /api/languages): what this
 * server's transcription, translation and voice providers can do, each
 * language with its tier. Pure: services/languages.ts passes the provider ids
 * and what the local services said about themselves.
 */

export interface LanguageEntry {
  code: string;
  name: string;
  native: string;
  rtl: boolean;
  tier: LanguageTier;
}

export interface LanguageMenu {
  transcribe: { ready: boolean; detect: boolean; languages: LanguageEntry[] };
  translate: { ready: boolean; languages: LanguageEntry[] };
  voice: { ready: boolean; languages: LanguageEntry[] };
  /** Dubbing needs both: languages it can translate into and read out. */
  dub: { ready: boolean; languages: LanguageEntry[] };
}

export interface MenuInput {
  transcribe: { id: string | null; model?: string };
  translate: { id: string | null };
  tts: { id: string | null; /** Languages the local voice service's voices speak (its /voices). */ localVoiceLanguages?: string[] };
}

export function entry(code: string, tier: LanguageTier): LanguageEntry {
  return { code, name: languageName(code), native: nativeName(code), rtl: isRtlLanguage(code), tier };
}

const sorted = (map: Record<string, LanguageTier>): LanguageEntry[] =>
  Object.entries(map).map(([code, tier]) => entry(code, tier)).sort((a, b) => a.name.localeCompare(b.name, 'en'));

export function transcribeTiers(id: string | null, model?: string): Record<string, LanguageTier> {
  if (id === 'local') {
    // An English-only Whisper model ('small.en') hears English and nothing else.
    if (model?.endsWith('.en')) return { en: 'good' };
    const out: Record<string, LanguageTier> = {};
    for (const code of Object.keys(WHISPER_LANGUAGES)) out[code] = whisperTier(code, model) ?? 'rough';
    return out;
  }
  const map: Record<string, TierMap> = { openai: OPENAI_TRANSCRIBE_LANGUAGES, deepgram: DEEPGRAM_LANGUAGES, assemblyai: ASSEMBLYAI_LANGUAGES };
  return { ...(id ? map[id] ?? {} : {}) };
}

export function translateTiers(id: string | null): Record<string, LanguageTier> {
  const map: Record<string, TierMap> = { deepl: DEEPL_LANGUAGES, 'google-cloud': GOOGLE_TRANSLATE_LANGUAGES, 'local-dev': GOOGLE_TRANSLATE_LANGUAGES };
  return { ...(id ? map[id] ?? {} : {}) };
}

export function voiceTiers(id: string | null, localVoiceLanguages: string[] = []): Record<string, LanguageTier> {
  if (id === 'local-dev') {
    const out: Record<string, LanguageTier> = { ...LOCAL_ENGLISH_VOICE };
    for (const code of localVoiceLanguages) if (XTTS_LANGUAGES[code] && !out[code]) out[code] = XTTS_LANGUAGES[code];
    return out;
  }
  const map: Record<string, TierMap> = { elevenlabs: ELEVENLABS_LANGUAGES, azure: CLOUD_VOICE_LANGUAGES, google: CLOUD_VOICE_LANGUAGES };
  return { ...(id ? map[id] ?? {} : {}) };
}

const WORSE: Readonly<Record<LanguageTier, number>> = { good: 0, fair: 1, rough: 2 };

/** A dub is only as good as its weaker step. */
export function dubTiers(translate: Record<string, LanguageTier>, voice: Record<string, LanguageTier>): Record<string, LanguageTier> {
  const out: Record<string, LanguageTier> = {};
  for (const [code, t] of Object.entries(translate)) {
    const v = voice[code];
    if (v) out[code] = WORSE[t] >= WORSE[v] ? t : v;
  }
  return out;
}

export function languageMenu(input: MenuInput): LanguageMenu {
  const transcribe = transcribeTiers(input.transcribe.id, input.transcribe.model);
  const translate = translateTiers(input.translate.id);
  const voice = voiceTiers(input.tts.id, input.tts.localVoiceLanguages);
  const dub = dubTiers(translate, voice);
  return {
    // Every speech-to-text provider Cue uses detects the language when none is given.
    transcribe: { ready: !!input.transcribe.id, detect: !!input.transcribe.id && !input.transcribe.model?.endsWith('.en'), languages: sorted(transcribe) },
    translate: { ready: !!input.translate.id, languages: sorted(translate) },
    voice: { ready: !!input.tts.id, languages: sorted(voice) },
    dub: { ready: !!input.translate.id && !!input.tts.id, languages: sorted(dub) },
  };
}

/** Whether `code` is offered in a list (a request naming anything else is refused). */
export const offers = (list: ReadonlyArray<LanguageEntry>, code: string): boolean => list.some((l) => l.code === code);
