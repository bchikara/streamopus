import { aiRegistry, localServiceSays } from './aiProviders';
import { isRecord, str } from './aiProviders/shared';
import { canonicalLanguage } from '../utils/languages/catalog';
import { languageMenu, type LanguageMenu } from '../utils/languages/menu';
import { VOICE_OPTIONS, XTTS_VOICE_OPTIONS } from './aiVoiceService';
import type { VoiceOption } from '../types/services';

/**
 * This server's language lists (utils/languages/menu.ts) from the providers
 * it runs: the local Whisper model size from the transcription service's
 * /health, the languages of the local voice service's voices from its
 * /voices. Every route that takes a language checks it against these, so a
 * picker can never offer, and the server never accepts, one the provider
 * cannot do.
 */

/** Languages each voice of the local voice service speaks (its /voices: `languages` per voice, English when absent). */
export function voiceLanguagesOf(body: unknown): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const voices = isRecord(body) && Array.isArray(body.voices) ? body.voices : [];
  for (const v of voices) {
    if (!isRecord(v)) continue;
    const id = str(v.id);
    if (!id) continue;
    const langs = Array.isArray(v.languages) ? v.languages.map(canonicalLanguage).filter((c): c is string => !!c) : [];
    out.set(id, langs.length ? langs : ['en']);
  }
  return out;
}

export async function localVoiceLanguages(): Promise<Map<string, string[]>> {
  if (aiRegistry().choices.tts.id !== 'local-dev') return new Map();
  return voiceLanguagesOf(await localServiceSays('tts', '/voices'));
}

export async function currentLanguageMenu(): Promise<LanguageMenu> {
  const { transcribe, translate, tts } = aiRegistry().choices;
  const transcribeId = transcribe.ready ? transcribe.id : null;
  const health = transcribeId === 'local' ? await localServiceSays('transcribe', '/health') : null;
  const model = isRecord(health) ? str(health.model) : undefined;
  const voices = await localVoiceLanguages();
  return languageMenu({
    transcribe: { id: transcribeId, model },
    translate: { id: translate.ready ? translate.id : null },
    tts: { id: tts.ready ? tts.id : null, localVoiceLanguages: [...new Set([...voices.values()].flat())] },
  });
}

export interface VoiceWithLanguages extends VoiceOption { languages: string[] }

/**
 * The AI voices with the languages each speaks. Local service: what its
 * /voices says (English voices, plus the XTTS stock voices when it has them
 * on). Hosted providers: every voice reads every language the provider has
 * (Cue's voice names map to one female and one male provider voice).
 */
export async function voicesWithLanguages(): Promise<VoiceWithLanguages[]> {
  if (aiRegistry().choices.tts.id === 'local-dev') {
    const local = await localVoiceLanguages();
    const offered = local.size ? [...VOICE_OPTIONS, ...XTTS_VOICE_OPTIONS].filter((v) => local.has(v.id)) : VOICE_OPTIONS;
    return offered.map((v) => ({ ...v, languages: local.get(v.id) ?? ['en'] }));
  }
  const all = (await currentLanguageMenu()).voice.languages.map((l) => l.code);
  return VOICE_OPTIONS.map((v) => ({ ...v, languages: all }));
}
