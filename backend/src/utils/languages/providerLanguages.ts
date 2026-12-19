import type { LanguageTier } from './catalog';

/**
 * What each AI provider can actually do, per language (ai-more-languages).
 * Only languages listed here are offered; a provider not listed for a feature
 * offers nothing. Codes are Cue's (utils/languages/catalog.ts).
 *
 * Sources and how the tiers were set:
 * - Local Whisper: the model's own language table (faster_whisper.tokenizer
 *   _LANGUAGE_CODES, 100 codes; `jw` is Cue's `jv`). Tiers follow the word
 *   error rates OpenAI published for large-v2/v3 on FLEURS (Whisper paper,
 *   appendix D): good about 10% or less, fair up to about 25%, rough above.
 *   The smaller models are a step worse (`whisperTier`). The check compares
 *   this list with the running service's GET /languages (or a saved copy).
 * - OpenAI whisper-1: the 57 languages OpenAI lists as supported (under 50% WER).
 * - Deepgram nova-3 and AssemblyAI: their published language pages.
 *   OWNER-CONFIRM: both add languages often; re-read before launch.
 * - Local translation service (dev only) and Google Cloud Translation:
 *   Google's language list (deep_translator GOOGLE_LANGUAGES_TO_CODES, 133;
 *   `iw` is `he`, `jw` is `jv`, `zh-CN` is `zh`). The check compares with the
 *   service's GET /languages. Good for widely used languages, fair otherwise.
 * - DeepL: its target languages (v2/languages?type=target), all good.
 * - AI voices: ElevenLabs multilingual v2 (29), Azure and Google (the locales
 *   in aiProviders/voices.ts LOCALES), local XTTS (English voices always; 17
 *   languages only when the service has XTTS on, read from its /voices).
 */

export type TierMap = Readonly<Record<string, LanguageTier>>;

const tiers = (good: string, fair = '', rough = ''): TierMap => {
  const out: Record<string, LanguageTier> = {};
  for (const [list, tier] of [[good, 'good'], [fair, 'fair'], [rough, 'rough']] as const) {
    for (const code of list.split(/\s+/).filter(Boolean)) out[code] = tier;
  }
  return out;
};

export const WHISPER_LANGUAGES: TierMap = tiers(
  'en es fr de it pt nl ru pl ja ko zh ca id ms tr sv uk cs ro da fi no gl vi hu el bg sk hr th',
  'ar he hi fa ta ur lt lv sl et mk bs sr cy is af az be kk tl sw mr kn ml te ne eu hy ka mn bn pa gu sq lb mt oc nn yue',
  'am as ba bo br fo ha haw ht jv km la ln lo mg mi my ps sa sd si sn so su tg tk tt uz yi yo',
);

/** Languages the smaller Whisper models still do well. */
const SMALL_MODEL_GOOD = new Set(['en', 'es', 'fr', 'de', 'it', 'pt']);
const SMALL_MODELS = /^(tiny|base|small)(\.|$)/;

/** A local Whisper tier for the model the service runs: tiny, base and small are a step worse outside the top languages. */
export function whisperTier(code: string, model: string | undefined): LanguageTier | null {
  const tier = WHISPER_LANGUAGES[code];
  if (!tier) return null;
  if (!model || !SMALL_MODELS.test(model) || SMALL_MODEL_GOOD.has(code)) return tier;
  return tier === 'good' ? 'fair' : 'rough';
}

export const OPENAI_TRANSCRIBE_LANGUAGES: TierMap = tiers(
  'en es fr de it pt nl ru pl ja ko zh ca id ms tr sv uk cs ro da fi no gl vi hu el bg sk hr th',
  'af ar hy az be bs et he hi is kn kk lv lt mk mr mi ne fa sr sl sw tl ta ur cy',
);

export const DEEPGRAM_LANGUAGES: TierMap = tiers('en es fr de hi ru pt ja it nl');

export const ASSEMBLYAI_LANGUAGES: TierMap = tiers(
  'en es fr de it pt nl hi ja zh fi ko pl ru tr uk vi',
  'ar he fa ur bg ca cs da el et hr hu id lt lv ms no ro sk sl sr sv th ta te ml mr kn gu bn pa tl sw af az be bs cy eu gl hy is ka kk mk mn ne sq uz yue',
);

const GOOGLE_GOOD = 'en es fr de it pt nl ru pl ja ko zh zh-TW ar he hi tr sv uk cs ro da fi no el hu id ms vi th bg hr sk sl lt lv et sr ca fa ur bn ta te mr gu kn ml pa tl af sw';
const GOOGLE_FAIR = 'ak am as ay az be bho bm bs ceb ckb co cy doi dv ee eo eu fy ga gd gl gn gom ha haw hmn ht hy ig ilo is jv ka kk km kri ku ky la lb lg ln lo lus mai mg mi mk mn mni-Mtei mt my ne nso ny om or ps qu rw sa sd si sm sn so sq st su tg ti tk ts tt ug uz xh yi yo zu';

export const GOOGLE_TRANSLATE_LANGUAGES: TierMap = tiers(GOOGLE_GOOD, GOOGLE_FAIR);

export const DEEPL_LANGUAGES: TierMap = tiers('ar bg cs da de el en es et fi fr he hu id it ja ko lt lv no nl pl pt ro ru sk sl sv th tr uk vi zh zh-TW');

export const ELEVENLABS_LANGUAGES: TierMap = tiers('en ja zh de hi fr ko pt it es id nl tr tl pl sv bg ro ar cs el fi hr ms sk da ta uk ru');

/** Azure and Google voices: the locales aiProviders/voices.ts can name. OWNER-CONFIRM the less common ones against each console. */
export const CLOUD_VOICE_LANGUAGES: TierMap = tiers(
  'en es fr de it pt nl ja ko zh hi ar ru pl tr sv da fi no el cs hu ro uk id ms th vi he bg hr sk',
  'ta te mr gu kn ml bn ur',
);

/** The local voice service's English voices (VCTK); its XTTS voices report their own languages. */
export const LOCAL_ENGLISH_VOICE: TierMap = tiers('en');

/** XTTS v2's languages (Coqui model card), for voices the local service reports with `engine: 'xtts'`. */
export const XTTS_LANGUAGES: TierMap = tiers('en es fr de it pt', 'pl tr ru nl cs ar zh ja hu ko hi');

/** Cue's code as a provider wants it in a request. */
export function providerCode(kind: 'transcribe' | 'translate', id: string, code: string): string {
  if (kind === 'transcribe') {
    if (id === 'local' && code === 'jv') return 'jw';
    if ((id === 'local' || id === 'openai' || id === 'assemblyai') && code === 'zh-TW') return 'zh';
    return code;
  }
  if (id === 'google-cloud' && code === 'zh') return 'zh-CN';
  return code;
}
