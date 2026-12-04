/**
 * Which stored show pack files the expired-import sweep removes
 * (services/packs/sweep.ts, docs/THEME_PACKS.md 10.4). Pure; checked by
 * utils/__checks__/pack-export.check.ts.
 */

/** Anything younger is left alone, so an import storing its files right now is never touched. */
export const GRACE_MS = 2 * 60 * 60 * 1000;
/** `packs/<workspaceId>/<sha256>` (services/packs/importPack.ts blobKey). */
export const PACK_KEY = /^packs\/([0-9a-f]{24})\/([0-9a-f]{64})$/;

/** Stored files of each workspace that no version (any status) of that workspace lists. */
export function orphanKeys(keys: Array<{ key: string; at: Date }>, used: Map<string, Set<string>>, now: number): string[] {
  return keys.filter((k) => {
    const m = PACK_KEY.exec(k.key);
    if (!m || now - k.at.getTime() < GRACE_MS) return false;
    return !used.get(m[1])?.has(m[2]);
  }).map((k) => k.key);
}
