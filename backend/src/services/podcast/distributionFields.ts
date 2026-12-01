import type { IPodcastFunding, IPodcastTxt } from '../../models/Podcast';

/**
 * The Podcasting 2.0 extras the owner sets on the Distribution tab, checked
 * per the namespace (podcastindex.org namespace 1.0): podcast:funding is a
 * link with a label of at most 128 characters; podcast:txt is free text of at
 * most 4000 characters with an optional purpose of at most 128 (for example
 * "verify" with a token a directory or service gave). Pure.
 */

export const MAX_EXTRAS = 4;

export function fundingList(v: unknown): IPodcastFunding[] | string {
  if (!Array.isArray(v)) return 'Funding links must be a list.';
  if (v.length > MAX_EXTRAS) return `Add at most ${MAX_EXTRAS} funding links.`;
  const out: IPodcastFunding[] = [];
  for (const row of v) {
    const r = (row && typeof row === 'object' ? row : {}) as Record<string, unknown>;
    const url = typeof r.url === 'string' ? r.url.trim() : '';
    const text = typeof r.text === 'string' ? r.text.trim() : '';
    if (!/^https:\/\/[^\s<>"]+$/i.test(url) || url.length > 2000) return 'A funding link must start with https://';
    if (!text) return 'Give each funding link a short label, like "Support the show".';
    if (text.length > 128) return 'A funding label is at most 128 characters.';
    out.push({ url, text });
  }
  return out;
}

export function txtList(v: unknown): IPodcastTxt[] | string {
  if (!Array.isArray(v)) return 'Verification entries must be a list.';
  if (v.length > MAX_EXTRAS) return `Add at most ${MAX_EXTRAS} verification entries.`;
  const out: IPodcastTxt[] = [];
  for (const row of v) {
    const r = (row && typeof row === 'object' ? row : {}) as Record<string, unknown>;
    const value = typeof r.value === 'string' ? r.value.trim() : '';
    const purpose = typeof r.purpose === 'string' ? r.purpose.trim() : '';
    if (!value) return 'Paste the verification text.';
    if (value.length > 4000) return 'Verification text is at most 4000 characters.';
    if (purpose && !/^[A-Za-z0-9._-]{1,128}$/.test(purpose)) return 'The purpose is one word (letters, numbers, dots, dashes), like "verify".';
    out.push({ ...(purpose ? { purpose } : {}), value });
  }
  return out;
}
