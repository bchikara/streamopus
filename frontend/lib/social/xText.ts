/**
 * X's weighted post length (twitter-text v3), counted the way the backend
 * does (services/social/lxRules.ts xLength): common Latin, punctuation and
 * symbols count 1, other characters 2, every link 23.
 */
export function xLength(text: string): number {
  const url = /https?:\/\/[^\s]+/gi;
  let n = (text.match(url) ?? []).length * 23;
  for (const ch of text.replace(url, '')) {
    const c = ch.codePointAt(0) ?? 0;
    n += c <= 4351 || (c >= 8192 && c <= 8205) || (c >= 8208 && c <= 8223) || (c >= 8242 && c <= 8247) ? 1 : 2;
  }
  return n;
}

export const X_TEXT_LIMIT = 280;
export const X_MAX_SEC = 140;
export const LINKEDIN_TEXT_LIMIT = 3000;
