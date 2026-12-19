/**
 * What the green room's mic and camera switches START at for a meeting (owner
 * decision 2026-12-18). The person's own choice on that screen is always what
 * they join with; this only sets the starting position:
 *
 * - a meeting with QUIET_ENTRY_AT or more people already in it: mic and
 *   camera start off (Zoom mutes on entry in large meetings), so walking into
 *   a big room is never loud by accident;
 * - smaller meetings, shows, and the host: they start on, as always.
 *
 * The switches move once, before the person touches them; after that only
 * the person moves them. Pure: __checks__/large-meeting.check.mjs.
 */

export const QUIET_ENTRY_AT = 25;

export function startsQuiet(i: { meeting: boolean; role: 'host' | 'producer' | 'guest' | null; present: number | null }): boolean {
  if (!i.meeting || i.role === null || i.role === 'host' || i.present === null) return false;
  return i.present >= QUIET_ENTRY_AT;
}
