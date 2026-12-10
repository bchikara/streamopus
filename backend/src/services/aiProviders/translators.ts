import { chunkText, isRecord, readJson, serviceHeaders, str } from './shared';
import { ProviderError, type Fetcher, type Translator } from './types';

/**
 * Translation, one adapter per provider. Long transcripts are cut at sentence
 * ends into pieces each API accepts, translated in order and joined.
 *
 *   deepl         POST https://api.deepl.com/v2/translate (api-free.deepl.com for ":fx" keys)
 *   google-cloud  POST https://translation.googleapis.com/language/translate/v2?key=... (Basic edition, format=text)
 *   local-dev     translation-service on TRANSLATION_SERVICE_URL (unofficial Google endpoint; refused in production)
 */

const TIMEOUT_MS = 60_000;
export const DEEPL_PIECE = 4000;
export const DEEPL_BATCH = 25;
export const GOOGLE_PIECE = 4500;

/** DeepL wants upper case and a variant for English and Portuguese targets. */
export function deeplTarget(lang: string): string {
  const v = lang.trim().toLowerCase();
  if (v === 'en') return 'EN-US';
  if (v === 'pt') return 'PT-BR';
  if (v === 'zh') return 'ZH-HANS';
  if (v === 'zh-tw') return 'ZH-HANT';
  if (v === 'no') return 'NB';
  return v.toUpperCase();
}
const deeplSource = (lang?: string) => (lang ? lang.split(/[-_]/)[0].toUpperCase() : undefined);

export function deeplTranslator(apiKey: string, fetcher: Fetcher): Translator {
  const host = apiKey.trim().endsWith(':fx') ? 'https://api-free.deepl.com' : 'https://api.deepl.com';
  return {
    id: 'deepl', label: 'DeepL',
    async translate(text, target, source) {
      const pieces = chunkText(text, DEEPL_PIECE);
      const out: string[] = [];
      for (let i = 0; i < pieces.length; i += DEEPL_BATCH) {
        const batch = pieces.slice(i, i + DEEPL_BATCH);
        const res = await fetcher(`${host}/v2/translate`, {
          method: 'POST',
          headers: { authorization: `DeepL-Auth-Key ${apiKey}`, 'content-type': 'application/json' },
          body: JSON.stringify({ text: batch, target_lang: deeplTarget(target), ...(source ? { source_lang: deeplSource(source) } : {}) }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        const body = await readJson('deepl', res);
        const list = isRecord(body) && Array.isArray(body.translations) ? body.translations : [];
        if (list.length !== batch.length) throw new ProviderError('deepl', res.status, 'answer had the wrong number of translations');
        for (const t of list) out.push(isRecord(t) ? str(t.text) ?? '' : '');
      }
      return out.join(' ');
    },
  };
}

export function googleTranslator(apiKey: string, fetcher: Fetcher): Translator {
  return {
    id: 'google-cloud', label: 'Google Cloud Translation',
    async translate(text, target, source) {
      const out: string[] = [];
      for (const piece of chunkText(text, GOOGLE_PIECE)) {
        const res = await fetcher(`https://translation.googleapis.com/language/translate/v2?key=${encodeURIComponent(apiKey)}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ q: [piece], target, format: 'text', ...(source ? { source } : {}) }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        const body = await readJson('google-cloud', res);
        const data = isRecord(body) && isRecord(body.data) ? body.data : null;
        const first = data && Array.isArray(data.translations) && isRecord(data.translations[0]) ? str(data.translations[0].translatedText) : undefined;
        if (first === undefined) throw new ProviderError('google-cloud', res.status, 'answer had no translation');
        out.push(first);
      }
      return out.join(' ');
    },
  };
}

export function translateUrl(base: string): string {
  const root = base.replace(/\/$/, '');
  return root.endsWith('/translate') ? root : `${root}/translate`;
}

export function localDevTranslator(baseUrl: string, fetcher: Fetcher, secret?: string): Translator {
  const url = translateUrl(baseUrl);
  return {
    id: 'local-dev', label: 'Local translation service (dev only)',
    async translate(text, target, source) {
      let res: Response;
      try {
        res = await fetcher(url, {
          method: 'POST',
          headers: serviceHeaders(secret),
          body: JSON.stringify({ text, targetLanguage: target, sourceLanguage: source ?? 'en' }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch (error) {
        throw new ProviderError('local-dev', undefined, `cannot reach the translation service (${(error as Error).message})`);
      }
      const body = await readJson('local-dev', res);
      const out = isRecord(body) ? str(body.translatedText) : undefined;
      if (out === undefined) throw new ProviderError('local-dev', res.status, 'answer had no translatedText');
      return out;
    },
  };
}
