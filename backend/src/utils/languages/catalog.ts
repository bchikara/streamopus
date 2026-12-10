/**
 * Language codes, names and writing direction, shared by transcription,
 * translation, AI voices and caption files (ai-more-languages). Cue's own code
 * for a language is its ISO 639-1 code (639-3 when there is none), with two
 * exceptions: `zh` is Simplified Chinese and `zh-TW` Traditional Chinese.
 * Providers spell some codes their own way (Whisper `jw`, Google `iw`, DeepL
 * `ZH-HANS`); `fromProvider` and the adapters translate at the edge, so
 * everything stored and shown uses Cue's code. Pure: names come from the
 * runtime's ICU data (Intl.DisplayNames), with a few overrides.
 * Twin: frontend/lib/languages/catalog.ts is the same file (checked by
 * utils/languages/__checks__/language-registry.check.ts).
 */

/** How well a provider does a language: shown next to it so nobody is surprised. */
export type LanguageTier = 'good' | 'fair' | 'rough';
export const TIERS: readonly LanguageTier[] = ['good', 'fair', 'rough'];

/** Words shown next to a weaker language; nothing next to a good one. */
export const TIER_NOTE: Readonly<Record<LanguageTier, string>> = {
  good: '',
  fair: 'fair: check names and terms',
  rough: 'rough: expect many mistakes',
};

/** Right-to-left scripts: Arabic, Hebrew, Persian, Urdu, Pashto, Sindhi, Yiddish, Uyghur, Sorani Kurdish, Dhivehi. */
const RTL = new Set(['ar', 'he', 'fa', 'ur', 'ps', 'sd', 'yi', 'ug', 'ckb', 'dv']);

const NAME_OVERRIDES: Readonly<Record<string, [string, string]>> = {
  zh: ['Chinese (Simplified)', '简体中文'],
  'zh-TW': ['Chinese (Traditional)', '繁體中文'],
  no: ['Norwegian', 'norsk'],
  'mni-Mtei': ['Meitei (Manipuri)', 'ꯃꯤꯇꯩꯂꯣꯟ'],
  ckb: ['Kurdish (Sorani)', 'کوردی'],
  ku: ['Kurdish (Kurmanji)', 'kurdî'],
};

/** Provider spellings that are not Cue's code. */
const ALIASES: Readonly<Record<string, string>> = {
  iw: 'he', jw: 'jv', 'zh-cn': 'zh', 'zh-hans': 'zh', 'zh-tw': 'zh-TW', 'zh-hant': 'zh-TW', nb: 'no', fil: 'tl', in: 'id', ji: 'yi',
};

const CODE = /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/;

/** A code as Cue spells it, from any provider's spelling; null when it is not a language code. */
export function canonicalLanguage(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const v = raw.trim().replace('_', '-');
  if (!v) return null;
  const alias = ALIASES[v.toLowerCase()];
  if (alias) return alias;
  if (v === 'mni-Mtei') return v;
  const [base, region] = v.split('-');
  const code = region ? `${base.toLowerCase()}-${region.length === 2 ? region.toUpperCase() : region}` : base.toLowerCase();
  if (!CODE.test(code)) return null;
  // Only Chinese keeps a region; any other "xx-YY" is the language itself (pt-BR is Portuguese).
  return region && base.toLowerCase() !== 'zh' ? base.toLowerCase() : code;
}

export const isRtlLanguage = (code: string | null | undefined): boolean => !!code && RTL.has(code.split('-')[0]);

function displayName(locale: string, code: string): string | undefined {
  try {
    return new Intl.DisplayNames([locale], { type: 'language' }).of(code);
  } catch {
    return undefined;
  }
}

/** The English name ("Hebrew"). Unknown codes come back upper-cased. */
export function languageName(code: string): string {
  return NAME_OVERRIDES[code]?.[0] ?? displayName('en', code) ?? code.toUpperCase();
}

/** The name in the language itself ("עברית"), or the English name when the runtime has none. */
export function nativeName(code: string): string {
  return NAME_OVERRIDES[code]?.[1] ?? displayName(code, code) ?? languageName(code);
}

/** Letters of right-to-left scripts (Hebrew, Arabic and their presentation forms, Syriac, Thaana, NKo). */
const RTL_CHAR = /[֐-ࣿיִ-﷿ﹰ-﻿]/;
const LTR_CHAR = /[A-Za-zÀ-ɏͰ-ϿЀ-ӿऀ-෿฀-໿぀-ヿ一-鿿가-힯]/;

/** The direction of a line from its first letter that has one (Unicode's first-strong rule); LTR when it has none. */
export function lineDirection(text: string): 'rtl' | 'ltr' {
  for (const ch of text) {
    if (RTL_CHAR.test(ch)) return 'rtl';
    if (LTR_CHAR.test(ch)) return 'ltr';
  }
  return 'ltr';
}
