/**
 * Which automatic versions of an edit to let go as they age, so a long
 * editing life keeps a useful trail without piling up thousands of copies
 * (Google Docs and Figma thin their automatic history the same way: fine
 * detail for recent work, coarser further back). Named versions are never
 * thinned. Pure; checked by __checks__/version-thin.check.ts.
 *
 * Kept: every automatic version from the last hour; the newest of each hour
 * for the last day; the newest of each day for the last 30 days; the newest
 * of each week before that; and never more than MAX_AUTO in all (the oldest
 * go first). With `keepDays` (the plan's versionDays, config/plans.ts) an
 * automatic version older than that goes too.
 */

export interface VersionStamp { id: string; auto: boolean; at: number }

export const MAX_AUTO = 60;
const HOUR = 3600_000;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;

/** The bucket a version falls in at its age, or null when it is recent enough to keep as it is. */
function bucket(at: number, now: number): string | null {
  const age = now - at;
  if (age < HOUR) return null;
  if (age < DAY) return `h${Math.floor(at / HOUR)}`;
  if (age < 30 * DAY) return `d${Math.floor(at / DAY)}`;
  return `w${Math.floor(at / WEEK)}`;
}

/** Ids of the automatic versions to delete. */
export function versionsToThin(versions: VersionStamp[], now: number, keepDays?: number): string[] {
  const oldest = keepDays && keepDays > 0 ? now - keepDays * DAY : -Infinity;
  const tooOld = versions.filter((v) => v.auto && v.at < oldest).map((v) => v.id);
  const autos = versions.filter((v) => v.auto && v.at >= oldest).sort((a, b) => b.at - a.at);
  const seen = new Set<string>();
  const keep: VersionStamp[] = [];
  const drop: string[] = [];
  for (const v of autos) {
    const b = bucket(v.at, now);
    if (b !== null && seen.has(b)) { drop.push(v.id); continue; }
    if (b !== null) seen.add(b);
    keep.push(v);
  }
  return [...tooOld, ...drop, ...keep.slice(MAX_AUTO).map((v) => v.id)];
}
