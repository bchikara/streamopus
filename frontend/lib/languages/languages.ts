'use client';

import { api } from '@/lib/api';
import { failureOf } from '@/lib/net/loadError';
import { useApiData } from '@/lib/net/useApiData';
import { TIER_NOTE, type LanguageTier } from './catalog';

/**
 * The one languages module every picker uses (ai-more-languages): the
 * transcription picker, translation targets and the AI voice / dub pickers
 * all read GET /api/languages, which lists only what this server's providers
 * can do (backend utils/languages/menu.ts), each language with its tier.
 */

export interface LanguageEntry { code: string; name: string; native: string; rtl: boolean; tier: LanguageTier }
export interface LanguageMenu {
  transcribe: { ready: boolean; detect: boolean; languages: LanguageEntry[] };
  translate: { ready: boolean; languages: LanguageEntry[] };
  voice: { ready: boolean; languages: LanguageEntry[] };
  dub: { ready: boolean; languages: LanguageEntry[] };
}

export type LanguageList = keyof LanguageMenu;

export const EMPTY_MENU: LanguageMenu = {
  transcribe: { ready: false, detect: false, languages: [] },
  translate: { ready: false, languages: [] },
  voice: { ready: false, languages: [] },
  dub: { ready: false, languages: [] },
};

function isEntry(v: unknown): v is LanguageEntry {
  if (!v || typeof v !== 'object') return false;
  const e = v as Record<string, unknown>;
  return typeof e.code === 'string' && typeof e.name === 'string' && (e.tier === 'good' || e.tier === 'fair' || e.tier === 'rough');
}

/** The server's answer, read defensively: anything malformed is left out, never offered. */
export function readMenu(raw: unknown): LanguageMenu {
  const b = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const list = (k: LanguageList) => {
    const part = (b[k] && typeof b[k] === 'object' ? b[k] : {}) as Record<string, unknown>;
    const languages = Array.isArray(part.languages) ? part.languages.filter(isEntry).map((e) => ({ ...e, native: typeof e.native === 'string' ? e.native : e.name, rtl: e.rtl === true })) : [];
    return { ready: part.ready === true, languages, detect: part.detect === true };
  };
  const plain = (k: LanguageList) => { const { ready, languages } = list(k); return { ready, languages }; };
  return { transcribe: list('transcribe'), translate: plain('translate'), voice: plain('voice'), dub: plain('dub') };
}

export function useLanguages(): { menu: LanguageMenu | null; failed: boolean } {
  const q = useApiData<LanguageMenu>('languages', async () => {
    const r = await api.get('/api/languages');
    if (!r.success) throw failureOf(r);
    return readMenu(r);
  });
  return { menu: q.data ?? null, failed: !!q.error };
}

/** "Hebrew · עברית" (the native name only when it differs), then the tier note for weaker ones. */
export function optionLabel(e: LanguageEntry): string {
  const native = e.native && e.native.toLowerCase() !== e.name.toLowerCase() ? ` · ${e.native}` : '';
  const note = TIER_NOTE[e.tier];
  return `${e.name}${native}${note ? ` (${note.split(':')[0]})` : ''}`;
}

export const tierHint = (e: LanguageEntry | undefined): string => (e ? TIER_NOTE[e.tier] : '');
